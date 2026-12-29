import XCTest

@testable import Tangow

@MainActor final class BotSettingsTests: XCTestCase {
  func testWorkspaceAccessibilityChunks() {
    let source = String(repeating: "A line with an emoji 👋🏽 and text.\n", count: 60000)
    let parts = fileChunks(source)
    XCTAssertEqual(parts.joined(), source)
    XCTAssertTrue(parts.allSatisfy { $0.utf16.count < 17000 })
  }

  func testPrimaryConsent() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var writes: [Bool?] = []
    var flag = #","isShared":true"#
    var primary = "other"
    let session = Session(store: store, transport: { request in
      switch request.url?.path {
      case "/rpc/bots/get":
        return Data(#"{"json":{"name":"Writer","isOwner":true\#(flag)}}"#.utf8)
      case "/rpc/me":
        return Data(#"{"json":{"primaryBotId":"\#(primary)"}}"#.utf8)
      case "/rpc/bots/setPrimary":
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
        writes.append(body?["json"]?["stopSharing"] as? Bool)
        if writes.count == 1 {
          throw Failure.rejected("Confirm that you want to stop sharing this bot before making it primary.")
        }
        if writes.count == 3 { primary = "b" }
        if writes.count == 4 { return Data(#"{"json":{"ok":true}}"#.utf8) }
        throw URLError(.timedOut)
      default: throw URLError(.notConnectedToInternet)
      }
    })
    let page = BotModel(session, id: "b")
    await page.read()
    page.personal = true
    await page.makePrimary()
    XCTAssertEqual(writes, [])
    XCTAssertTrue(page.confirmPrimary)
    page.confirmPrimary = false
    flag = #","isShared":false"#
    await page.read()
    await page.makePrimary()
    XCTAssertTrue(page.confirmPrimary)
    XCTAssertEqual(writes, [nil])
    page.confirmPrimary = false
    await page.makePrimary(stopSharing: true)
    XCTAssertNotNil(page.issue)
    let consent = try XCTUnwrap(page.retryConsent)
    await page.makePrimary(stopSharing: consent)
    XCTAssertNil(page.issue)
    XCTAssertTrue(page.isPrimary)
    XCTAssertFalse(page.canShare)
    XCTAssertEqual(writes, [nil, true, true])

    flag = ""
    let older = BotModel(session, id: "c")
    await older.read()
    older.personal = true
    await older.makePrimary()
    XCTAssertTrue(older.isPrimary)
    XCTAssertFalse(older.canShare)
    XCTAssertEqual(writes, [nil, true, true, nil])
  }

  func testSharingPayload() async throws {
    let engine = Engine()
    let sharing =
      #"{"visibility":"people","userIds":["a"],"connectors":[{"kind":"mcp","serverId":"notes"}]}"#
    let request = try await engine.botRequest(
      "bots/share", "bot", ["sharing": sharing, "person": "a", "enabled": "false"])
    let body =
      try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: [String: Any]]
    let input = try XCTUnwrap(body?["json"])
    XCTAssertEqual(input["visibility"] as? String, "private")
    XCTAssertEqual(input["userIds"] as? [String], [])
    XCTAssertEqual(Set(input.keys), ["visibility", "userIds", "botId"])
  }

  func testInstructionsChangedDuringEditing() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var text = "Original"
    let session = Session(
      store: store,
      transport: { request in
        XCTAssertEqual(request.url?.path, "/rpc/bots/get")
        return Data(
          """
          {"json":{"name":"Writer","isOwner":true,"instructions":"\(text)"}}
          """.utf8)
      })
    let page = BotModel(session, id: "b")
    await page.read()
    page.edit("instructions", "My draft")
    text = "New instructions"
    await page.read()
    await page.save("instructions")
    XCTAssertEqual(page.edits["instructions"], "My draft")
    XCTAssertEqual(page.stored("instructions"), text)
  }

  func testReadOnlyBotCannotChangeSettings() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    for flags in [#""isOwner":false"#, #""isOwner":true,"archivedAt":"2026-01-01""#] {
      let session = Session(
        store: store,
        transport: { request in
          XCTAssertEqual(request.url?.path, "/rpc/bots/get")
          return Data(
            """
            {"json":{"name":"Writer",\(flags)}}
            """.utf8)
        })
      let page = BotModel(session, id: "b")
      await page.read()
      XCTAssertNotNil(page.profile)
      await page.choose("notifyOnFinish", "true")
      page.edit("instructions", "Hidden")
      XCTAssertNil(page.edits["instructions"])
    }
  }

  func testStoppedSharingCannotBeRestoredByAnAppSwitch() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var shared = true
    let session = Session(
      store: store,
      transport: { request in
        if request.url?.path == "/rpc/bots/get" {
          return Data(#"{"json":{"name":"Writer","isOwner":true}}"#.utf8)
        }
        XCTAssertEqual(request.url?.path, "/rpc/bots/sharing")
        let visibility = shared ? "space" : "private"
        return Data(
          """
          {"json":{"visibility":"\(visibility)","userIds":[],"connectors":[]}}
          """.utf8)
      })
    let page = BotModel(session, id: "b")
    await page.read()
    let shown: BotSharing = try await page.rpc("bots/sharing")
    shared = false
    let next = try await page.changeSharing(
      shown,
      [
        "app": #"{"key":"mcp:notes","name":"Notes","need":{"kind":"mcp","serverId":"notes"}}"#,
        "enabled": "true",
      ])
    XCTAssertEqual(next.visibility, "private")
    let person = try await page.changeSharing(shown, ["person": "other", "enabled": "true"])
    XCTAssertEqual(person.visibility, "private")
  }

  func testModelResetsEffortAndFailedChoiceSurvivesBack() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var attempts = 0
    let session = Session(
      store: store,
      transport: { request in
        if request.url?.path == "/rpc/bots/update" {
          attempts += 1
          let body =
            try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
          let json = try XCTUnwrap(body?["json"])
          XCTAssertTrue(json["thinkingLevel"] is NSNull)
          XCTAssertEqual(json["modelId"] as? String, "small")
          XCTAssertEqual(json["modelProvider"] as? String, "example")
          if attempts == 1 { throw Failure.rejected("Unavailable") }
        }
        return Data(
          """
          {"json":{"name":"Writer","isOwner":true,"thinkingLevel": "high"}}
          """.utf8)
      })
    var page = BotModel(session, id: "b")
    await page.read()
    await page.choose("model", "example::small")
    page = BotModel(session, id: "b")
    await page.read()
    XCTAssertEqual(page.drafts.failures["model"], "Unavailable")
    await page.retry("model")
    XCTAssertEqual(attempts, 2)
    XCTAssertNil(page.drafts.failures["model"])
  }
}
