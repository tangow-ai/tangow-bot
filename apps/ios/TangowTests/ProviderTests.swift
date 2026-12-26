import XCTest

@testable import Tangow

@MainActor final class ProviderTests: XCTestCase {
  func fixture(_ test: (Session, Server) async throws -> Void) async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("localhost"), token: UUID().uuidString))
    defer { try? vault.clear() }
    let server = Server()
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { Sample.list(groups: []) }
    let session = Session(store: vault, transport: server.reply)
    await session.refresh()
    try await test(session, server)
  }
  func testSignIn() async throws {
    try await fixture { session, server in
      let start =
        #"{"json":{"loginId":"first","verificationUri":"https://example.test","status":"pending"}}"#
      let success = #"{"json":{"status":"connected"}}"#
      for submit in [false, true] {
        var calls = 0
        server.answers["models/harnessAuth"] = {
          calls += 1
          if calls == 1 { return start }
          if calls == 2 && !submit { throw Failure.server }
          return success
        }
        let attempt = ProviderAttempt(
          Services(session), harness: true,
          delay: { if submit { try await Task.sleep(for: .seconds(30)) } })
        var completed = false
        attempt.begin([:], open: { _ in }, done: { completed = true })
        await attempt.job?.value
        if submit {
          attempt.submit(UUID().uuidString)
          await attempt.job?.value
        } else {
          await attempt.poll?.value
        }
        XCTAssertTrue(completed)
        XCTAssertNil(attempt.login)
      }
    }
  }
  func testExpiryAndCancel() async throws {
    try await fixture { session, server in
      server.answers["models/beginOAuth"] = {
        #"{"json":{"loginId":"one","verificationUri":"https://example.test","userCode":"example"}}"#
      }
      let attempt = ProviderAttempt(Services(session), harness: false, delay: {})
      server.answers["models/completeOAuth"] = { #"{"json":{"status":"error","error":"Expired"}}"# }
      attempt.begin([:], open: { _ in }, done: { XCTFail() })
      await attempt.job?.value
      XCTAssertNil(attempt.login)
      XCTAssertEqual(attempt.error, "Expired")
      let entered = self.expectation(description: "Pending")
      var resume: CheckedContinuation<String, Never>?
      server.answers["models/completeOAuth"] = {
        await withCheckedContinuation {
          resume = $0
          entered.fulfill()
        }
      }
      attempt.begin([:], open: { _ in }, done: { XCTFail() })
      let pending = attempt.job
      await self.fulfillment(of: [entered], timeout: 3)
      attempt.cancel()
      resume?.resume(returning: #"{"json":{"status":"ready"}}"#)
      await pending?.value
      XCTAssertFalse(server.asked.contains("models/finishOAuth"))
    }
  }
  func testVoiceFailure() async throws {
    try await fixture { session, server in
      server.answers["voice/catalog"] = {
        #"{"json":[{"id":"a","name":"A","transcribe":false},{"id":"b","name":"B","transcribe":true}]}"#
      }
      server.answers["voice/credentials"] = {
        #"{"json":[{"provider":"a","voiceId":"one"},{"provider":"b","voiceId":"two"}]}"#
      }
      server.answers["voice/status"] = { #"{"json":{"ready":true,"provider":"a"}}"# }
      server.answers["voice/voices"] = { throw Failure.rejected("Unavailable") }
      let voices = Voices()
      await voices.perform { try await voices.load(Services(session)) }
      XCTAssertEqual(voices.error, "Unavailable")
      XCTAssertEqual(voices.catalog.map(\.id), ["a", "b"])
      XCTAssertEqual(voices.accounts.count, 2)
      server.answers["voice/voices"] = { #"{"json":[{"id":"two","label":"River"}]}"# }
      try await voices.load(Services(session), select: "b")
      XCTAssertEqual(voices.options.first?.label, "River")
    }
  }

  func testSampleTransport() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("https://example.test"), token: UUID().uuidString))
    defer { try? vault.clear() }
    let server = Server()
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { Sample.list(groups: []) }
    let session = Session(
      store: vault,
      transport: { request in
        if request.url?.path == "/api/voice/speak" {
          XCTAssertEqual(request.url?.host, "example.test")
          XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "s")
          return Data([1, 2])
        }
        return try await server.reply(request)
      })
    await session.refresh()
    session.select("s")
    let result = try await session.sample("Example")
    XCTAssertEqual(result, Data([1, 2]))
  }

  func testBackDuringSave() async throws {
    try await fixture { session, server in
      let form = ProviderAttempt(Services(session), harness: false)
      form.secret = UUID().uuidString
      form.changeAddress()
      XCTAssertTrue(form.secret.isEmpty)
      let entered = self.expectation(description: "Saving")
      var resume: CheckedContinuation<String, Never>?
      server.answers["models/connect"] = {
        await withCheckedContinuation {
          resume = $0
          entered.fulfill()
        }
      }
      form.secret = UUID().uuidString
      var saved = false
      form.save(["provider": "demo", "modelId": "fast"], custom: false) { _ in saved = true }
      XCTAssertTrue(form.secret.isEmpty)
      await self.fulfillment(of: [entered], timeout: 3)
      form.cancel()
      resume?.resume(returning: #"{"json":{"isDefault":true}}"#)
      await form.saving?.value
      XCTAssertTrue(saved)
    }
  }
}
