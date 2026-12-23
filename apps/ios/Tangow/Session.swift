import SwiftUI

@MainActor @Observable final class Session {
  private let store: Vault
  private let clear: () throws -> Void
  private let transport: (URLRequest) async throws -> Data
  private var credential: Credential?
  private var engine: Engine?
  private var pending: Task<[ChatSection], Error>?
  private(set) var busy = false
  private(set) var unreadable = false
  private(set) var needsRemoval = false
  private(set) var error: String?
  private(set) var sections: [ChatSection]?
  var signedIn: Bool { credential != nil }

  init(
    store: Vault = Vault(service: Bundle.main.bundleIdentifier!), clear: (() throws -> Void)? = nil,
    transport: @escaping (URLRequest) async throws -> Data = HTTP.send
  ) {
    self.store = store
    self.clear = clear ?? store.clear
    self.transport = transport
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

  func refresh() async {
    guard let credential, let engine else { return }
    if let pending {
      _ = await pending.result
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
    case .success(let rows):
      sections = rows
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
    sections = nil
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
