import XCTest

@testable import Tangow

@MainActor final class ConnectorTests: XCTestCase {
  func testCatalog() async throws {
    let engine = Engine()
    let catalog = try await engine.catalog(
      #"{"json":[{"connectorId":"one","slug":"gmail","name":"Mail","logo":"https://example.test/remote"},{"connectorId":"two","slug":"gmail","name":"Other"}]}"#,
      #"{"json":[{"id":"a","provider":"gmail","connectorId":"one","displayName":"Work","status":"connected"},{"id":"b","provider":"gmail","connectorId":"one","displayName":"Home","status":"pending"},{"id":"c","provider":"gmail","connectorId":"two","displayName":"Old","status":"revoked"}]}"#,
      query: "gmail", pages: 1)
    XCTAssertEqual(catalog.installed.map(\.name), ["Mail"])
    XCTAssertEqual(catalog.installed.first?.accounts.map(\.pending), [false, true])
    XCTAssertEqual(catalog.results.map(\.displayName), ["Mail 2", "Other"])
  }

  func testMcp() async throws {
    let engine = Engine()
    func body(_ request: Read) throws -> [String: Any] {
      let object = try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: Any]
      return try XCTUnwrap(object?["json"] as? [String: Any])
    }
    let endpoint = "https://mcp.example.test/sse"
    let created = try body(
      await engine.connectorRequest("mcp/servers/create", ["endpoint": endpoint], ["b"], ""))
    XCTAssertEqual(created["transport"] as? String, "sse")
    XCTAssertEqual(created["name"] as? String, "Example")
    XCTAssertEqual(created["endpoint"] as? String, endpoint)
    let updateToken = try body(
      await engine.connectorRequest(
        "mcp/servers/update", ["id": "a", "endpoint": endpoint], [], UUID().uuidString))
    XCTAssertEqual(Set(updateToken.keys), ["id", "secret"])
    let links =
      #"{"json":[{"botId":"b","serverId":"one","allowAllTools":false,"allowedTools":["search"]},{"botId":"b","serverId":"two"},{"botId":"c","serverId":"other"}]}"#
    let update = try body(
      await engine.connectorRequest(
        "mcp/assignments/replace", ["id": "two", "botId": "b", "links": links, "on": "false"], [],
        ""))
    let assignments = try XCTUnwrap(update["assignments"] as? [[String: Any]])
    XCTAssertEqual(assignments.count, 1)
    XCTAssertEqual(assignments.first?["allowedTools"] as? [String], ["search"])
    XCTAssertEqual(assignments.first?["allowAllTools"] as? Bool, false)
  }

  func testCards() async throws {
    let app: [String: Any] = [
      "kind": "app_connect", "name": "Mail", "provider": "mail", "description": "Draft messages",
      "status": "pending",
    ]
    let blocks = [
      Sample.text("Choose an app"), app, app.merging(["connectorId": "mcp"]) { $1 },
      app.merging(["status": "connected"]) { $1 },
    ]
    let rows = try await Engine().open("b", Sample.snapshot([Sample.bot(1, blocks)])).rows
    XCTAssertEqual(rows.first?.text, "Choose an app")
    XCTAssertEqual(
      rows.compactMap(\.prompt).map(\.status),
      ["Authorize", "Add it on web or desktop", "Connected"])
    XCTAssertEqual(rows.compactMap(\.prompt).filter { !$0.key.isEmpty }.count, 1)
  }

  func testDelayedCompletion() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: UUID().uuidString))
    defer { try? store.clear() }
    let server = Server()
    let session = Session(store: store, transport: server.reply)
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = {
      Sample.list(groups: []).replacingOccurrences(
        of: #""spaces":["#,
        with: #""spaces":[{"id":"other","name":"Other","bots":[],"groups":[],"botSections":[]},"#)
    }
    await session.refresh()
    session.select("s")
    XCTAssertEqual(session.selected, "s")
    let app = Connector(connectorId: "one", provider: "mail", name: "Mail", botId: "b")
    let attempt = Authorization()
    for change in ["replace", "switch", "logout"] {
      let entered = expectation(description: "Completion in flight")
      var resume: CheckedContinuation<String, Never>?
      server.answers["connections/complete"] = {
        await withCheckedContinuation {
          resume = $0
          entered.fulfill()
        }
      }
      attempt.begin(Services(session), app, pending: "old") {
        XCTFail("Accepted stale authorization")
      }
      await fulfillment(of: [entered], timeout: 3)
      if change == "replace" {
        server.answers["connections/complete"] = { throw Failure.rejected("Declined") }
        attempt.begin(Services(session), app, pending: "new") {
          XCTFail("Accepted refused authorization")
        }
      } else if change == "switch" {
        session.select("other")
        XCTAssertEqual(session.selected, "other")
      } else {
        await session.logout(revoke: false)
      }
      resume?.resume(returning: #"{"json":{"status":"connected"}}"#)
      let idle = XCTNSPredicateExpectation(
        predicate: NSPredicate { _, _ in MainActor.assumeIsolated { !attempt.busy } }, object: nil)
      await fulfillment(of: [idle], timeout: 4)
      if change == "replace" { XCTAssertEqual(attempt.error, "Declined") }
      XCTAssertNil(server.bodies["onboarding/appConnected"])
    }
  }

  func testResumePendingAccount() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: UUID().uuidString))
    defer { try? store.clear() }
    let server = Server()
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { Sample.list(groups: []) }
    let first = Session(store: store, transport: server.reply)
    await first.refresh()
    var bot = Sample.chat("b", "Writer")
    bot.spaceId = "s"
    first.remember(bot)
    let session = Session(store: store, transport: server.reply)
    await session.refresh()
    let attempt = Authorization()
    let completed = expectation(description: "Pending account finished in the foreground")
    server.answers["connections/complete"] = {
      return #"{"json":{"status":"connected"}}"#
    }
    attempt.begin(
      Services(session), Connector(connectorId: "one", provider: "mail", name: "Mail", botId: nil),
      pending: "existing"
    ) { completed.fulfill() }
    attempt.begin(
      Services(session), Connector(connectorId: "one", provider: "mail", name: "Mail", botId: nil),
      pending: "existing"
    ) { XCTFail("Replaced a pending attempt for the same account") }
    await fulfillment(of: [completed], timeout: 5)
    XCTAssertEqual(
      server.bodies["connections/complete"]?.first?["connectionId"] as? String, "existing")
    XCTAssertEqual(server.bodies["onboarding/appConnected"]?.first?["botId"] as? String, "b")
    XCTAssertNil(server.bodies["connections/begin"])
    await session.logout(revoke: false)
  }

  func testSafari() throws {
    func setup(_ web: String) -> URL? {
      ServiceSetup(canConfigure: true, configured: false, web: web).webURL
    }
    XCTAssertNil(setup("custom:123"))
    XCTAssertNil(setup("http://example.test/setup"))
    XCTAssertEqual(setup("http://127.0.0.1/setup")?.path, "/setup")
    for unsafe in [
      "javascript:alert(1)", "file:///example", "http://example.test", "https://name@example.test",
    ] { XCTAssertThrowsError(try serviceURL(unsafe)) }
    XCTAssertEqual(try serviceURL("https://example.test/connect").path, "/connect")
  }
}
