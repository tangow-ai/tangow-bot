import CryptoKit
import Intents
import SwiftUI

@MainActor @Observable final class Session {
  var filing = Filing()
  var homePages: [String] {
    guard pages.count > 1, let first = pages.first else { return pages.map(\.id) }
    return pages.map(\.id) + [first.allKey]
  }
  var homeID: String? {
    if pages.count > 1, let key = pages.first?.allKey, folds.contains(key) { return key }
    return selected
  }
  func chooseHome(_ id: String) {
    guard let key = pages.first?.allKey, homePages.contains(id) else { return }
    if id == key { folds.insert(key) }
    else { folds.remove(key); select(id) }
    device.set(Array(folds), forKey: foldsKey)
  }

  let search = Search()
  var computers = Computers()
  var account = AccountState()
  var skillDrafts = [[String]:SkillDraft]()
  var forms = [FormKey: GroupForm]()
  func form(_ kind: FormKind, in space: String) -> GroupForm {
    let key = FormKey(kind: kind, space: space)
    if let existing = forms[key] { return existing }
    let form = GroupForm(key)
    forms[key] = form
    return form
  }

  func closeGroup(_ id: String) {
    conversations[id]?.leave()
    turns.removeAll { $0.chat.id == id }
  }

  var spaceEdits = [String: SpaceEdit]()
  private(set) var removingSpace = false

  func removeSpace(_ id: String) async throws {
    guard !removingSpace, selected == id, page?.canDelete == true else { return }
    removingSpace = true
    defer { removingSpace = false }
    struct Removed: Decodable { let ok: Bool; let activeSpaceId: String }
    let api = Services(self)
    let result: Removed
    do { result = try await api.read("spaces/remove", ["id": id]) }
    catch let error as URLError where error.code == .timedOut {
      try api.check()
      await refresh(again: true)
      if pages.contains(where: { $0.id == id }) {
        throw Failure.rejected(t("The request timed out. Check the result before trying again."))
      }
      return
    }
    guard result.ok else { throw Failure.server }
    select(result.activeSpaceId)
    try? lastBotStore(id)?.clear()
    pages.removeAll { $0.id == id }
    forms = forms.filter { $0.key.space != id }
    spaceEdits[id] = nil
    skillDrafts = skillDrafts.filter { $0.key.first != id }
    for talk in conversations.values where talk.chat.spaceId == id { talk.leave() }
    await refresh(again: true)
  }

  // Persist before sending. The server may revoke this credential even if no reply arrives.
  private var passwordMarker: Vault { Vault(service: store.service, account: "passwordChange") }
  // Only a request begun after this attempt can resolve its lost reply.
  private var pendingChange: UUID?
  private var uncertainPassword: Bool {
    get { passwordMarker.value != nil }
    set {
      if newValue { passwordMarker.set("1") } else { try? passwordMarker.clear() }
      pendingChange = newValue ? UUID() : nil
    }
  }
  var passwordNotice: String? {
    uncertainPassword ? t("Your password may have changed. Try the new one first.") : nil
  }

  func auth(_ owner: AccountState, _ action: String, _ body: [String: Any]? = nil) async throws -> Data {
    guard owner === account, let credential, let engine else { throw CancellationError() }
    var request = credential.request("api/auth/" + action, body: Data())
    if let body { request.httpBody = try JSONSerialization.data(withJSONObject: body) }
    else { request.httpMethod = "GET"; request.httpBody = nil }
    let changing = action == "change-password"
    let previous = uncertainPassword
    if changing {
      uncertainPassword = true
      guard uncertainPassword else { throw Failure.storage }
    }
    let data: Data
    do { data = try await expiring(engine, credential) { try await transport(request) } }
    catch {
      if changing, owner === account, let network = error as? URLError {
        switch network.code {
        case .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed:
          uncertainPassword = previous
        default: break
        }
      }
      if changing, owner === account, let refusal = error as? Failure {
        switch refusal {
        case .wrongPassword, .rejected, .unauthorized: uncertainPassword = previous
        default: break
        }
      }
      throw error
    }
    guard owner === account, engine === self.engine else { throw CancellationError() }
    if action == "change-password" {
      guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
        let token = result["token"] as? String, !token.isEmpty else { throw Failure.server }
      guard var next = endpoint, next.origin == credential.origin else { throw CancellationError() }
      next.token = token
      do { try commit(next) } catch { await logout(revoke: false); throw error }
      endpoint = next
      self.credential = next.credential
      uncertainPassword = false
    }
    return data
  }
  @ObservationIgnored var botDrafts = [String: BotDrafts]()
  var appearance = Vault.preference("tangow.uiAppearance").value ?? "system" {
    didSet { Vault.preference("tangow.uiAppearance").set(appearance) }
  }
  var scheme: ColorScheme? { appearance == "dark" ? .dark : appearance == "light" ? .light : nil }
  var harnessStatus: (time: Date, raw: String)?
  private var lastContext: String?
  private(set) var changingLanguage = false

  func choose(_ code: String) async {
    guard !changingLanguage, code != Language.shared.code, let engine else { return }
    changingLanguage = true
    defer { changingLanguage = false }
    Language.shared.activate(code)
    Vault.preference("tangow.uiLocale").set(code)
    await arrange()
    if let items = try? await engine.translatedTurns(), self.engine === engine { showTurns(items) }
    for (id, talk) in conversations {
      if let change = try? await engine.again(id), self.engine === engine { talk.apply(change) }
    }
    await updateContext(engine)
  }

  private func updateContext(_ engine: Engine, me: String = "") async {
    guard let request = try? await engine.preference(Language.shared.code, me: me, zone: TimeZone.current.identifier),
      self.engine === engine else { return }
    if !me.isEmpty {
      guard lastContext != request.body else { return }
      lastContext = request.body
    }
    try? await ask({ _ in request }) { _, _ in () }
  }

  private let store: Vault
  private let commit: (Endpoint?) throws -> Void
  private(set) var debugMode = false
  private(set) var switchingDebug = false
  func setDebug(_ enabled: Bool) async {
    guard !switchingDebug, let engine else { return }
    switchingDebug = true
    defer { switchingDebug = false }
    debugMode = enabled
    device.set(enabled, forKey: "tangow.display-agent-steps")
    try? await engine.debug(enabled)
    for (id, talk) in conversations {
      if let change = try? await engine.redraw(id), self.engine === engine { talk.apply(change) }
    }
  }

  private let device: UserDefaults
  private let transport: (URLRequest) async throws -> Data
  private let stream: (URLRequest) -> AsyncThrowingStream<Data, Error>
  private let download: (URLRequest, URL) async throws -> Void
  let playback = Playback()
  let speech: Speech
  private var credential: Credential?
  private(set) var engine: Engine?
  private var pending: Task<Void, Never>?
  private var conversations: [String: Conversation] = [:]
  private(set) var busy = false
  private(set) var unreadable = false
  private(set) var needsRemoval = false
  private(set) var error: String?
  private(set) var turns: [WaitingItem] = []
  private(set) var receipts: [String: Prompt] = [:]
  private var answered = Set<String>()
  var hasTurns: Bool { turns.contains { receipts[$0.id] == nil } }

  func acknowledge(_ requestID: String, body: String) async {
    answered.insert(requestID)
    guard let item = turns.first(where: { $0.prompt?.requestID == requestID }),
      let key = item.prompt?.key, let engine
    else { return }
    if let receipt = try? await engine.receipt(key, body), self.engine === engine {
      receipts[item.id] = receipt
      try? await Task.sleep(for: .milliseconds(Tokens.arrivalMilliseconds + 400))
    }
    guard self.engine === engine else { return }
    conversations[item.chat.id]?.forgetTurn(item)
    turns.removeAll { $0.id == item.id && $0.prompt?.key == key }
    receipts[item.id] = nil
    await refresh(again: true)
  }

  private(set) var rosterDate: ContinuousClock.Instant?
  private(set) var roster = [String: Chat]()
  private(set) var pages = [SpacePage]()
  private(set) var selected: String?
  private var choiceKey: String?
  var libraryFilter: String {
    get { choiceKey.flatMap { device.string(forKey: $0 + ".library") } ?? "all" }
    set { if let choiceKey { device.set(newValue, forKey: choiceKey + ".library") } }
  }
  private(set) var revision = 0
  private func lastBotStore(_ selected: String?) -> Vault? {
    guard let choiceKey, let selected else { return nil }
    return Vault(service: store.service, account: "\(choiceKey).\(selected).lastBot")
  }
  var lastBotID: String? { lastBotStore(selected)?.value }
  func remember(_ chat: Chat, fromHome: Bool = false) {
    if fromHome, homeID == pages.first?.allKey, let space = chat.spaceId { select(space) }
    guard !chat.isGroup, chat.spaceId == selected else { return }
    lastBotStore(selected)?.set(chat.id)
  }
  private var page: SpacePage? { pages.first { $0.id == selected } }
  var sections: [ChatSection]? { page?.sections }

  func select(_ id: String) {
    guard selected != id, pages.contains(where: { $0.id == id }) else { return }
    if selected != nil { search.switchSpace(in: self) }
    playback.stop()
    revision += 1
    computers = Computers()
    selected = id
    if let choiceKey { device.set(id, forKey: choiceKey) }
  }
  private(set) var primary: Chat?
  /// The current space's name.
  var space: String? { page?.name }
  /// The person's.
  private(set) var isDeploymentOwner = false
  private(set) var initials: String?
  /// The sections this device folded. They outlive the session, as in Expo.
  private var folds = Set<String>()
  private var foldsKey: String { choiceKey.map { $0 + ".folds" } ?? "tangow.collapsed_sections" }
  var clearSuggestions: () -> Void = { INInteraction.deleteAll(completion: nil) }
  var signedIn: Bool { credential != nil }
  private(set) var endpoint: Endpoint?
  var server: String { endpoint?.origin.absoluteString ?? "" }

  func chooseServer(_ input: String, id: String, secret: String, reset: Bool = false) async throws {
    guard !busy, !unreadable, !needsRemoval else { throw Failure.storage }
    let previous = endpoint
    let current = engine
    var next: Endpoint?
    if !reset {
      let candidate = try await Engine().endpoint(input, id: id, secret: secret, saved: previous)
      do { try await candidate.probe() }
      catch let refusal as AccessRefusal { throw Failure.rejected(Access.message(refused: refusal.refused)) }
      catch Failure.server { throw Failure.rejected(t("That URL did not look like a Tangow server")) }
      catch { throw Failure.rejected(t("Could not reach that server")) }
      next = candidate
    }
    try Task.checkCancellation()
    guard !busy, !unreadable, !needsRemoval, current === engine, previous == endpoint,
      try store.endpoint() == previous else { throw Failure.storage }
    let changed = next?.origin != previous?.origin
    if !changed {
      next?.token = credential?.token
      next?.starting = previous?.starting
      next?.choiceOrigin = previous?.choiceOrigin
    }
    try commit(next)
    endpoint = next
    serverRevision += 1
    if changed {
      uncertainPassword = false
      if signedIn { await logout(committed: true) } else { clearSuggestions() }
    } else { credential = next?.credential }
    error = nil
  }

  /// The images and files this person has seen, and where every session keeps its own.
  private(set) var media: Media?
  var cabinet: URL { .cachesDirectory.appending(path: store.service + ".media") }

  init(
    store: Vault = Vault(service: Bundle.main.bundleIdentifier!), commit: ((Endpoint?) throws -> Void)? = nil,
    device: UserDefaults = .standard,
    transport: @escaping (URLRequest) async throws -> Data = HTTP.send,
    stream: @escaping (URLRequest) -> AsyncThrowingStream<Data, Error> = HTTP.stream,
    download: @escaping (URLRequest, URL) async throws -> Void = HTTP.download,
    speech: Speech = .phone
  ) {
    self.store = store
    self.commit = commit ?? store.commit
    self.device = device
    debugMode = device.bool(forKey: "tangow.display-agent-steps")
    self.transport = transport
    self.stream = stream
    self.download = download
    self.speech = speech
    restore()
  }

  func restore() {
    do {
      endpoint = try store.endpoint()
      credential = endpoint?.credential
      pendingChange = uncertainPassword ? UUID() : nil
      unreadable = false
      if !signedIn { error = passwordNotice }
      if signedIn { engine = Engine(debug: debugMode) } else { try? eraseMedia() }
    } catch { unreadable = true }
  }

  private(set) var serverRevision = 0
  var explicitLogin = false
  var onboarding: FirstArrival?
  private var waitingBot: String?

  func saveArrival(_ checkpoint: Endpoint.Arrival?) throws {
    guard var target = endpoint, signedIn, try store.endpoint() == target else { throw Failure.storage }
    if target.starting == checkpoint { return }
    target.starting = checkpoint
    try commit(target)
    endpoint = target
  }
  func clearAuthError() { error = nil }

  func recoveryURL() async -> String? {
    guard let endpoint, !signedIn else { return nil }
    var request = endpoint.request("api/auth/capabilities", body: Data())
    request.httpMethod = "GET"
    request.httpBody = nil
    struct Capabilities: Decodable { let passwordReset: Bool; let resetUrl: String? }
    guard let data = try? await transport(request),
      let result = try? JSONDecoder().decode(Capabilities.self, from: data),
      result.passwordReset, let url = result.resetUrl, !url.isEmpty,
      endpoint == self.endpoint, !Task.isCancelled else { return nil }
    return url
  }

  func mail(_ email: String, reset: String?) async -> Bool {
    guard let endpoint, !busy, !signedIn else { return false }
    busy = true
    defer { busy = false }
    error = nil
    do {
      var values = ["email": email]
      values["redirectTo"] = reset
      let action = reset == nil ? "send-verification-email" : "request-password-reset"
      let body = try JSONEncoder().encode(values)
      _ = try await transport(endpoint.request("api/auth/" + action, body: body))
      return self.endpoint == endpoint
    } catch {
      self.error = settingsFailure(error, t("Could not continue"))
      return false
    }
  }

  func login(server: String, email: String, password: String) async {
    _ = await authenticate(server: server, email: email, password: password, name: nil)
  }

  /// A null registration token or an unverified login opens the mailbox step. Never repeat a registration
  /// whose response was lost. A sign-in can recover the session without another write.
  func authenticate(server: String, email: String, password: String, name: String?) async -> Bool {
    guard !busy, !signedIn, !needsRemoval, !unreadable else { return false }
    busy = true
    defer { busy = false }
    error = nil
    do {
      var target = try await Engine().endpoint(server)
      if let endpoint {
        guard endpoint.origin == target.origin else { throw Failure.invalid }
        target.access = endpoint.access
        target.choiceOrigin = endpoint.choiceOrigin
      }
      let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
      func send(_ name: String?) async throws -> String? {
        var fields = ["email": address, "password": password]
        if let name {
          let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
          let prefix = String(address.prefix { $0 != "@" })
          fields["name"] = clean.isEmpty ? (prefix.isEmpty ? "User" : prefix) : clean
        }
        let body = try JSONEncoder().encode(fields)
        let path = name == nil ? "api/auth/sign-in/email" : "api/auth/sign-up/email"
        let data = try await transport(target.request(path, body: body))
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        if name != nil, json?["token"] is NSNull { return nil }
        guard let token = json?["token"] as? String, !token.isEmpty else { throw Failure.server }
        return token
      }
      do {
        guard let token = try await send(name) else { return true }
        target.token = token
      } catch let refusal as AccessRefusal { throw refusal }
      catch Failure.verification { return true }
      catch Failure.rejected(let reason) { throw Failure.rejected(reason) }
      catch let error as URLError where [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .secureConnectionFailed].contains(error.code) {
        throw Failure.rejected(t("Could not reach that server"))
      }
      catch {
        guard name != nil else { throw error }
        do { target.token = try await send(nil) }
        catch Failure.verification { return true }
        catch { throw Failure.server }
        guard target.token != nil else { throw Failure.server }
      }
      guard try store.endpoint() == endpoint else { throw Failure.storage }
      target.starting = name == nil ? nil : .registered
      try commit(target)
      endpoint = target
      credential = target.credential
      uncertainPassword = false
      engine = Engine(debug: debugMode)
    } catch let refusal as AccessRefusal { self.error = refusal.message }
    catch Failure.rejected(let message) { self.error = message } catch Failure.invalid {
      self.error = t("Invalid server URL")
    } catch Failure.unauthorized {
      self.error = t("Wrong email or password.")
    } catch {
      self.error = name == nil ? t("Could not continue") : t("Your account may be ready. Check your email or sign in.")
    }
    return false
  }

  func poll(
    active: Bool, sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) async {
    guard active else { return }
    while !Task.isCancelled {
      await refresh()
      do { try await sleep(.seconds(5)) } catch { return }
    }
  }

  /// The conversation with a bot or a group, kept while signed in so coming back shows it at once.
  func conversation(with chat: Chat) -> Conversation {
    if let held = conversations[chat.id] {
      if held.chat.spaceId == chat.spaceId && held.chat.isGroup == chat.isGroup { return held }
      held.leave()
    }
    let made = Conversation(chat, session: self)
    conversations[chat.id] = made
    return made
  }

  func sample(_ text: String, botId: String? = nil, space: String? = nil) async throws -> Data {
    guard let credential, let engine else { throw CancellationError() }
    var input = ["text": text]
    input["botId"] = botId
    let body = try JSONEncoder().encode(input)
    let request = credential.request("api/voice/speak", body: body, space: space ?? selected)
    return try await expiring(engine, credential) { try await transport(request) }
  }

  /// Makes one call as the signed-in person, and drops an answer that lands after they left.
  func ask<T>(
    for chat: Chat? = nil, in fixedSpace: String? = nil, accountOnly: Bool = false, bytes: Data? = nil, _ wording: (Engine) async throws -> Read,
    then use: (Engine, String) async throws -> T
  ) async throws -> T {
    guard let credential, let engine else { throw CancellationError() }
    let space = fixedSpace ?? (accountOnly ? nil : (chat == nil ? selected : chat?.spaceId))
    let generation = revision
    func valid() -> Bool {
      guard self.engine === engine else { return false }
      if accountOnly { return true }
      if chat == nil && fixedSpace == nil { return generation == revision }
      return space == nil || pages.contains { $0.id == space }
    }
    let request = try await wording(engine)
    let body = try await request.bodyData(bytes)
    guard valid() else { throw CancellationError() }
    return try await expiring(engine, credential) {
      let data = try await transport(
        credential.request(request.path, body: body,
          space: space))
      guard valid() else { throw CancellationError() }
      let answer = try await use(engine, String(decoding: data, as: UTF8.self))
      guard valid() else { throw CancellationError() }
      return answer
    }
  }

  /// Hands over the live stream of a conversation until it ends.
  func listen(
    to chat: Chat, _ hear: (Engine, AsyncThrowingStream<Data, Error>) async throws -> Void
  ) async throws {
    try await call(chat, { try await $0.subscribe(chat) }) { try await hear($0, stream($1)) }
  }

  /// Makes a call in a conversation's own space, whose answer does not come as one text.
  private func call<T>(
    _ chat: Chat, _ wording: (Engine) async throws -> Read,
    _ use: (Engine, URLRequest) async throws -> T
  ) async throws -> T {
    guard let credential, let engine else { throw CancellationError() }
    let request = try await wording(engine)
    let space = chat.spaceId
    guard self.engine === engine, space == nil || pages.contains(where: { $0.id == space }) else {
      throw CancellationError()
    }
    return try await expiring(engine, credential) {
      try await use(
        engine,
        credential.request(request.path, body: Data(request.body.utf8),
          space: space))
    }
  }

  /// Opens what this person kept here, and erases any other's.
  private func openMedia() {
    let owner = SHA256.hash(data: Data((choiceKey ?? server).utf8))
      .map { String(format: "%02x", $0) }.joined()
    try? eraseMedia(but: owner)
    media = Media(folder: cabinet.appending(path: owner)) { [weak self] artifact, chat, place in
      guard let self else { throw CancellationError() }
      return try await call(chat, { try await $0.artifact(chat, artifact.id) }) {
        try await self.download($1, place)
      }
    }
  }
  /// Only ever removes what the cabinet lists.
  private func eraseMedia(but owner: String? = nil) throws {
    let files = FileManager.default
    guard files.fileExists(atPath: cabinet.path) else { return }
    for folder in try files.contentsOfDirectory(at: cabinet, includingPropertiesForKeys: nil)
    where folder.lastPathComponent != owner { try files.removeItem(at: folder) }
  }

  /// Signs the person out once the server refuses them, unless someone else signed in since.
  private func expiring<T>(_ engine: Engine, _ original: Credential, _ work: () async throws -> T) async throws -> T {
    let pending = account.changing ? nil : pendingChange
    do {
      let result = try await work()
      guard self.engine === engine else { throw CancellationError() }
      if let pending, pending == pendingChange, self.engine === engine, original == credential {
        uncertainPassword = false
      }
      return result
    } catch Failure.unauthorized {
      if self.engine === engine, original == credential, !account.changing { await logout(revoke: false) }
      throw Failure.unauthorized
    }
  }

  var updateError: String?
  private var updates: [String: Task<Void, Never>] = [:]
  func organize(_ chat: Chat, pin: Bool) async {
    guard let engine, pin ? chat.isGroup && chat.pinned != nil : chat.canMute == true else {
      return
    }
    let previous = updates[chat.id]
    let task = Task {
      await previous?.value
      guard self.engine === engine else { return }
      await save(chat, pin: pin, engine: engine)
    }
    updates[chat.id] = task
    await task.value
    if updates[chat.id] == task { updates[chat.id] = nil }
  }

  private func save(_ chat: Chat, pin: Bool, engine: Engine) async {
    do {
      let request = try await engine.organize(
        chat, action: pin ? "pin" : "mute",
        value: pin ? chat.pinned != true : !chat.muted)
      guard self.engine === engine else { return }
      await arrange()
      try await ask(for: chat, { _ in request }, then: { _, _ in () })
      await refresh(again: true)
      try await engine.restore(chat)
    } catch {
      guard self.engine === engine else { return }
      try? await engine.restore(chat)
      await arrange()
      guard self.engine === engine else { return }
      if case Failure.rejected(let reason) = error {
        updateError = reason
      } else {
        updateError = t("Could not update chat")
      }
    }
  }

  /// Folds a section, or opens it again.
  func fold(_ section: String) async {
    if folds.remove(section) == nil { folds.insert(section) }
    device.set(Array(folds), forKey: foldsKey)
    await arrange()
  }

  /// Shows the inbox already read under the latest folds.
  func arrange() async {
    guard let engine else { return }
    let folded = folds
    guard let arranged = try? await engine.refold(folded),
      self.engine === engine, folds == folded
    else { return }
    guard arranged.map(\.id) == pages.map(\.id) else { return }
    if pages != arranged { pages = arranged }
  }

  /// Reads the list; `again` reads it once more when an older read is already under way.
  func refresh(again: Bool = false) async {
    guard let credential, let engine else { return }
    if let pending {
      await pending.value
      if again, self.engine === engine { await refresh() }
      return
    }
    let task = Task { await loadInbox(credential, engine) }
    pending = task
    await task.value
  }

  private func loadInbox(_ credential: Credential, _ engine: Engine) async {
    let space = selected
    let generation = revision
    func read(_ name: String) async throws -> String {
      let request = try await engine.request(name)
      guard self.engine === engine, generation == revision else { throw CancellationError() }
      let data = try await transport(
        credential.request(request.path, body: Data(request.body.utf8),
          space: space)
      )
      return String(decoding: data, as: UTF8.self)
    }
    do {
      let me = try await read("me")
      try Task.checkCancellation()
      let version = filing.version
      let list = try await read("spaces/list")
      guard generation == revision else { throw CancellationError() }
      // Read only now: a fold made while the list was loading counts.
      var inbox = try await engine.inbox(list, me: me, folded: folds, version: version)
      var groups = [String: Change]()
      for chat in inbox.roster where chat.isGroup && conversations[chat.id] != nil {
        groups[chat.id] = try? await engine.again(chat.id)
      }
      guard self.engine === engine else { return }
      Task { await updateContext(engine, me: me) }
      if pages.isEmpty {
        choiceKey = inbox.viewer.map { "tangow.space.\(endpoint?.choiceOrigin ?? server).\($0)" }
        openMedia()
        folds = Set(device.stringArray(forKey: foldsKey) ?? [])
        if !folds.isEmpty {
          inbox.pages = try await engine.refold(folds)
          guard self.engine === engine else { return }
        }
      }
      let preferred = selected ?? choiceKey.flatMap { device.string(forKey: $0) }
      if pages != inbox.pages {
        let surviving = Set(inbox.pages.map(\.id))
        for old in pages where !surviving.contains(old.id) { try? lastBotStore(old.id)?.clear() }
        skillDrafts = skillDrafts.filter { surviving.contains($0.key.first ?? "") }
        forms = forms.filter { surviving.contains($0.key.space) }
        spaceEdits = spaceEdits.filter { surviving.contains($0.key) }
        pages = inbox.pages
      }
      select(pages.first { $0.id == preferred }?.id ?? inbox.current)
      showTurns(inbox.turns)
      primary = inbox.primary
      if inbox.due == false, let id = waitingBot, id == primary?.id, onboarding == nil {
        let api = Services(self)
        if (try? await api.raw("onboarding/promptFocus", ["botId": id])) != nil {
          waitingBot = nil
        }
        try api.check()
      }
      if let bot = primary, waitingBot != bot.id, let personal = inbox.personal, bot.spaceId == personal,
        onboarding == nil, inbox.due == true || endpoint?.starting?.belongs(to: bot.id) == true {
        select(personal)
        waitingBot = bot.id
        onboarding = FirstArrival(session: self, bot: bot)
      } else if onboarding?.bot.id != primary?.id {
        onboarding = nil
      }
      isDeploymentOwner = inbox.isDeploymentOwner == true
      initials = inbox.initials
      rosterDate = .now
      roster = Dictionary(inbox.roster.map { ($0.id, $0) }) { first, _ in first }
      for form in forms.values where !form.kind.id.isEmpty && roster[form.kind.id] == nil {
        Task { await form.checkMissing(self) }
      }
      for (id, talk) in conversations {
        guard let chat = roster[id], talk.chat.spaceId == nil || chat.spaceId == talk.chat.spaceId,
          chat.isGroup == talk.chat.isGroup
        else {
          if let space = talk.chat.spaceId, !pages.contains(where: { $0.id == space }) {
            talk.leave()
          } else if talk.chat.isGroup {
            talk.check()
          }
          continue
        }
        // Back in a group, the person opens it anew.
        if talk.gone { conversations[id] = nil } else { talk.meet(chat) }
        // Its lead and members decide whom the next message answers.
        if let change = groups[id] { talk.apply(change) }
      }
      error = nil
    } catch is CancellationError {
      if self.engine === engine, generation != revision, !Task.isCancelled {
        pending = nil
        await refresh()
        return
      }
    } catch Failure.unauthorized {
      if self.engine === engine, self.credential == credential, !account.changing { await logout(revoke: false) }
    } catch let refusal as AccessRefusal {
      if self.engine === engine { self.error = refusal.message }
    } catch {
      if self.engine === engine { self.error = t("Could not load bots") }
    }
    if self.engine === engine { pending = nil }
  }

  private func showTurns(_ items: [WaitingItem]) {
    var next = items.filter { !answered.contains($0.prompt?.requestID ?? "") }
    for (index, item) in turns.enumerated() where receipts[item.id] != nil {
      if !next.contains(where: { $0.id == item.id }) {
        next.insert(item, at: min(index, next.count))
      }
    }
    if turns != next {
      let ids = Set(next.map(\.id))
      for item in turns where !ids.contains(item.id) {
        conversations[item.chat.id]?.forgetTurn(item)
      }
      turns = next
    }
  }

  func logout(revoke: Bool = true) async { await logout(revoke: revoke, committed: false) }

  private func logout(revoke: Bool = true, committed: Bool) async {
    harnessStatus = nil
    guard !busy else { return }
    busy = true
    defer { busy = false }
    pending?.cancel()
    pending = nil
    playback.stop()
    Media.forgetPictures()
    for page in pages { try? lastBotStore(page.id)?.clear() }
    engine = nil
    lastContext = nil
    account.photo = nil
    computers = Computers()
    account = AccountState()
    spaceEdits.removeAll()
    skillDrafts.removeAll()
    forms.removeAll()
    filing = Filing()
    botDrafts.removeAll()
    for talk in conversations.values { talk.leave() }
    conversations = [:]
    turns = []
    answered = []
    updates = [:]
    updateError = nil
    receipts = [:]
    search.edit("", in: self)
    rosterDate = nil
    roster = [:]
    pages = []
    selected = nil
    folds = []
    choiceKey = nil
    primary = nil
    isDeploymentOwner = false
    initials = nil
    unreadable = false
    error = nil
    await media?.close()
    media = nil
    do {
      try eraseMedia()
      if !committed {
        var saved = endpoint
        saved?.token = nil
        saved?.starting = nil
        try commit(saved)
        endpoint = saved
      }
      needsRemoval = false
    } catch {
      needsRemoval = true
      return
    }
    let previous = credential
    credential = nil
    waitingBot = nil
    explicitLogin = true
    onboarding = nil
    error = passwordNotice
    if revoke, let previous {
      Task { [transport] in
        _ = try? await transport(
          previous.request("api/auth/sign-out", body: Data("{}".utf8)))
      }
    }
    clearSuggestions()
  }
}
