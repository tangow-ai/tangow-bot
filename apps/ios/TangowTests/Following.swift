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
    try await engine.debug(true)
    let page = try await engine.botRequest("bots/activity", "b", ["cursor": "123"])
    XCTAssertFalse(page.body.contains("allRuns"))
    XCTAssertTrue(page.body.contains("\"cursor\":123"))
  }
}

extension Following {
  func testDebugGroupAndQuote() async throws {
    let step: [String: Any] = ["kind": "steps", "steps": [["label": "Read", "count": 1]]]
    let entries = [
      Sample.bot(1, [step, Sample.text("Plan"), step]),
      Sample.user(2, "👍", extra: ["replyTo": ["entryId": "e1"]]),
    ]
    try await engine.debug(true)
    let group = try await engine.open(
      "g", Sample.snapshot(entries, group: ["groupId": "g", "members": Sample.members]))
    let content = try XCTUnwrap(group.rows.first { $0.text == "Plan" })
    XCTAssertTrue(content.named)
    XCTAssertEqual(content.reactions.first?.emoji, "👍")
    _ = try await engine.open("b", Sample.snapshot([]))
    let page = try await engine.page(
      "b", Sample.snapshot(entries), around: "e1", before: "", pinned: true)
    XCTAssertEqual(page.rows.first(where: { $0.text == "Plan" })?.target?.quote, "Plan")
  }

  func testExchangeSeam() async throws {
    func page(_ i: Int) -> String {
      Sample.snapshot([
        Sample.entry(
          i, "bot.message.sent",
          [
            "to": ["kind": "bot", "botId": "guide", "name": "Guide"], "text": "Note",
            "intent": "request", "exchangeId": "x",
          ], run: "r")
      ])
    }
    var context = ["peer": "guide", "own": "b", "key": "exchange"]
    let _: Exchange.Page = try await engine.botReply("threads/peerMessages", page(2), context)
    context["before"] = "e2"
    let combined: Exchange.Page = try await engine.botReply(
      "threads/peerMessages", page(1), context)
    XCTAssertEqual(combined.rows.map(\.named), [true, false])
    XCTAssertEqual(combined.rows.compactMap(\.marker).count, 1)
  }
}

extension Following {
  @MainActor func testLateActivity() async throws {
    for helper in [false, true] {
      for action in ["disable", "space", "logout"] {
        let store = Vault(service: UUID().uuidString)
        try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
        defer { try? store.clear() }
        var session: Session!
        defer { session = nil }
        var reads = 0
        session = Session(
          store: store, device: UserDefaults(suiteName: store.service)!,
          transport: { request in
            switch request.url?.path {
            case "/rpc/me": return Data(#"{"json":{"userId":"me","spaceId":"s"}}"#.utf8)
            case "/rpc/spaces/list":
              return Data(
                #"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"other","name":"Two","botSections":[],"groups":[],"bots":[]}]}}"#
                  .utf8)
            case "/rpc/bots/activity", "/rpc/sessions/entries":
              reads += 1
              if reads == 1 {
                if action == "space" {
                  session.select("other")
                } else if action == "logout" {
                  await session.logout(revoke: false)
                } else {
                  await session.setDebug(false)
                }
                if helper { return Data(Sample.snapshot([Sample.bot(1, "Late")]).utf8) }
                throw Failure.server
              }
              return Data(#"{"json":{"items":[],"nextCursor":null}}"#.utf8)
            default: throw Failure.server
            }
          })
        await session.refresh()
        await session.setDebug(true)
        let page = BotModel(session, id: "b")
        if helper {
          _ = try await session.engine?.open("b", Sample.snapshot([]))
          do {
            let _: Exchange.Page = try await page.rpc(
              "sessions/entries", ["sessionId": "helper"],
              context: ["key": "history", "helper": "1", "chat": "b"])
            XCTFail("The old helper returned a transcript")
          } catch {}
          XCTAssertEqual(reads, 1)
          continue
        }
        await page.loadActivity()
        XCTAssertEqual(page.activityFailed, action == "disable")
        XCTAssertEqual(reads, 1)
        XCTAssertNil(page.activity)
      }
    }
  }
}

extension Following {
  func testSessionProjection() async throws {
    let entries = [
      Sample.entry(
        1, "routine.started", ["sessionId": "weekly", "routineId": "digest", "name": "Weekly"],
        run: "r"),
      Sample.entry(
        2, "bot.text", ["originSessionId": "weekly", "blocks": [Sample.text("Note")]], run: "other"),
      Sample.entry(
        3, "routine.finished",
        ["status": "completed", "result": "Done", "usage": ["inputTokens": 1, "outputTokens": 1]],
        run: "r"),
    ]
    let page = try await engine.open("b", Sample.snapshot(entries))
    XCTAssertEqual(page.rows.first(where: { $0.text == "Note" })?.activity?.report?.id, "weekly")
    let sheet: Exchange.Page = try await engine.botReply(
      "runs/entries", Sample.snapshot(entries), ["chat": "b", "key": "sheet", "runId": "r"])
    XCTAssertEqual(sheet.rows.map(\.text), ["Note", "Done"])
    XCTAssertTrue(sheet.rows.compactMap(\.target).isEmpty)
    XCTAssertTrue(sheet.rows.compactMap(\.activity).isEmpty)
    let peer = Sample.entry(
      1, "bot.message.received",
      [
        "from": ["kind": "bot", "botId": "guide", "name": "Guide"], "text": "Note",
        "intent": "result", "exchangeId": "x",
      ], run: "r")
    let group = try await engine.open(
      "g", Sample.snapshot([peer], group: ["groupId": "g", "members": Sample.members]))
    XCTAssertEqual(group.rows.first?.activity?.peer?.own, "b")
  }
}

extension Following {
  func testRisenContentAndNestedRun() async throws {
    try await engine.debug(true)
    let entries = [
      Sample.entry(
        1, "routine.started", ["sessionId": "weekly", "routineId": "digest", "name": "Weekly"],
        run: "r"),
      Sample.entry(
        2, "bot.text",
        [
          "originSessionId": "weekly",
          "blocks": [
            ["kind": "child_bot", "botId": "guide", "name": "Guide", "status": "created"]
          ],
        ], run: "other"),
      Sample.entry(
        3, "bot.text",
        [
          "originSessionId": "weekly",
          "blocks": [["kind": "steps", "steps": [["label": "Read", "count": 1]]]],
        ], run: "more"),
      Sample.entry(
        4, "routine.started", ["sessionId": "nested", "routineId": "news", "name": "News"],
        run: "child"),
      Sample.entry(
        5, "routine.finished",
        [
          "status": "failed", "error": "Computer unavailable", "result": "",
          "usage": ["inputTokens": 1, "outputTokens": 1],
        ], run: "child"),
    ]
    let page = try await engine.open("b", Sample.snapshot(entries))
    XCTAssertEqual(
      page.rows.first(where: { $0.kind == .failure })?.text, "News · Computer unavailable")
    let sheet: Exchange.Page = try await engine.botReply(
      "runs/entries", Sample.snapshot(entries), ["chat": "b", "key": "sheet", "runId": "r"])
    XCTAssertEqual(sheet.rows.compactMap(\.activity?.child?.id), ["guide"])
    XCTAssertEqual(sheet.rows.compactMap(\.activity?.steps), ["1 step"])
    XCTAssertEqual(sheet.rows.compactMap(\.activity?.report?.id), ["child"])
  }
}

extension Following {
  func testRunFacts() async throws {
    let start = Sample.entry(1, "run.started", [
      "model": ["provider": "local", "id": "swift"], "trigger": ["kind": "routine"]
    ], run: "r")
    let raw = Sample.snapshot([start])
    let facts: RunFacts? = try await engine.botReply("runs/entries", raw, ["facts": "r", "key": "report"])
    XCTAssertEqual(facts?.summary, "local/swift")
    XCTAssertFalse(try XCTUnwrap(facts).rows.contains { $0.label == "Routing" })
    let missing: RunFacts? = try await engine.botReply("runs/entries", raw, ["facts": "other", "key": "report"])
    XCTAssertNil(missing)
  }

  func testRoutedRunAtLogLimit() async throws {
    let start = Sample.entry(1, "run.started", [
      "model": ["provider": "local", "id": "default"], "trigger": ["kind": "direct"],
      "routing": ["provider": "local", "modelId": "scribe", "mode": "auto",
                  "category": "writing", "requestedCategory": "editing", "fallback": "busy"],
    ], run: "r")
    let long = String(repeating: "x", count: 8192)
    let messages = (2...999).map { i in
      let call = ["name": "Read", "input": long, "output": "Result \(i)" + long]
      let step: [String: Any] = ["label": "Read", "count": 1, "calls": [call]]
      return Sample.bot(i, [["kind": "steps", "steps": [step]]], run: "r")
    }
    let finish = Sample.entry(1000, "run.finished", [
      "status": "completed", "usage": ["inputTokens": 12345, "outputTokens": 6],
    ], run: "r", minute: 1000)
    let raw = Sample.snapshot([start] + messages + [finish])
    let clock = ContinuousClock.now
    let facts: RunFacts = try await engine.botReply(
      "runs/entries", raw, ["facts": "r", "key": "report"])
    print("Run facts at 1,000 entries", clock.duration(to: .now))
    XCTAssertEqual(facts.summary, "local/scribe · 999m 00s · 998 steps")
    XCTAssertEqual(facts.rows.first { $0.label == "Fallback" }?.value, "busy")
    XCTAssertEqual(facts.rows.first { $0.label == "Tokens" }?.value, "12,345 in · 6 out")
    XCTAssertEqual(facts.calls.count, 998)
    let call = try await engine.reportCall("report", 997)
    XCTAssertEqual(call.output, "Result 999" + long)
  }
}
