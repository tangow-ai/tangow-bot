import XCTest

@testable import Tangow

final class Following: XCTestCase {
  let engine = Engine()

  func testTaskReplacement() async throws {
    let tasks = (1...11).map {
      ["runId": "task\($0)", "parentRunId": "r1", "label": "Review", "createdAt": Sample.at(1)]
    }
    let before = try await engine.open(
      "b",
      Sample.snapshot(
        [Sample.bot(1, "Working"), Sample.bot(2, "Other")], group: ["backgroundTasks": tasks]))
    XCTAssertEqual(before.ring, "9+")
    XCTAssertEqual(before.rows.first?.activity?.tasks?.count, 11)
    func update(_ seq: Int, _ tasks: [[String: String]]) async throws -> Change {
      try await engine.events(
        "b",
        [Sample.frame(Sample.event(seq, "thread.background_tasks", ["backgroundTasks": tasks]))])
    }
    let one = try await update(101, [tasks[0]])
    XCTAssertEqual(one.rows.map(\.id), ["e1"])
    XCTAssertEqual(one.rows.first?.activity?.tasks?.first?.label, "Review · Running")
    XCTAssertEqual(one.taskCount, 1)
    let ended = try await update(102, [])
    XCTAssertNil(ended.taskCount)
    XCTAssertEqual(ended.rows.map(\.id), ["e1"])
    XCTAssertNil(ended.rows.first?.activity?.tasks)
    let late = try await update(101, tasks)
    XCTAssertTrue(late.rows.isEmpty)
  }

  func testInspectWhileRunning() async throws {
    let calls = (0..<200).map { i in
      [
        "name": "Read", "input": "note",
        "output": i == 199 ? String(repeating: "x", count: 1_000_000) : "ok",
      ]
    }
    let block: [String: Any] = [
      "kind": "steps", "steps": [["label": "Read", "count": 200, "calls": calls]],
    ]
    let hidden = try await engine.open(
      "b",
      Sample.snapshot(
        [Sample.bot(1, [Sample.text("Before"), block], run: "r")], run: Sample.run("running")))
    XCTAssertEqual(hidden.rows.map(\.text), ["Before"])
    try await engine.debug(true)
    let shown = try await engine.redraw("b")
    let step = try XCTUnwrap(shown?.rows.first { $0.activity?.steps != nil })
    XCTAssertEqual(step.activity?.steps, "200 steps")
    let titles: [String] = try await engine.steps("b", step.id, pinned: false, index: -1)
    XCTAssertEqual(titles.count, 200)
    let call: StepCall.Payload = try await engine.steps("b", step.id, pinned: false, index: 199)
    XCTAssertEqual(call.output.count, 16385)
    XCTAssertTrue(call.output.hasSuffix("…"))
    try await engine.debug(false)
    let closed = try await engine.redraw("b")
    XCTAssertFalse(closed?.order?.contains(step.id) ?? true)
    do {
      let _: StepCall.Payload = try await engine.steps("b", step.id, pinned: false, index: 199)
      XCTFail("Disabled debug must reject a stale call")
    } catch {}
  }

  func testHelperStatusAndHistory() async throws {
    let entries = ["created", "archived", "deleted"].enumerated().map { index, status in
      Sample.bot(
        index + 1, [["kind": "child_bot", "status": status, "name": "Guide", "botId": "guide"]])
    }
    let shown = try await engine.open("b", Sample.snapshot(entries))
    XCTAssertEqual(shown.rows.compactMap(\.activity?.child).map(\.id), ["guide", nil, nil])
    let sent = Sample.entry(
      4, "bot.message.sent",
      [
        "to": ["kind": "bot", "botId": "guide", "name": "Guide"], "text": "Check the route",
        "intent": "request", "exchangeId": "x",
      ], run: "r")
    let line = try await engine.open("b", Sample.snapshot([sent]))
    XCTAssertEqual(line.rows.first?.activity?.peer?.id, "guide")
    let page: Exchange.Page = try await engine.botReply(
      "threads/peerMessages", Sample.snapshot([sent]), ["peer": "guide", "own": "b"])
    XCTAssertEqual(page.rows.first?.text, "Check the route")
    XCTAssertEqual(page.rows.first?.speaker?.id, "b")
  }

  func testRoutineCard() async throws {
    let card = [
      "kind": "routine_run", "routineName": "Digest", "state": "completed",
      "digest": "The draft is ready.",
    ]
    var failed = card
    failed["state"] = "failed"
    failed["digest"] = "Internal error"
    let page = try await engine.open(
      "b", Sample.snapshot([Sample.bot(1, [card]), Sample.bot(2, [failed])]))
    XCTAssertEqual(page.rows.map(\.text), ["The draft is ready.", "Digest"])
    XCTAssertEqual(page.rows.compactMap(\.activity?.report).map(\.id), ["r1", "r2"])
  }

  func testActivityPages() async throws {
    let regular = try await engine.botRequest("bots/activity", "b", [:])
    XCTAssertFalse(regular.body.contains("allRuns"))
    let debug = try await engine.botRequest("bots/activity", "b", ["debug": "1", "cursor": "123"])
    XCTAssertTrue(debug.body.contains("\"allRuns\":true"))
    XCTAssertTrue(debug.body.contains("\"cursor\":123"))
  }
}
