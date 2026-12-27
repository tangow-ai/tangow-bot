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

extension ProviderTests {
  func testChangingModelReplacesSlowRead() async throws {
    try await fixture { session, server in
      let entered = self.expectation(description: "Old catalog")
      var resume: CheckedContinuation<Void, Never>?
      server.answers["models/list"] = {
        await withCheckedContinuation {
          resume = $0
          entered.fulfill()
        }
        throw URLError(.cancelled)
      }
      let store = ModelStore(session)
      store.botModel = "demo::old"
      let first = Task { await store.refresh() }
      await self.fulfillment(of: [entered], timeout: 3)
      server.answers["models/list"] = { #"{"json":[]}"# }
      server.answers["models/credentials"] = { #"{"json":[]}"# }
      server.answers["models/routing"] = { #"{"json":{"auto":false,"categories":[]}}"# }
      server.answers["models/harnessAuth"] = { #"{"json":{"status":"connected"}}"# }
      server.answers["decision/providerConfig"] = { #"{"json":null}"# }
      store.botModel = "demo::qwen:7b"
      await store.refresh()
      resume?.resume()
      await first.value
      XCTAssertNil(store.error)
      XCTAssertTrue(store.data?.botOptions.contains { $0.value == "demo::qwen:7b" } == true)
    }
  }

  func testVoiceFailureAfterBackAndNameInsertion() async throws {
    try await fixture { session, server in
      server.answers["bots/get"] = { #"{"json":{"name":"Writer","isOwner":true}}"# }
      server.answers["bots/update"] = { throw Failure.rejected("Unavailable") }
      let page = BotModel(session, id: "b")
      await page.read()
      let full = String(repeating: "a", count: 79) + "Z"
      page.edit("name", full)
      page.edit("name", "ab" + full.dropFirst())
      XCTAssertEqual(page.value("name"), full)
      let save = Task { await page.choose("voiceId", "river") }
      let reopened = BotModel(session, id: "b")
      await save.value
      XCTAssertEqual(reopened.drafts.failures["voiceId"], "Unavailable")
    }
  }

  func testLostShareResponse() async throws {
    try await fixture { session, server in
      var shared = false
      server.answers["bots/get"] = { #"{"json":{"name":"Writer","isOwner":true}}"# }
      server.answers["bots/sharing"] = {
        shared
          ? #"{"json":{"visibility":"space","userIds":[],"connectors":[]}}"#
          : #"{"json":{"visibility":"private","userIds":[],"connectors":[]}}"#
      }
      server.answers["bots/share"] = {
        shared = true
        throw URLError(.timedOut)
      }
      let page = BotModel(session, id: "b")
      await page.read()
      let shown: BotSharing = try await page.rpc("bots/sharing")
      let latest = try await page.changeSharing(shown, ["enabled": "true"])
      XCTAssertEqual(latest.visibility, "space")
    }
  }
}

extension ProviderTests {
  func testSaveAfterSkillRename() async throws {
    try await fixture { session, server in
      server.answers["bots/get"] = { #"{"json":{"name":"Writer","isOwner":true}}"# }
      server.answers["agentSkills/get"] = {
        #"{"json":{"id":"first","name":"First","content":"alpha","readOnly":false}}"#
      }
      server.answers["agentSkills/update"] = {
        #"{"json":{"id":"second","name":"Second","content":"beta","readOnly":false}}"#
      }
      let page = BotModel(session, id: "b")
      await page.read()
      let first: BotSkillEditor.Document = try await page.rpc(
        "agentSkills/get", ["skillId": "first"])
      let second = try await first.save("beta", page: page)
      _ = try await second.save("gamma", page: page)
      XCTAssertEqual(
        server.bodies["agentSkills/update"]?.compactMap { $0["skillId"] as? String },
        ["first", "second"])
    }
  }
}

extension ProviderTests {
  func testKeepRejectedKey() async throws {
    try await fixture { session, server in
      let attempt = ProviderAttempt(Services(session), harness: false)
      let value = UUID().uuidString
      attempt.secret = value
      server.answers["models/connect"] = { throw Failure.rejected("Invalid") }
      attempt.save(["provider": "demo", "modelId": "small"], custom: false) { _ in XCTFail() }
      await attempt.saving?.value
      XCTAssertTrue(attempt.secret == value)
    }
  }
}
