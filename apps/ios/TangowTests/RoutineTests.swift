import XCTest

@testable import Tangow

@MainActor final class RoutineTests: XCTestCase {
  private let routine = """
    {"id":"r","name":"Brief","prompt":"Summarize","active":true,"notify":false,"crons":["@once"],"timezone":"America/New_York","nextRunAt":null,"lastRunAt":null,"requireToolApproval":true,"githubEnabled":false,"webhookEnabled":false,"messageProvider":null}
    """

  func testPendingRunAndRemoval() async throws {
    let engine = Engine()
    let form: RoutineForm = try await engine.botReply("routines/form", routine, [:])
    XCTAssertEqual(form.zone, "America/New_York")
    var args = [
      "draft": form.draft, "edit": try XCTUnwrap(form.triggers.first?.edit), "runAt": "1",
    ]
    let past: RoutineChange = try await engine.botReply("routines/change", routine, args)
    XCTAssertNil(past.patch)
    XCTAssertEqual(past.error, t("Run time must be in the future."))
    args["remove"] = "true"
    let last: RoutineChange = try await engine.botReply("routines/change", routine, args)
    XCTAssertNil(last.patch)
    XCTAssertNotNil(last.error)
    args["remove"] = "false"
    args["runAt"] = "2208988800"
    let next: RoutineChange = try await engine.botReply("routines/change", routine, args)
    let patch = try XCTUnwrap(next.patch)
    let request = try await engine.botRequest(
      "routines/update", "b", ["routineId": "r", "patch": patch])
    let body =
      try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: [String: Any]]
    XCTAssertEqual(body?["json"]?["active"] as? Bool, true)
    XCTAssertNotNil(body?["json"]?["runAt"])
    XCTAssertNil(body?["json"]?["prompt"])
  }

  func testSeparateWritesAndRemoval() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? vault.clear() }
    var rows = "[" + routine + "]"
    var writes = 0
    let session = Session(
      store: vault,
      transport: { request in
        switch request.url?.lastPathComponent {
        case "get": return Data(#"{"json":{"name":"Writer","isOwner":true}}"#.utf8)
        case "list": return Data("{\"json\":\(rows)}".utf8)
        case "update":
          writes += 1
          if writes == 1 { throw Failure.rejected("Unavailable") }
          rows = rows.replacingOccurrences(of: "\"notify\":false", with: "\"notify\":true")
          return Data("{\"json\":\(rows.dropFirst().dropLast())}".utf8)
        default: throw Failure.server
        }
      })
    let page = BotModel(session, id: "b")
    var model = RoutineModel(page, id: "r")
    await model.load()
    model.change("name", "Edited")
    await model.commit("name")
    model.change("notify", "true")
    await model.commit("notify")
    model = RoutineModel(page, id: "r")
    await model.load()
    XCTAssertEqual(model.value("name"), "Edited")
    XCTAssertEqual(model.store.issues["r:name"], "Unavailable")
    XCTAssertEqual(model.value("notify"), "true")
    model.change("prompt", "Local draft")
    rows = rows.replacingOccurrences(of: "Summarize", with: "New instruction")
    await model.commit("prompt")
    XCTAssertEqual(model.value("prompt"), "New instruction")
    await model.commit("prompt", restore: true)
    XCTAssertEqual(model.value("prompt"), "Local draft")
    rows = "[]"
    await model.load()
    XCTAssertTrue(model.missing)
    XCTAssertEqual(writes, 2)
  }

  func testSingleRunAcrossBack() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? vault.clear() }
    let started = expectation(description: "Run started")
    let release = AsyncStream<Void>.makeStream()
    var calls = 0
    let session = Session(
      store: vault,
      transport: { request in
        switch request.url?.lastPathComponent {
        case "get": return Data(#"{"json":{"name":"Writer","isOwner":true}}"#.utf8)
        case "testRun":
          calls += 1
          started.fulfill()
          if calls == 1 { for await _ in release.stream { break } }
          return Data(#"{"json":{"runId":"test"}}"#.utf8)
        default: throw Failure.server
        }
      })
    let page = BotModel(session, id: "b")
    let first = RoutineModel(page, id: "r")
    await first.page.read()
    let task = Task { await first.test() }
    await fulfillment(of: [started], timeout: 5)
    let next = RoutineModel(page, id: "r")
    await next.page.read()
    await next.test()
    release.continuation.yield()
    await task.value
    XCTAssertEqual(calls, 1)
    XCTAssertFalse(next.store.running.contains("r"))
  }

  func testUncertainCreation() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? vault.clear() }
    var submissions = 0
    let session = Session(
      store: vault,
      transport: { request in
        switch request.url?.lastPathComponent {
        case "get": return Data(#"{"json":{"name":"Writer","isOwner":true}}"#.utf8)
        case "list": return Data(#"{"json":[]}"#.utf8)
        case "create":
          submissions += 1
          let body =
            try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
          XCTAssertEqual(body?["json"]?["crons"] as? [String], ["0 9 * * 1-5"])
          XCTAssertEqual(body?["json"]?["timezone"] as? String, TimeZone.current.identifier)
          throw URLError(.timedOut)
        default: throw Failure.server
        }
      })
    let model = RoutineModel(BotModel(session, id: "b"), id: "")
    await model.load()
    await model.create()
    XCTAssertEqual(submissions, 0)
    let change: RoutineChange = try await model.page.routineValue(
      "change", "", ["freq": "Weekdays"])
    model.form = try XCTUnwrap(change.form)
    await model.create()
    await model.create()
    XCTAssertTrue(model.uncertain)
    XCTAssertEqual(submissions, 1)
  }
}
