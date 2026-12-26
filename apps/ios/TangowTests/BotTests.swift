import XCTest

@testable import Tangow

@MainActor final class BotTests: XCTestCase {
  func testFailedEditSurvivesPollAndRetry() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var name = "Writer"
    var saved = false
    let session = Session(
      store: store,
      transport: { request in
        if request.url?.path == "/rpc/bots/update" {
          guard saved else { throw Failure.server }
          let body =
            try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: String]]
          name = try XCTUnwrap(body?["json"]?["name"])
        }
        return Data(
          """
          {"json":{"id":"b","name":"\(name)","title":"","description":"","isOwner":true,"status":"idle"}}
          """.utf8)
      })
    let page = BotModel(session, id: "b")
    await page.read()
    page.edit("name", "  Author ")
    await page.save("name")
    await page.read()
    XCTAssertEqual(page.value("name"), "  Author ")
    saved = true
    await page.save("name")
    XCTAssertEqual(name, "Author")
    XCTAssertNil(page.edits["name"])
  }

  func testArchiveAndRemovalWhileEditing() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var archived = false
    var missing = false
    let session = Session(
      store: store,
      transport: { request in
        XCTAssertEqual(request.url?.path, "/rpc/bots/get")
        if missing { throw Failure.rejected("Gone") }
        return Data(
          """
          {"json":{"name":"Writer","isOwner":true,"archivedAt":\(archived ? #" "archived" "# : "null")}}
          """.utf8)
      })
    let page = BotModel(session, id: "b")
    await page.read()
    page.edit("name", "Draft")
    archived = true
    await page.read()
    await page.save("name")
    XCTAssertTrue(page.locked)
    XCTAssertEqual(page.value("name"), "Writer")
    missing = true
    await page.read()
    XCTAssertTrue(page.gone)
  }

  func testLateSaveAfterSpaceChangeOrLogout() async throws {
    for signOut in [false, true] {
      let store = Vault(service: UUID().uuidString)
      try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
      defer { try? store.clear() }
      var session: Session!
      defer { session = nil }
      session = Session(
        store: store, device: UserDefaults(suiteName: store.service)!,
        transport: { request in
          switch request.url?.path {
          case "/rpc/me": return Data(#"{"json":{"userId":"me","spaceId":"s"}}"#.utf8)
          case "/rpc/spaces/list":
            return Data(
              #"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"other","name":"Two","botSections":[],"groups":[],"bots":[]}]}}"#
                .utf8)
          case "/rpc/bots/update":
            if signOut { await session.logout(revoke: false) } else { session.select("other") }
            return Data(#"{"json":{"name":"Late"}}"#.utf8)
          default: return Data(#"{"json":{"name":"Writer"}}"#.utf8)
          }
        })
      await session.refresh()
      let page = BotModel(session, id: "b")
      await page.read()
      page.edit("name", "Late")
      await page.save("name")
      XCTAssertTrue(page.locked)
      XCTAssertEqual(page.profile?.name, "Writer")
      XCTAssertTrue(page.errors.isEmpty)
    }
  }

  func testStopOnlyActiveHelpersAndRefreshReport() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var stopped = [String]()
    let session = Session(
      store: store,
      transport: { request in
        switch request.url?.path {
        case "/rpc/bots/get": return Data(#"{"json":{"name":"Writer"}}"#.utf8)
        case "/rpc/runs/stop":
          let body =
            try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: String]]
          stopped.append(try XCTUnwrap(body?["json"]?["runId"]))
          return Data(#"{"json":{"ok":true,"stopped":true}}"#.utf8)
        default:
          let status = stopped.isEmpty ? "running" : "cancelled"
          return Data(
            """
            {"json":{"items":[
            {"kind":"routine_run","run":{"runId":"r","trigger":"routine","status":"running","createdAt":"2026-01-05T12:00:00.000Z"}},
            {"kind":"routine_run","run":{"runId":"h","trigger":"helper","status":"\(status)","createdAt":"2026-01-05T12:00:00.000Z"}}
            ],"nextCursor":null}}
            """.utf8)
        }
      })
    let page = BotModel(session, id: "b")
    await page.read()
    await page.loadActivity()
    for item in try XCTUnwrap(page.activity).days.flatMap(\.rows) { await page.stop(item) }
    XCTAssertEqual(stopped, ["h"])
    XCTAssertEqual(page.activity?.days.last?.rows.last?.state, "cancelled")
  }
}
