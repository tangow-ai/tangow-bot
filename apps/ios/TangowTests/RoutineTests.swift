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

extension RoutineTests {
  private func fixture(_ send: @escaping (URLRequest) async throws -> String) throws -> BotModel {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    let session = Session(
      store: store,
      transport: { request in
        let json = try await send(request)
        return Data("{\"json\":\(json)}".utf8)
      })
    return BotModel(session, id: "b")
  }

  func testMissingBotKeepsGroup() async throws {
    let page = try fixture { _ in throw Failure.rejected("Gone") }
    var group = Sample.chat("g", "Group")
    group.members = []
    let talk = page.session.conversation(with: group)
    let model = RoutineModel(BotModel(page.session, id: "b", chat: group), id: "r")
    await model.load()
    XCTAssertTrue(model.page.gone)
    XCTAssertFalse(talk.gone)
  }

  func testRejectedApprovalRevertsAndRunErrorSurvivesRefresh() async throws {
    let row = routine.replacingOccurrences(of: "Approval\":true", with: "Approval\":false")
    let page = try fixture { request in
      switch request.url?.lastPathComponent {
      case "get": return #"{"name":"Writer","isOwner":true}"#
      case "list": return "[\(row)]"
      default: throw Failure.rejected("Refused")
      }
    }
    let model = RoutineModel(page, id: "r")
    await model.load()
    model.change("requireToolApproval", "true")
    await model.commit("requireToolApproval")
    XCTAssertEqual(model.value("requireToolApproval"), "false")
    await model.test()
    await model.load()
    XCTAssertEqual(model.runError, "Refused")
  }

  func testOlderReadUsesNewerAnswer() async throws {
    let started = expectation(description: "First read started")
    let release = AsyncStream<Void>.makeStream()
    var count = 0
    let row = routine
    let page = try fixture { request in
      if request.url?.lastPathComponent == "get" { return #"{"name":"Writer","isOwner":true}"# }
      count += 1
      if count == 1 {
        started.fulfill()
        for await _ in release.stream { break }
        return "[]"
      }
      return "[\(row)]"
    }
    let model = RoutineModel(page, id: "r")
    let first = Task { await model.load() }
    await fulfillment(of: [started], timeout: 5)
    await page.routines.read(page)
    release.continuation.yield()
    await first.value
    XCTAssertEqual(model.value("name"), "Brief")
    XCTAssertNil(model.error)
  }
}
extension RoutineTests {
  func testRemovalTimeoutDoesNotRemoveNextSchedule() async throws {
    let before = routine.replacingOccurrences(
      of: "\"@once\"", with: "\"0 9 * * *\",\"0 10 * * *\",\"0 11 * * *\"")
    var stored = before
    var writes = 0
    let page = try fixture { request in
      switch request.url?.lastPathComponent {
      case "get": return #"{"name":"Writer","isOwner":true}"#
      case "list": return "[\(stored)]"
      case "update":
        writes += 1
        stored = before.replacingOccurrences(of: "\"0 9 * * *\",", with: "")
        throw URLError(.timedOut)
      default: throw Failure.server
      }
    }
    let model = RoutineModel(page, id: "r")
    await model.load()
    let form = try XCTUnwrap(model.form)
    let edit = try XCTUnwrap(form.triggers.first?.edit)
    let change: RoutineChange = try await page.routineValue(
      "change", before, ["draft": form.draft, "edit": edit, "remove": "true"])
    let patch = try XCTUnwrap(change.patch)
    let saved = try await model.saveTriggers(form, patch, false)
    XCTAssertTrue(saved)
    XCTAssertEqual(model.form?.triggers.count, 2)
    let again = try await model.saveTriggers(form, patch, false)
    XCTAssertFalse(again)
    XCTAssertEqual(writes, 1)
  }

  func testInboundLifecycle() async throws {
    var reads = 0
    var rotations = 0
    let started = expectation(description: "Rotation sent")
    let release = AsyncStream<Void>.makeStream()
    let page = try fixture { request in
      switch request.url?.lastPathComponent {
      case "get": return #"{"name":"Writer","isOwner":true}"#
      case "me": return "{}"
      case "rotateWebhookSecret":
        rotations += 1
        if rotations == 1 {
          started.fulfill()
          for await _ in release.stream { break }
        }
        throw URLError(.timedOut)
      case "webhookSecret":
        reads += 1
        return Sample.json(["secret": UUID().uuidString])
      default: throw Failure.server
      }
    }
    await page.read()
    await page.readViewer()
    let state = InboundState(page)
    await state.open()
    XCTAssertTrue(state.value != nil)
    state.close()
    XCTAssertTrue(state.value == nil)
    await state.open()
    await state.confirmRotation()?.value
    XCTAssertEqual(rotations, 0)
    state.confirm = true
    let pending = try XCTUnwrap(state.confirmRotation())
    await fulfillment(of: [started], timeout: 5)
    state.close()
    await state.open()
    await state.confirmRotation()?.value
    release.continuation.yield()
    await pending.value
    XCTAssertEqual(rotations, 1)
    XCTAssertEqual(reads, 3)
    XCTAssertTrue(state.value != nil)
    state.confirm = true
    await state.confirmRotation()?.value
    XCTAssertEqual(reads, 4)
    XCTAssertTrue(state.value != nil)
    await page.session.logout(revoke: false)
    XCTAssertTrue(state.value == nil)
  }
}

extension RoutineTests {
  func testChangingSpaceHidesInboundDetails() async throws {
    let root = try fixture { request in
      switch request.url?.path {
      case "/rpc/me": return #"{"spaceId":"s"}"#
      case "/rpc/spaces/list":
        return
          #"{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"other","name":"Two","botSections":[],"groups":[],"bots":[]}]}"#
      case "/rpc/bots/webhookSecret": return Sample.json(["secret": UUID().uuidString])
      default: return #"{"name":"Writer","isOwner":true}"#
      }
    }
    await root.session.refresh()
    let page = BotModel(root.session, id: "b")
    await page.read()
    await page.readViewer()
    let state = InboundState(page)
    await state.open()
    XCTAssertTrue(state.value != nil)
    root.session.select("other")
    XCTAssertEqual(root.session.selected, "other")
    XCTAssertTrue(state.value == nil)
  }
}
