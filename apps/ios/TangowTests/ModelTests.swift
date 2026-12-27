import XCTest

@testable import Tangow

@MainActor final class ModelTests: XCTestCase {
  func testDisconnectedDefault() async throws {
    let model = try await Engine().models([
      "me": #"{"json":{"defaultProvider":"gone","defaultModel":"old"}}"#,
      "models/list": #"{"json":[]}"#, "models/credentials": #"{"json":[]}"#,
      "models/routing": #"{"json":{"auto":false,"categories":[]}}"#,
      "spaces/list": #"{"json":{"current":{"id":"a"},"spaces":[{"id":"a","canRename":false}]}}"#,
      "decision/providerConfig": #"{"json":null}"#,
    ])
    XCTAssertEqual(model.label, "old")
    XCTAssertEqual(model.options.map(\.value), ["auto"])
    XCTAssertNil(model.decision)
  }

  func testLargeCatalogAndOwnerDecision() async throws {
    let entries = (0..<500).map {
      ["provider": "example", "providerName": "Example", "id": "id-\($0)", "label": "Option \($0)"]
    }
    let other = ["provider": "openai-codex", "providerName": "OpenAI Codex", "id": "sample", "label": "Sample"]
    let raw = try JSONEncoder().encode(["json": [other] + entries])
    let model = try await Engine().models([
      "me": #"{"json":{"defaultProvider":"example","defaultModel":"id-499"}}"#,
      "models/list": String(decoding: raw, as: UTF8.self),
      "models/credentials":
        #"{"json":[{"provider":"example","modelId":"id-499","label":"Example"}]}"#,
      "models/routing": #"{"json":{"auto":false,"categories":[]}}"#,
      "spaces/list": #"{"json":{"current":{"id":"a"},"spaces":[{"id":"a","canRename":true}]}}"#,
      "decision/providerConfig": #"{"json":{"provider":"example","settings":{"modelId":"id-2"}}}"#,
    ])
    XCTAssertEqual(model.initialProvider, "example")
    XCTAssertEqual(model.decision, "id-2")
    XCTAssertEqual(model.providers.first { $0.id == "openai-codex" }?.startName, "ChatGPT")
    XCTAssertEqual(model.options.count, 501)
    XCTAssertEqual(model.options.first(where: { $0.value == model.value })?.label, "Option 499")
  }

  func testUsageFocus() async throws {
    let report = try await Engine().usage(
      #"{"json":[{"bot":null,"model":"One","provider":"demo","hasRun":true,"runs":2,"inputTokens":1200,"outputTokens":100,"compactions":0,"category":"fast"},{"bot":null,"model":"Two","provider":"demo","hasRun":true,"runs":1,"inputTokens":500,"outputTokens":50,"compactions":0,"category":"complex"}]}"#,
      "models", "demo/One")
    XCTAssertEqual(report.map(\.id), ["bots", "categories"])
    XCTAssertEqual(report.last?.rows.first?.key, "fast")
    XCTAssertEqual(report.first?.totals.inputTokens, 1200)
  }

  func testMemoryModelPreference() async throws {
    let engine = Engine()
    for field in ["memoryModel", "nightModel"] {
      for key in ["demo::small", ""] {
        let request = try await engine.connectorRequest(
          "preferences/update", [field: key], [], "")
        let body =
          try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: [String: Any]]
        let saved = body?["json"]?[field]
        if key.isEmpty {
          XCTAssertTrue(saved is NSNull)
        } else {
          XCTAssertEqual(saved as? [String: String], ["provider": "demo", "modelId": "small"])
        }
      }
    }
  }

  func testProviderSecrets() async throws {
    let engine = Engine()
    let secret = UUID().uuidString
    let connect = try await engine.connectorRequest("voice/connect", ["provider": "a"], [], secret)
    XCTAssertTrue(connect.body.contains(secret))
    let custom = [
      "provider": "openai-compatible", "baseUrl": "https://example.test", "modelId": "demo",
      "maxTokens": "4096", "contextWindow": "8192", "images": "true", "limit": "",
      "reasoning": "false", "thinking": "high",
    ]
    var invalid = custom
    invalid["limit"] = "1.5"
    let validation = try await engine.modelError(invalid)
    XCTAssertNotNil(validation)
    let request = try await engine.connectorRequest("models/connect", custom, [], "")
    let body = try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: Any]
    let input = try XCTUnwrap(body?["json"] as? [String: Any])
    XCTAssertNil(input["apiKey"])
    XCTAssertTrue(input["thinkingLevel"] is NSNull)
    XCTAssertTrue(input["maxImagesPerPrompt"] is NSNull)
    XCTAssertEqual(input["maxTokens"] as? Int, 4096)
    let code = UUID().uuidString
    let submit = try await engine.connectorRequest(
      "models/submitOAuthCode", ["loginId": "first"], [], code)
    XCTAssertTrue(submit.body.contains(code))
  }

  func testLateSave() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("localhost"), token: UUID().uuidString))
    defer { try? vault.clear() }
    let server = Server()
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = {
      Sample.list(groups: []).replacingOccurrences(
        of: #""spaces":["#,
        with: #""spaces":[{"id":"other","name":"Other","bots":[],"groups":[],"botSections":[]},"#)
    }
    let session = Session(store: vault, transport: server.reply)
    await session.refresh()
    session.select("s")
    for logout in [false, true] {
      let store = ModelStore(session)
      let entered = expectation(description: "Saving")
      var resume: CheckedContinuation<String, Never>?
      server.answers["models/setDefault"] = {
        await withCheckedContinuation {
          resume = $0
          entered.fulfill()
        }
      }
      let save = Task { await store.refresh("default", ["value": "demo::small"]) }
      await fulfillment(of: [entered], timeout: 3)
      if logout {
        await session.logout(revoke: false)
      } else {
        session.select("other")
        XCTAssertEqual(session.selected, "other")
      }
      resume?.resume(returning: #"{"json":{"ok":true}}"#)
      await save.value
      XCTAssertFalse(server.asked.contains("models/list"))
      XCTAssertNil(store.error)
    }
  }
}
