import Foundation
import Observation

struct Login: Decodable {
  let loginId, verificationUri, userCode, status, error: String?
}

func settingsFailure(_ error: Error, _ fallback: String, secret: String = "") -> String {
  if let refusal = error as? AccessRefusal { return refusal.message }
  let value = secret.trimmingCharacters(in: .whitespacesAndNewlines)
  guard case Failure.rejected(let reason) = error, !reason.isEmpty,
    value.isEmpty || !reason.contains(value)
  else { return fallback }
  return reason
}

@MainActor @Observable final class ProviderAttempt {
  let api: Services
  let harness: Bool
  let delay: () async throws -> Void
  var secret = ""
  var saving: Task<Void, Never>?
  var usesModel = false
  func changeAddress() { secret = "" }
  private struct Connected: Decodable { let isDefault: Bool }
  func save(_ fields: [String: String], custom: Bool, arrival: FirstArrival? = nil, done: @escaping (Bool) async -> Void) {
    guard saving == nil else { return }
    let value = secret
    secret = ""
    error = nil
    saving = Task {
      defer { saving = nil }
      do {
        try api.check()
        if custom, let message = try await api.session.engine?.modelError(fields) {
          try api.check()
          error = message
          return
        }
        let raw = try await api.raw("models/connect", fields, secret: value)
        let result: Connected? = try await api.session.engine?.connectorReply("models/connect", raw)
        try api.check()
        await done(!custom && result?.isDefault == true)
      } catch is CancellationError {} catch {
        if case Failure.rejected = error {
          if secret.isEmpty { secret = value }
        } else if let arrival, (try? await arrival.connected()) != nil {
          return
        }
        self.error = settingsFailure(error, t("Could not connect"), secret: value)
      }
    }
  }
  var login: Login?
  var error: String?
  var job: Task<Void, Never>?
  var poll: Task<Void, Never>?
  private var completion: (() async -> Void)?
  init(_ api: Services, harness: Bool, delay: (() async throws -> Void)? = nil) {
    self.api = api
    self.harness = harness
    self.delay = delay ?? { try await Task.sleep(for: .seconds(harness ? 3 : 5)) }
  }
  func cancel() {
    job?.cancel()
    poll?.cancel()
    job = nil
    poll = nil
    completion = nil
    if let id = login?.loginId {
      Task { [api, harness] in
        _ = try? await api.raw(
          harness ? "models/harnessAuth" : "models/cancelOAuth",
          ["action": "cancel", "loginId": id])
      }
    }
    login = nil
  }
  private func fail(_ message: String) {
    guard !Task.isCancelled else { return }
    cancel()
    error = message
  }
  private func success() async {
    guard !Task.isCancelled, let done = completion else { return }
    completion = nil
    login = nil
    if harness { api.session.harnessStatus = nil }
    await done()
  }
  func begin(
    _ fields: [String: String], open: @escaping (URL) -> Void, done: @escaping () async -> Void
  ) {
    guard job == nil, login == nil else { return }
    error = nil
    usesModel = false
    completion = done
    job = Task {
      defer { if !Task.isCancelled { job = nil } }
      do {
        let start: Login = try await api.read(
          harness ? "models/harnessAuth" : "models/beginOAuth",
          harness ? ["action": "begin"] : fields)
        if start.status == "connected" {
          await success()
          return
        }
        login = start
        guard let id = start.loginId else { throw Failure.invalid }
        open(try serviceURL(start.verificationUri ?? ""))
        if harness {
          poll = Task { await check(id) }
        } else if start.userCode != nil {
          await check(id)
        }
      } catch { fail(settingsFailure(error, t("Could not start sign-in"))) }
    }
  }
  func submit(_ code: String) {
    guard job == nil, let id = login?.loginId else { return }
    error = nil
    job = Task {
      defer { if !Task.isCancelled { job = nil } }
      do {
        let raw = try await api.raw(
          harness ? "models/harnessAuth" : "models/submitOAuthCode",
          ["action": "submit", "loginId": id], secret: code)
        if harness {
          let reply: Login? = try await api.session.engine?.connectorReply(
            "models/harnessAuth", raw)
          try api.check()
          if reply?.status == "connected" {
            await success()
          } else if reply?.status != "pending" {
            fail(t("Could not finish sign-in"))
          }
        } else {
          await check(id)
        }
      } catch {
        if !Task.isCancelled && login != nil {
          self.error = settingsFailure(error, t("Could not finish sign-in"), secret: code)
        }
      }
    }
  }
  private func check(_ id: String) async {
    let fallback = t("Could not finish sign-in")
    do {
      var remaining = 180
      while harness || remaining > 0 {
        if harness || remaining < 180 { try await delay() }
        try api.check()
        guard login?.loginId == id else { return }
        remaining -= 1
        let result: Login
        do {
          result = try await api.read(
            harness ? "models/harnessAuth" : "models/completeOAuth",
            ["action": "status", "loginId": id])
        } catch {
          try api.check()
          if !harness, case Failure.rejected = error { throw error }
          continue
        }
        guard login?.loginId == id else { return }
        if result.status == "pending" { continue }
        if !harness && result.status == "ready" {
          let connected: Connected = try await api.read("models/finishOAuth", ["loginId": id])
          usesModel = connected.isDefault
        } else if result.status != "connected" {
          fail(result.error ?? fallback)
          return
        }
        await success()
        return
      }
      fail(fallback)
    } catch { fail(settingsFailure(error, fallback)) }
  }
}
