import SwiftUI

@MainActor @Observable final class Session {
  let search = Search()
  private let store: Vault
  private let clear: () throws -> Void
  private let transport: (URLRequest) async throws -> Data
  private let stream: (URLRequest) -> AsyncThrowingStream<Data, Error>
  private var credential: Credential?
  private(set) var engine: Engine?
  private var pending: Task<Inbox, Error>?
  private var conversations: [String: Conversation] = [:]
  private(set) var busy = false
  private(set) var unreadable = false
  private(set) var needsRemoval = false
  private(set) var error: String?
  private(set) var sections: [ChatSection]?
  private(set) var primary: Chat?
  var signedIn: Bool { credential != nil }

  init(
    store: Vault = Vault(service: Bundle.main.bundleIdentifier!), clear: (() throws -> Void)? = nil,
    transport: @escaping (URLRequest) async throws -> Data = HTTP.send,
    stream: @escaping (URLRequest) -> AsyncThrowingStream<Data, Error> = HTTP.stream
  ) {
    self.store = store
    self.clear = clear ?? store.clear
    self.transport = transport
    self.stream = stream
    restore()
  }

  func restore() {
    do {
      credential = try store.load()
      unreadable = false
      if signedIn { engine = Engine() }
    } catch { unreadable = true }
  }

  func login(server: String, email: String, password: String) async {
    guard !busy, !signedIn, !needsRemoval else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      let base = try origin(server)
      let body = try JSONEncoder().encode([
        "email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password,
      ])
      let data = try await transport(post(base, "api/auth/sign-in/email", body: body))
      guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
        let token = json["token"] as? String, !token.isEmpty
      else { throw Failure.server }
      let value = Credential(origin: base, token: token)
      try store.save(value)
      credential = value
      engine = Engine()
    } catch Failure.rejected(let message) { self.error = message } catch Failure.invalid {
      self.error = "Invalid server URL"
    } catch Failure.unauthorized {
      self.error = "Invalid email or password"
    } catch { self.error = "Could not continue" }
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

  /// The conversation with a bot, kept while signed in so coming back shows it at once.
  func conversation(with chat: Chat) -> Conversation {
    if let held = conversations[chat.id] { return held }
    let made = Conversation(chat, session: self)
    conversations[chat.id] = made
    return made
  }

  /// Makes one call as the signed-in person, and drops an answer that lands after they left.
  func ask<T>(
    _ wording: (Engine) async throws -> Read, then use: (Engine, String) async throws -> T
  ) async throws -> T {
    guard let credential, let engine else { throw CancellationError() }
    let request = try await wording(engine)
    return try await expiring(engine) {
      let data = try await transport(
        post(credential.origin, request.path, body: Data(request.body.utf8), token: credential.token))
      let answer = try await use(engine, String(decoding: data, as: UTF8.self))
      guard self.engine === engine else { throw CancellationError() }
      return answer
    }
  }

  /// Hands over the live stream of a conversation until it ends.
  func listen(
    to bot: String, _ hear: (Engine, AsyncThrowingStream<Data, Error>) async throws -> Void
  ) async throws {
    guard let credential, let engine else { throw CancellationError() }
    let request = try await engine.subscribe(bot)
    try await expiring(engine) {
      try await hear(
        engine,
        stream(
          post(
            credential.origin, request.path, body: Data(request.body.utf8), token: credential.token)))
    }
  }

  /// Signs the person out once the server refuses them, unless someone else signed in since.
  private func expiring<T>(_ engine: Engine, _ work: () async throws -> T) async throws -> T {
    do { return try await work() } catch Failure.unauthorized {
      if self.engine === engine { await logout(revoke: false) }
      throw Failure.unauthorized
    }
  }

  /// Reads the list; `again` reads it once more when an older read is already under way.
  func refresh(again: Bool = false) async {
    guard let credential, let engine else { return }
    if let pending {
      _ = await pending.result
      if again { await refresh() }
      return
    }
    let task = Task { [transport] in
      func read(_ name: String) async throws -> String {
        let request = try await engine.request(name)
        let data = try await transport(
          post(
            credential.origin, request.path, body: Data(request.body.utf8), token: credential.token)
        )
        return String(decoding: data, as: UTF8.self)
      }
      let me = try await read("me")
      try Task.checkCancellation()
      return try await engine.inbox(read("spaces/list"), me: me)
    }
    pending = task
    let result = await task.result
    guard self.engine === engine else { return }
    pending = nil
    switch result {
    case .success(let inbox):
      sections = inbox.sections
      primary = inbox.primary
      for chat in inbox.sections.flatMap(\.rows) + [inbox.primary].compactMap({ $0 }) {
        conversations[chat.id]?.meet(chat)
      }
      error = nil
    case .failure(Failure.unauthorized): await logout(revoke: false)
    case .failure: error = "Could not load bots"
    }
  }

  func logout(revoke: Bool = true) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    pending?.cancel()
    pending = nil
    engine = nil
    conversations = [:]
    search.edit("", in: self)
    sections = nil
    primary = nil
    unreadable = false
    error = nil
    do {
      try clear()
      needsRemoval = false
    } catch {
      needsRemoval = true
      return
    }
    let previous = credential
    credential = nil
    if revoke, let previous {
      Task { [transport] in
        _ = try? await transport(
          post(previous.origin, "api/auth/sign-out", body: Data("{}".utf8), token: previous.token))
      }
    }
  }
}
