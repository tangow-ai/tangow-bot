import SwiftUI

/// A row that can change in place.
@MainActor @Observable final class Line: Identifiable {
  let id: String
  fileprivate(set) var row: Row
  fileprivate(set) var decision: Decision?
  var copyText: String? { row.copyText }
  init(_ row: Row) {
    id = row.id
    self.row = row
  }
}

/// One conversation: what it shows, what is being typed, and the stream that keeps it live.
@MainActor @Observable final class Conversation: Identifiable {
  /// The bot or group as the list last described it.
  struct RoutineLink: Hashable { let bot, id: String }
  var routineLink: RoutineLink?
  var taskCount: Int?
  var ring: String?
  func open(_ destination: Prompt.Destination) -> Chat? {
    guard let session, let space = destination.spaceId ?? chat.spaceId,
      session.pages.contains(where: { $0.id == space })
    else { refusal = t("Could not load this chat"); return nil }
    session.select(space)
    if let known = session.roster[destination.id], known.isGroup, known.spaceId == space { return known }
    return Chat(
      id: destination.id, name: destination.label, preview: "", unread: false, muted: false,
      avatar: "", updatedAt: nil, status: "", working: false, spaceId: space, members: [])
  }
  func helper(_ id: String) -> Chat? {
    guard let chat = session?.roster[id], !chat.isGroup, chat.spaceId == self.chat.spaceId else {
      refusal = t("Could not load this chat")
      return nil
    }
    return chat
  }
  private(set) var chat: Chat
  nonisolated let id: String
  var name: String { chat.name }
  @ObservationIgnored weak var session: Session?

  /// Oldest first, nil until the first answer. Each line is watched on its own, so a streamed word
  /// draws its own line again and leaves the list alone.
  private(set) var live: [Line]?
  private var found: [Line]?
  private(set) var focus: String?
  private var foundOlder: String?
  private var request = UUID()
  private var clearID: String?
  private(set) var clearing = false
  var readingError: String?

  func speak(id: String) async {
    guard let session, !gone, !dictation.on else { return }
    do {
      let api = Services(session, chat: chat)
      guard let reading = try await session.engine?.reading(self.id, id, pinned: found != nil), !gone else { return }
      try await session.playback.play(api, reading: reading, id: id)
    } catch is CancellationError {} catch {
      if !gone { readingError = settingsFailure(error, t("Could not speak")) }
    }
  }

  func clearConversation() async {
    guard let session, !gone, !chat.isGroup, !clearing else { return }
    clearing = true
    defer { clearing = false }
    refusal = nil
    let previous = clearID
    let api = Services(session, chat: chat)
    var failure: Error?
    do {
      try await session.ask(for: chat, { try await $0.botRequest("threads/clear", id, [:]) },
        then: { _, _ in })
    } catch { failure = error }
    guard !gone, (try? api.check()) != nil else { return }
    let loaded = await load()
    guard !gone, (try? api.check()) != nil else { return }
    guard clearID == previous else { return }
    if let failure {
      refusal = settingsFailure(failure, t("Could not confirm whether the conversation was cleared."))
    } else {
      resetHistory()
      if !loaded {
        live = nil
        unreachable = true
      }
    }
  }

  private func resetHistory() {
    latest()
    reply = nil
    cancelEdit()
    session?.playback.stop()
  }
  private(set) var older: String?
  private(set) var loadingEarlier = false
  private(set) var stoppable = false
  var hasEarlier: Bool { (found == nil ? older : foundOlder) != nil }
  private var outgoing = [Line]()
  @ObservationIgnored private var awaitingEcho = Set<String>()
  var timeline: [Line]? { outgoing.isEmpty ? live : (live ?? []) + outgoing }
  var lines: [Line]? { found ?? timeline }

  func latest() {
    request = UUID()
    found = nil
    focus = nil
  }

  var joinsLive: Bool {
    guard let last = found?.last else { return false }
    return live?.contains { $0.id == last.id } == true
  }

  func earlier(search: Bool = true) async {
    let pinned = search && found != nil
    guard !loadingEarlier, let cursor = pinned ? foundOlder : older else { return }
    loadingEarlier = true
    defer { loadingEarlier = false }
    refusal = nil
    await history(before: cursor, pinned: pinned)
  }

  func locate(_ entry: String) async {
    refusal = nil
    latest()
    let mine = request
    if live == nil, !(await load()) {
      if request == mine && !Task.isCancelled { refusal = t("Could not open message") }
      return
    }
    guard request == mine else { return }
    await history(around: entry, pinned: true)
  }

  private func history(before: String = "", around: String = "", pinned: Bool) async {
    guard let session else { return }
    reading += 1
    defer { reading -= 1 }
    if let quietRead {
      quietRead.cancel()
      await quietRead.value
    }
    let chat = chat
    let mine = request
    do {
      let change = try await session.ask(
        for: chat, { try await $0.history(chat, before: before, around: around) },
        then: { engine, raw in
          try Task.checkCancellation()
          guard !pinned || request == mine else { throw CancellationError() }
          return try await engine.page(id, raw, around: around, before: before, pinned: pinned)
        })
      if !pinned {
        apply(change)
      } else if request == mine, !Task.isCancelled, let target = change.focus ?? focus,
        change.rows.contains(where: { $0.id == target }) {
        find(change.rows)
        foundOlder = change.older
        focus = target
      }
    } catch {
      guard !Task.isCancelled, !pinned || request == mine else { return }
      refusal = around.isEmpty ? t("Could not load earlier messages") : t("Could not open message")
    }
  }

  // The two views own their edits. When both release a draft, its changes go with it.
  @ObservationIgnored private let drafts = NSMapTable<NSString, Decision.Edits>.strongToWeakObjects()
  func edits(for prompt: Prompt) -> Decision.Edits {
    guard prompt.kind == "draft", !prompt.key.isEmpty else { return Decision.Edits() }
    let id = prompt.requestID as NSString
    if let edits = drafts.object(forKey: id) { return edits }
    let edits = Decision.Edits()
    drafts.setObject(edits, forKey: id)
    return edits
  }

  @ObservationIgnored private var feedCards: [String: Decision] = [:]
  func card(_ item: WaitingItem) -> Decision? {
    guard let prompt = item.prompt else { return nil }
    if let prior = feedCards[item.id], prior.prompt == prompt { return prior }
    let next = Decision(prompt, row: item.id, in: self)
    feedCards[item.id] = next
    return next
  }

  func forgetTurn(_ item: WaitingItem) {
    feedCards[item.id] = nil
  }

  /// A receipt stops further taps even if the following snapshot is lost. Only the server's
  /// updated card can show a decision or release that lock.
  @ObservationIgnored private var responding = Set<String>()
  func answer(row: String, key: String, input: String, secret: String) async -> Bool {
    guard let session else { return false }
    let chat = chat
    guard let decision = feedCards[row] ?? live?.first(where: { $0.id == row })?.decision,
      decision.space == chat.spaceId
    else { return false }
    func current() -> Bool {
      !gone && !key.isEmpty && self.chat.spaceId == chat.spaceId
        && (session.turns.contains { $0.id == row && $0.prompt?.key == key }
          || live?.contains { $0.id == row && $0.row.prompt?.key == key } == true)
    }
    let requestID = decision.prompt.requestID
    guard current(), responding.insert(requestID).inserted else { return false }
    var body = ""
    struct Receipt: Decodable { let ok: Bool }
    do {
      try await session.ask(
        for: chat,
        { engine in
          let request = try await engine.answer(
            chat, row: row, key: key, input: input, secret: secret)
          guard current(), !Task.isCancelled else { throw CancellationError() }
          body = decision.prompt.receiptBody(request)
          return request
        },
        then: { _, raw in
          struct Envelope: Decodable { let json: Receipt }
          guard try JSONDecoder().decode(Envelope.self, from: Data(raw.utf8)).json.ok else {
            throw CancellationError()
          }
        })
      Task { await session.acknowledge(requestID, body: body) }
      if live != nil { await load() }
      return true
    } catch {
      if case Failure.rejected(let reason) = error, decision.prompt.secret == nil {
        decision.error = reason
      }
      if feedCards[row] != nil { await session.refresh(again: true) }
      if live != nil { await load() }
      responding.remove(requestID)
      return false
    }
  }

  func stop() async {
    guard let session, stoppable, !sending, !gone else { return }
    sending = true
    defer { sending = false }
    refusal = nil
    let chat = chat
    do {
      try await session.ask(for: chat, { try await $0.stop(chat) }, then: { _, _ in })
      await load()
    } catch {
      if case Failure.rejected(let reason) = error { refusal = reason }
      else { refusal = t("Failed to stop work") }
    }
  }
  var rows: [Row]? { lines?.map(\.row) }
  private(set) var unreachable = false
  private(set) var working = false
  /// The bot works and has not written yet.
  private(set) var typing = false
  private(set) var activity: String?
  private(set) var status: String?
  private(set) var answering = false
  private(set) var asker: String?
  /// The bots at work in a group.
  private(set) var workers: [Speaker] = []
  /// The person is no longer in this group, or it was deleted.
  private(set) var gone = false
  /// Counts the times words arrived, and the messages sent, for the list to react to.
  private(set) var arrivals = 0
  private(set) var sent = 0

  var picking = false
  var pending = [PendingFile]()
  var skips = [String]()
  @ObservationIgnored lazy var writing = Writing(self)
  private(set) var rowCount = 0
  var context: ReplyContext?
  var draft = "" { didSet { writing.changed(from: oldValue) } }
  var editing: MessageEdit?

  func cancelEdit() {
    editing = nil
    pending.removeAll { $0.fromEdit }
  }

  func dimmed(_ row: Row) -> Bool {
    guard let editing, let lines, let first = lines.firstIndex(where: { $0.id == editing.id }) else { return false }
    return lines[first...].contains { $0.id == row.id }
  }

  func beginEdit(_ edit: MessageEdit) {
    guard !sending, !gone, found == nil, let row = live?.first(where: { $0.id == edit.id })?.row,
      row.edit == edit, !dimmed(row) else { return }
    cancelEdit()
    pending.insert(contentsOf: edit.files.map {
      PendingFile(name: $0.name, type: "", bytes: Data(), preview: nil, artifact: $0, fromEdit: true)
    }, at: 0)
    reply = nil
    editing = edit
    place(edit.text, over: NSRange(0..<draft.utf16.count))
    mentions.close()
  }

  func removePreview(_ message: String) async {
    guard let session, !gone else { return }
    do {
      try await session.ask(for: chat, { try await $0.removeCard(message) }, then: { _, _ in })
      await load()
    } catch {
      if case Failure.rejected(let reason) = error { refusal = reason }
      else { refusal = t("Try again.") }
    }
  }
  @ObservationIgnored private(set) lazy var mentions = Mentions(self)
  @ObservationIgnored private(set) lazy var dictation = Dictation(self)
  /// Where the caret goes after a change made for the person. It opens the keyboard, and Undo takes
  /// the change back.
  struct Landing: Equatable {
    let id = UUID()
    let caret: Int
  }
  private(set) var landing: Landing?
  func place(_ words: String, over range: NSRange) {
    edit(range, words)
    let caret = range.location + words.utf16.count
    mentions.read(at: caret)
    landing = Landing(caret: caret)
  }
  /// Every change of the draft, in place: the names picked in it follow.
  func edit(_ range: NSRange, _ words: String) {
    draft = (draft as NSString).replacingCharacters(in: range, with: words)
    mentions.follow(range, by: words.utf16.count, in: draft)
  }
  /// Takes in what the field holds. The caret is nil while text is selected.
  func write(_ text: String, caret: Int?) {
    if draft != text {
      let change = (draft as NSString).change(to: text as NSString)
      edit(change.range, change.words)
    }
    mentions.read(at: caret)
  }
  /// The message the next one answers.
  private(set) var reply: Target?
  func answer(_ target: Target?) {
    if let target, let editing, let lines, let first = lines.firstIndex(where: { $0.id == editing.id }),
       lines[first...].contains(where: { $0.row.target?.id == target.id }) { return }
    reply = target
  }
  /// Counts the reactions the server took.
  private(set) var reacted = 0
  /// Reactions leave one after the other, in the order they were chosen.
  @ObservationIgnored private var leaving: [(key: [String], task: Task<Void, Never>)] = []
  private(set) var sending = false
  private var refusal: String?
  private var failure: Failed?
  private var dismissed: String?
  /// The messages tried since one last left. The server may hold any of them, its answer lost, so
  /// each keeps its nonce however often the person goes from one to another.
  @ObservationIgnored private var unsent:
    [(text: String, target: String?, names: [String], files: [UUID], nonce: String)] = []

  /// The latest `follow` still running: one that was replaced ends after the next has begun.
  @ObservationIgnored private var watch: UUID?
  @ObservationIgnored private var unseen = false
  @ObservationIgnored private var marking = false
  /// The latest list has no such group.
  @ObservationIgnored private var unlisted = false
  @ObservationIgnored private var checking = false

  init(_ chat: Chat, session: Session) {
    self.chat = chat
    id = chat.id
    self.session = session
  }

  /// What the empty field asks for.
  var prompt: String { answering ? t("Answer {name}…", ["name": asker ?? name]) : t("Message {name}", ["name": name]) }
  func meet(_ chat: Chat) {
    if self.chat.spaceId != chat.spaceId { pending = []; skips = [] }
    set(\.chat, chat)
    unlisted = false
  }
  private func cancelAuthorizations() {
    for line in (live ?? []) + (found ?? []) where line.decision?.prompt.connector != nil {
      line.decision?.authorization.cancel()
    }
  }
  func closeCards() async {
    cancelAuthorizations()
    for line in live ?? [] {
      if let decision = line.decision {
        await decision.close()
        decision.question = nil
      }
    }
    try? await session?.engine?.closeCards(id)
  }
  func leave() {
    cancelAuthorizations()
    dictation.cancel()
    gone = true
    context = nil
    editing = nil
    mentions.clear()
    draft = ""
    reply = nil
    drafts.removeAllObjects()
    feedCards = [:]
    outgoing = []
    pending = []
    skips = []
  }

  /// The list left this group out, as it also does while too few of its bots are active. It is gone
  /// once the server refuses its page too.
  func check() {
    unlisted = true
    guard watch != nil, !gone, !checking else { return }
    checking = true
    Task {
      await load()
      checking = false
    }
  }

  var words: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
  var hasContent: Bool { !words.isEmpty || !pending.isEmpty }
  var canSend: Bool { !gone && !sending && !picking && hasContent }
  var error: String? { refusal ?? (failure?.run == dismissed ? nil : failure?.text) }
  func dismiss() {
    if refusal == nil { dismissed = failure?.run }
    refusal = nil
  }

  @ObservationIgnored private var reading = 0
  @ObservationIgnored private var quietRead: Task<Void, Never>?

  /// A requested read takes priority over a background check. Drop unwanted answers before the
  /// engine sees them, since it only hands changed rows back once.
  @discardableResult func load(while wanted: () -> Bool = { true }) async -> Bool {
    if let quietRead {
      quietRead.cancel()
      await quietRead.value
    }
    guard wanted(), !Task.isCancelled else { return false }
    return await read(quiet: false, while: wanted)
  }

  private func read(quiet: Bool, while wanted: () -> Bool) async -> Bool {
    reading += 1
    defer { reading -= 1 }
    guard let session, !gone else { return false }
    let settled = !sending
    do {
      let chat = chat
      let change = try await session.ask(
        for: chat,
        { try await $0.read(chat) },
        then: { engine, page in
          guard wanted(), !gone else { throw CancellationError() }
          return try await engine.open(id, page, whole: lines == nil)
        })
      let again = lines != nil
      apply(change)
      if settled, !sending, !outgoing.isEmpty { outgoing = [] }
      if again, change.rows.contains(where: { $0.kind == .bot }) { arrivals += 1 }
      if unreachable { unreachable = false }
      return true
    } catch {
      if quiet { return false }
      if unlisted, case Failure.rejected = error { leave() }
      if wanted() { unreachable = lines == nil }
      return false
    }
  }

  /// The stream is still live. Recover changes for which no usable event arrived.
  func reconcile(
    visible: @escaping () -> Bool,
    sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) async {
    func latestVisible() -> Bool {
      !Task.isCancelled && !gone && visible() && live != nil && found == nil && !loadingEarlier
    }
    while !gone && !Task.isCancelled {
      do { try await sleep(working ? .seconds(5) : .seconds(30)) } catch { return }
      guard latestVisible(), reading == 0, quietRead == nil, !sending else { continue }
      let task = Task {
        guard latestVisible() else { return }
        _ = await read(quiet: true, while: latestVisible)
      }
      quietRead = task
      await withTaskCancellationHandler { await task.value } onCancel: { task.cancel() }
      quietRead = nil
    }
  }

  /// Stays live while the conversation is on screen, reconnecting after each drop.
  func follow(
    sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) async {
    guard let session else { return }
    let mine = UUID()
    watch = mine
    defer { if watch == mine { watch = nil } }
    let here = { self.watch == mine && !self.gone && !Task.isCancelled }
    var delay = Duration.milliseconds(250)
    while true {
      if await load(while: here), here() {
        see(sleep)
        try? await session.listen(to: chat) { engine, chunks in
          var frames = Frames()
          for try await chunk in chunks {
            guard here() else { return }
            let events = frames.take(chunk)
            if events.isEmpty { continue }
            let change = try await engine.events(id, events)
            apply(change)
            delay = .milliseconds(250)
            if change.words {
              arrivals += 1
              see(sleep)
            }
            // The page holds the whole reply, even when an event that carried it was unreadable.
            if change.stale { Task { if await load(while: here), here() { see(sleep) } } }
            // At most one update per frame, however fast the server writes.
            try await Task.sleep(for: .milliseconds(16))
          }
        }
      }
      guard session.signedIn, here() else { return }
      do { try await sleep(delay) } catch { return }
      delay = min(delay * 2, .seconds(5))
    }
  }

  func send() async {
    guard let session, canSend else { return }
    latest()
    let typed = draft
    let message = words
    let answered = reply
    let named = mentions.picks
    let mail = live?.lazy.compactMap(\.decision).first {
      $0.prompt.kind == "draft" && !$0.prompt.key.isEmpty && $0.edited
    }.map { Engine.MailEdit(row: $0.row, key: $0.prompt.key, fields: $0.fields) }
    let original = editing
    let skill = writing.skill
    let removed = writing.removed
    var rewound = false
    let keys = named.map(\.mention.key) + [skill ?? "", String(removed)]
    let attempt = keys + [original?.id ?? ""]
    var files = pending
    let ids = files.map(\.id)
    let tried = unsent.last {
      $0.text == message && $0.target == answered?.id && $0.names == attempt && $0.files == ids
    }
    let nonce = tried?.nonce ?? UUID().uuidString
    if tried == nil { unsent.append((message, answered?.id, attempt, ids, nonce)) }
    sending = true
    pending = []
    skips = []
    sent += 1
    editing = nil
    draft = ""
    mentions.clear()
    reply = nil
    refusal = nil
    do {
      let chat = chat
      guard let engine = session.engine else { throw CancellationError() }
      let plan = try await engine.plan(message, naming: named, attached: !files.isEmpty, skill: skill)
      let newFiles = files.filter { !$0.fromEdit }
      if !newFiles.isEmpty {
        let metadata: [[String: Any]] = newFiles.map { file in
          ["artifactId": file.artifact?.id ?? file.id.uuidString, "name": file.name, "mimeType": file.type, "size": file.bytes.count]
        }
        let rows = try await engine.outgoing(
          nonce, chat.isGroup, plan.text, answered?.quote.map { "“\($0)”" } ?? answered?.text ?? "", metadata)
        for row in rows {
          for artifact in (row.images ?? []) + (row.files ?? []) {
            if let file = files.first(where: { $0.id.uuidString == artifact.id }) {
              try await session.media?.store(file.bytes, as: artifact)
            }
          }
        }
        guard !gone else { throw CancellationError() }
        outgoing = rows.map(Line.init)
      }
      for run in plan.runs { try await session.ask(for: chat, { _ in run }, then: { _, _ in }) }
      for i in files.indices where files[i].artifact == nil {
        let file = files[i]
        let artifact = try await session.ask(
          for: chat, bytes: file.bytes,
          {
            try await $0.upload(chat, file.name, file.type)
          }, then: { try await $0.uploaded($1, file.name, file.type) })
        files[i].artifact = artifact
        let shown = outgoing.flatMap { $0.row.images ?? [] }.first { $0.id == file.id.uuidString }
        try? await session.media?.store(file.bytes, as: artifact, shown: shown)
      }
      guard !gone else { throw CancellationError() }
      if plan.sends, let original {
        let prior = live?.prefix { $0.id != original.id }.last?.id
        do {
          try await session.ask(for: chat, { try await $0.rewind(chat, original.id) }, then: { _, _ in })
        } catch {
          if case Failure.rejected = error { throw error }
          guard await load(), !gone, let live,
            older == nil || live.contains(where: { $0.id == prior }),
            !live.contains(where: { $0.id == original.id })
          else { throw error }
        }
        rewound = true
        // A retry now sends the same payload without another rewind.
        unsent.append((message, answered?.id, keys + [""], ids, nonce))
        for index in files.indices { files[index].fromEdit = false }
      }
      let uploaded = files.compactMap { $0.artifact?.id }
      awaitingEcho = Set(uploaded)
      if plan.sends {
        try await session.ask(
          for: chat,
          { try await $0.send(chat, plan, nonce: nonce, to: answered, files: uploaded, removed: removed, mail: mail) },
          then: { _, _ in })
      }
      unsent = []
    } catch {
      outgoing = []
      awaitingEcho = []
      guard !gone else { sending = false; return }
      pending = files + pending
      editing = rewound ? nil : original
      if removed { writing.remove() }
      writing.skill = skill
      // Words written meanwhile go under the ones that come back, and what is in the field is what
      // leaves next: a quote only one of the two was written for goes.
      if words.isEmpty {
        draft = typed
        mentions.clear()
        reply = answered
      } else {
        edit(NSRange(location: 0, length: 0), typed + "\n")
        if reply?.id != answered?.id { reply = nil }
      }
      mentions.restore(named)
      refusal = settingsFailure(error, t("Failed to send message"))
      sending = false
      if rewound { await load() }
      return
    }
    sending = false
    await load()
  }

  /// Shows a reaction at once, and takes it back if the server refuses it. The same one is sent
  /// once however often it is tapped while it leaves.
  func react(_ emoji: String, to target: Target) async {
    let key = [target.id, emoji]
    guard !gone, !leaving.contains(where: { $0.key == key }) else { return }
    refusal = nil
    let before = leaving.last?.task
    let task = Task { await deliver(emoji, to: target.id, after: before) }
    leaving.append((key, task))
    await task.value
    leaving.removeAll { $0.key == key }
  }

  private func deliver(_ emoji: String, to entry: String, after before: Task<Void, Never>?) async {
    guard let session else { return }
    let chat = chat
    let nonce = UUID().uuidString
    do {
      try await session.ask(
        for: chat,
        { engine in
          apply(try await engine.react(id, emoji, to: entry, nonce: nonce))
          await before?.value
          return try await engine.reaction(chat, emoji, to: entry, nonce: nonce)
        },
        then: { _, _ in })
      reacted += 1
    } catch {
      guard !gone else { return }
      if let undone = try? await session.engine?.react(id, nil, to: entry, nonce: nonce) {
        apply(undone)
      }
      if case Failure.rejected(let reason) = error {
        refusal = reason
      } else {
        refusal = t("Could not update reaction")
      }
    }
  }

  /// Marks what is on screen as read, trying again while the person is still here.
  private func see(_ sleep: @escaping (Duration) async throws -> Void) {
    unseen = true
    guard !marking else { return }
    marking = true
    Task {
      defer { marking = false }
      guard let session else { return }
      var delay = Duration.milliseconds(250)
      while unseen, watch != nil, !gone {
        unseen = false
        do {
          let chat = chat
          try await session.ask(for: chat, { try await $0.markRead(chat) }, then: { _, _ in })
          await session.refresh(again: true)
        } catch {
          unseen = true
          guard (try? await sleep(delay)) != nil else { return }
          delay = min(delay * 2, .seconds(5))
        }
      }
    }
  }

  func apply(_ change: Change) {
    if let next = change.clearID, next != clearID {
      clearID = next
      if live != nil { resetHistory() }
    }
    if let count = change.rowCount, count != rowCount { rowCount = count }
    if let next = change.context, context != next { context = next }
    set(\.older, change.older)
    set(\.stoppable, change.stoppable == true)
    var held = Dictionary(uniqueKeysWithValues: (live ?? []).map { ($0.id, $0) })
    for row in change.rows {
      let line = held[row.id] ?? Line(row)
      line.row = row
      if line.decision?.prompt != row.prompt {
        let next = row.prompt.map { Decision($0, row: row.id, in: self) }
        if let prior = line.decision { next?.inherit(prior) }
        line.decision = next
      }
      held[row.id] = line
    }
    if let order = change.order { live = order.compactMap { held[$0] } }
    if let editing, let updated = held[editing.id]?.row.edit, updated != editing {
      self.editing = updated
    }
    if !outgoing.isEmpty {
      if change.rows.contains(where: { row in
        row.kind == .user
          && ((row.images ?? []) + (row.files ?? [])).contains { awaitingEcho.contains($0.id) }
      }) {
        outgoing = []
      }
    }
    if !responding.isEmpty {
      responding.formIntersection(
        (live ?? []).compactMap { $0.row.prompt?.requestID }
          + feedCards.values.map { $0.prompt.requestID })
    }
    if found != nil, let rows = change.found { find(rows) }
    set(\.taskCount, change.taskCount)
    set(\.ring, change.ring)
    set(\.working, change.working)
    set(\.typing, change.typing)
    set(\.activity, change.activity)
    set(\.status, change.status)
    set(\.answering, change.answering)
    set(\.asker, change.asker)
    set(\.workers, change.workers)
    set(\.failure, change.failure)
  }

  /// Shows these rows as the found page. A reaction can part a pile of images, and back.
  private func find(_ rows: [Row]) {
    let held = Dictionary(uniqueKeysWithValues: (found ?? []).map { ($0.id, $0) })
    // A card that waits is the live page's own line, the only one its answer settles.
    let shared = Dictionary(uniqueKeysWithValues: (live ?? []).map { ($0.id, $0) })
    let lines = rows.map { row in
      (row.prompt == nil ? nil : shared[row.id]) ?? held[row.id] ?? Line(row)
    }
    for (line, row) in zip(lines, rows) where shared[row.id] !== line {
      if line.row != row { line.row = row }
      if line.decision?.prompt != row.prompt {
        line.decision = row.prompt.map { Decision($0, row: row.id, in: self) }
      }
    }
    if found?.elementsEqual(lines, by: ===) != true { found = lines }
  }

  /// Leaves a value that did not change alone, so what reads it is not drawn again.
  private func set<T: Equatable>(
    _ path: ReferenceWritableKeyPath<Conversation, T>, _ value: T
  ) {
    if self[keyPath: path] != value { self[keyPath: path] = value }
  }
}
