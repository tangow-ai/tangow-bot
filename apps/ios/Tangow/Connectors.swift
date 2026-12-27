import SwiftUI

struct Connector: Decodable, Hashable {
  let connectorId, provider, name: String
  let botId: String?
  var values: [String: String] { ["connectorId": connectorId, "provider": provider, "name": name] }
}

struct ServiceSetup: Decodable {
  let canConfigure, configured: Bool
  var needsSetup: Bool? = nil
  let web: String
  var webURL: URL? {
    guard let url = URL(string: web), url.host != nil, (try? origin(web)) != nil else { return nil }
    return url
  }
}

func serviceURL(_ text: String) throws -> URL {
  guard let url = URL(string: text), url.scheme?.lowercased() == "https",
    url.host?.isEmpty == false,
    url.user == nil, url.password == nil
  else { throw Failure.invalid }
  return url
}

@MainActor struct Services {
  let session: Session
  let chat: Chat?
  private let revision: Int
  private let engine: Engine?
  let accountOnly: Bool
  init(_ session: Session, chat: Chat? = nil, accountOnly: Bool = false) {
    self.accountOnly = accountOnly
    self.session = session
    self.chat = chat
    revision = session.revision
    engine = session.engine
  }
  func check() throws {
    try Task.checkCancellation()
    guard session.engine === engine, engine != nil, accountOnly || revision == session.revision else {
      throw CancellationError()
    }
  }
  func raw(
    _ path: String, _ values: [String: String] = [:], ids: [String] = [], secret: String = ""
  ) async throws -> String {
    try check()
    let result = try await session.ask(
      for: chat, in: accountOnly ? session.selected : nil, accountOnly: accountOnly, { try await $0.connectorRequest(path, values, ids, secret) },
      then: { _, raw in raw })
    try check()
    return result
  }
  func read<T: Decodable & Sendable>(
    _ path: String, _ values: [String: String] = [:], ids: [String] = []
  ) async throws -> T {
    let result = try await raw(path, values, ids: ids)
    guard let engine else { throw CancellationError() }
    let value: T = try await engine.connectorReply(path, result)
    try check()
    return value
  }
}

func serviceError(_ error: Error) -> String {
  if case Failure.rejected(let reason) = error { return reason }
  return t("Could not connect")
}

@MainActor @Observable final class Authorization {
  private struct Start: Decodable {
    let connectionId: String
    let authorizationUrl: String?
  }
  private var job: Task<Void, Never>?
  private var current: Connector?
  private var account: String?
  var busy: Bool { job != nil }
  func connecting(_ app: Connector) -> Bool { busy && current == app }
  var error: String?
  var connected = false
  func cancel() {
    job?.cancel()
    job = nil
  }
  func begin(
    _ api: Services, _ app: Connector, pending: String? = nil, done: @escaping () async -> Void
  ) {
    guard !connecting(app) || pending != account else { return }
    cancel()
    current = app
    account = pending
    error = nil
    job = Task {
      defer { if !Task.isCancelled { job = nil } }
      do {
        let id: String
        if let pending {
          id = pending
        } else {
          let start: Start = try await api.read("connections/begin", app.values)
          id = start.connectionId
          if let address = start.authorizationUrl {
            guard await UIApplication.shared.open(try serviceURL(address)) else {
              throw Failure.invalid
            }
          }
        }
        let card = api.chat != nil
        var remaining = card ? 60 : 45
        while remaining > 0 {
          try api.check()
          if UIApplication.shared.applicationState == .active {
            remaining -= 1
            let status: String?
            do {
              status = try await api.read("connections/complete", ["id": id])
            } catch Failure.rejected(let message) { throw Failure.rejected(message) } catch {
              status = nil
            }
            try api.check()
            if status == "connected" {
              let bot = app.botId ?? api.chat?.id ?? api.session.lastBotID
              if let bot {
                var values = app.values
                values["botId"] = bot
                do { _ = try await api.raw("onboarding/appConnected", values) } catch {
                  if card { throw error }
                }
              }
              try api.check()
              connected = card
              await done()
              return
            }
            if status == "error" || status == "revoked" { throw Failure.server }
          }
          try await Task.sleep(for: .seconds(2))
        }
        error =
          card
          ? t("Authorization timed out. Please try again.")
          : t("Finish connecting in the browser, then refresh this page.")
        await done()
      } catch is CancellationError {} catch {
        if !Task.isCancelled { self.error = serviceError(error) }
      }
    }
  }
}

struct AuthorizationState: View {
  let attempt: Authorization
  var onCancel: () -> Void = {}
  var body: some View {
    VStack(alignment: .leading) {
      if attempt.busy {
        HStack {
          ProgressView(t("Waiting…"))
          Spacer()
          Button(t("Cancel")) {
            attempt.cancel()
            onCancel()
          }.buttonStyle(.bordered)
        }
      }
      if let error = attempt.error { Text(error).foregroundStyle(Tokens.destructive) }
    }
    .onChange(of: attempt.error) {
      if let error = attempt.error { AccessibilityNotification.Announcement(error).post() }
    }
  }
}

struct AppAuthorization: View {
  let card: Decision
  let app: Connector
  private var attempt: Authorization { card.authorization }
  var body: some View {
    VStack(alignment: .leading) {
      Text(app.name).font(.headline)
      Text(card.prompt.detail).foregroundStyle(.secondary)
      if attempt.connected {
        Text(t("Connected"))
      } else if card.prompt.key.isEmpty {
        Text(card.prompt.status)
      } else if !attempt.busy {
        Button(card.prompt.status) {
          guard let talk = card.conversation, let session = talk.session else { return }
          attempt.begin(Services(session, chat: talk.chat), app) {
            await session.refresh(again: true)
          }
        }.buttonStyle(.bordered).accessibilityLabel(t("Authorize {name}", ["name": app.name]))
      }
      AuthorizationState(attempt: attempt)
    }
  }
}
