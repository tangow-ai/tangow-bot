import XCTest

@testable import Tangow

final class ThreadRows: XCTestCase {
  let engine = Engine()
  func open(
    _ entries: [[String: Any]], run: [String: Any]? = nil, progress: [[String: Any]] = [],
    cursor: Int = 100
  ) async throws -> Change {
    try await engine.open(
      "b", Sample.snapshot(entries, cursor: cursor, run: run, progress: progress))
  }

  func testRows() async throws {
    let entries = [
      Sample.user(1, "Hello"), Sample.bot(2, "**Hi**"),
      Sample.entry(3, "skill.learnt", ["skillId": "k", "name": "Invoices", "change": "learned"]),
      Sample.entry(4, "memory.revised", ["facts": ["a"], "team": true]),
      Sample.entry(5, "memory.revised", ["facts": ["mine"]]),
      Sample.entry(6, "system.note", ["text": "Moved to Work"]),
      Sample.entry(
        7, "handoff", ["fromBotId": "b", "toBotId": "c", "text": "Your turn", "hop": 1]),
      Sample.bot(
        8,
        [
          ["kind": "steps", "steps": [["label": "Read file", "count": 1]]],
          ["kind": "reasoning", "text": "secret"],
        ]),
      Sample.bot(9, "  "),
      Sample.bot(
        10,
        [
          Sample.text("Before"), ["kind": "steps", "steps": [["label": "Read", "count": 1]]],
          Sample.text("After"),
          ["kind": "skill_source", "skillId": "k", "name": "Invoices", "change": "updated"],
        ]),
    ]
    let kept = try await open(entries).rows
    XCTAssertEqual(
      kept.map(\.text),
      [
        "Hello", "**Hi**", "Skill learned · Invoices", "Saved for the team", "Moved to Work",
        "bot messaged bot · Your turn", "Before", "After", "Skill updated · Invoices",
      ])
    XCTAssertEqual(
      kept.map(\.kind), [.user, .bot, .line, .line, .line, .line, .bot, .bot, .line])
    XCTAssertEqual(Set(kept.map(\.id)).count, kept.count)
    let cleared = try await engine.open(
      "c",
      Sample.snapshot(entries + [Sample.entry(11, "clear", [:]), Sample.user(12, "Fresh")])
    ).rows
    XCTAssertEqual(cleared.map(\.text), ["Conversation cleared", "Fresh"])
    XCTAssertEqual(cleared.first?.kind, .divider)
  }

  func testRoutines() async throws {
    func routine(_ seq: Int, _ run: String, _ end: [String: Any]) -> [[String: Any]] {
      let usage = ["inputTokens": 0, "outputTokens": 0]
      return [
        Sample.entry(
          seq, "routine.started",
          [
            "sessionId": "x\(seq)", "routineId": "q", "name": "Morning brief",
            "trigger": "routine", "scheduledAt": Sample.at(Double(seq)),
            "model": ["provider": "p", "id": "m"],
          ], run: run),
        Sample.entry(
          seq + 1, "routine.finished", ["usage": usage, "result": ""].merging(end) { $1 }, run: run),
      ]
    }
    let rows = try await open(
      routine(1, "a", ["status": "completed", "result": "Three things today."])
        + routine(3, "b", ["status": "failed", "error": "x"])
        + routine(5, "c", ["status": "failed", "error": "x"])
    ).rows
    XCTAssertEqual(rows.map(\.kind), [.bot, .failure])
    XCTAssertEqual(rows.first?.title, "Morning brief")
    XCTAssertEqual(rows.first?.text, "Three things today.")
    XCTAssertEqual(rows.first?.copyText, "Three things today.")
    XCTAssertEqual(rows.last?.text, "Morning brief")
    XCTAssertTrue(try XCTUnwrap(rows.last?.count).hasPrefix("2 failures since "))
  }

  func testUnsupported() async throws {
    let file: [String: Any] = [
      "kind": "file", "artifactId": "a", "mimeType": "text/plain", "name": "a.txt", "size": 3,
    ]
    let question: [String: Any] = ["kind": "ask", "text": "Which city?"]
    let dismissed: [String: Any] = [
      "kind": "choice", "question": "Gone?", "options": [[String: Any]](),
      "answerId": "_dismissed",
    ]
    let rows = try await open([
      Sample.bot(1, [Sample.text("Here it is"), file, file]),
      Sample.user(2, "Mine", extra: ["blocks": [Sample.text("Mine"), file]]),
      Sample.bot(3, [["kind": "card", "lines": [[String: Any]]()]]),
      Sample.entry(4, "assistant.ask", ["block": question], run: "q"),
      Sample.entry(5, "assistant.choice", ["block": dismissed], run: "z"),
      Sample.entry(
        6, "effect.requested",
        [
          "effectId": "f", "effectKind": "mail", "proposal": [String: Any](),
          "card": ["kind": "ask", "text": "Send it?"],
        ], run: "w"),
    ]).rows
    let notice = "Open Tangow to see this"
    XCTAssertEqual(
      rows.map(\.text),
      ["Here it is", notice, "Mine", notice, notice, "Which city?", notice, "Send it?", notice])
    XCTAssertEqual(rows.filter { $0.kind == .unsupported }.count, 5)
  }

  func testGroups() async throws {
    let rows = try await open([
      Sample.user(1, "One", minute: 0), Sample.user(2, "Two", minute: 1),
      Sample.bot(3, "Three", minute: 2), Sample.bot(4, "Four", minute: 3),
      Sample.bot(5, "Late", minute: 20),
      Sample.entry(6, "system.note", ["text": "a"], minute: 21),
      Sample.entry(7, "system.note", ["text": "b"], minute: 22),
    ]).rows
    XCTAssertEqual(rows.map(\.gap), [14, 3, 14, 3, 14, 14, 0])
  }

  func testMarkers() async throws {
    let rows = try await open([
      Sample.user(1, "One", minute: 0), Sample.user(2, "Two", minute: 200),
      Sample.user(3, "Three", minute: 441), Sample.user(4, "Four", minute: 441 + 1440),
    ]).rows
    XCTAssertEqual(rows.map { $0.marker != nil }, [true, false, true, true])
    let label = try XCTUnwrap(rows.first?.marker)
    let day = Sample.start.formatted(
      Date.FormatStyle(locale: Locale(identifier: "en_US")).weekday().month().day())
    XCTAssertTrue(label.hasPrefix(day), label)
    XCTAssertTrue(label.contains(":"), label)
    let today = try await engine.open(
      "now",
      Sample.snapshot([Sample.user(1, "Now", minute: Date.now.timeIntervalSince(Sample.start) / 60)]
      ))
    XCTAssertTrue(try XCTUnwrap(today.rows.first?.marker).hasPrefix("Today "))
  }

  func testReactions() async throws {
    let rows = try await open([
      Sample.bot(1, "The plan"),
      Sample.user(
        2, "Why?", extra: ["replyTo": ["entryId": "e1"]]),
      Sample.user(3, "And this?", extra: ["replyTo": ["entryId": "e1", "quote": "plan"]]),
      Sample.user(4, "👍", extra: ["replyTo": ["entryId": "e1"]]),
    ]).rows
    XCTAssertEqual(rows.map(\.text), ["The plan", "Why?", "And this?"])
    XCTAssertEqual(rows[0].reactions, [Reaction(emoji: "👍", count: 1)])
    XCTAssertEqual(rows.map(\.quote), [nil, "The plan", "“plan”"])
  }

  func testStream() async throws {
    _ = try await open([Sample.user(1, "Go"), Sample.bot(2, "Old")], run: Sample.run("running"))
    let first = try await engine.events("b", [Sample.delta(101, "Hel")])
    XCTAssertEqual(first.rows.map(\.text), ["Hel"])
    XCTAssertEqual(first.order?.count, 3)
    let more = try await engine.events("b", [Sample.delta(102, "lo **w"), Sample.delta(103, "**")])
    XCTAssertEqual(more.rows.map(\.text), ["Hello **w**"])
    XCTAssertNil(more.order)
    let replay = try await engine.events("b", [Sample.delta(102, "lo **w")])
    XCTAssertTrue(replay.rows.isEmpty)
    var foreign = Sample.event(103, "thread.progress", ["delta": "Not here"])
    foreign["seq"] = 200
    foreign["threadId"] = "other"
    let elsewhere = try await engine.events("b", [Sample.frame(foreign)])
    XCTAssertTrue(elsewhere.rows.isEmpty)
    let done = try await engine.events(
      "b", [Sample.appended(104, [Sample.bot(3, "Hello **w**", run: "r")])])
    XCTAssertEqual(done.order?.count, 3)
    XCTAssertEqual(done.rows.map(\.text), ["Hello **w**"])
    XCTAssertTrue(done.words)
    let junk = try await engine.events("b", ["{", "[DONE]", #"{"json":{"code":"X"}}"#, "null"])
    XCTAssertTrue(junk.rows.isEmpty && junk.order == nil)
  }

  func testWorking() async throws {
    let queued = try await open([Sample.user(1, "Go")], run: Sample.run("queued"))
    XCTAssertTrue(queued.working)
    let idle = try await open([Sample.user(1, "Go")])
    XCTAssertFalse(idle.working)
    let started = try await engine.events("b", [Sample.frame(Sample.event(101, "run.started"))])
    XCTAssertTrue(started.working)
    XCTAssertNil(started.activity)
    let tool = try await engine.events(
      "b",
      [
        Sample.frame(
          Sample.event(102, "thread.progress", ["text": "Reading a file", "activity": true]))
      ])
    XCTAssertEqual(tool.activity, "Reading a file")
    XCTAssertTrue(tool.typing)
    let words = try await engine.events("b", [Sample.delta(103, "Hi")])
    XCTAssertTrue(words.working)
    XCTAssertFalse(words.typing)
    let other = try await engine.events(
      "b", [Sample.frame(Sample.event(104, "run.completed", run: "another"))])
    XCTAssertTrue(other.working)
    let end = try await engine.events("b", [Sample.frame(Sample.event(105, "run.completed"))])
    XCTAssertFalse(end.working || end.typing)
    XCTAssertEqual(end.status, "completed")
    let replay = try await engine.events("b", [Sample.frame(Sample.event(101, "run.started"))])
    XCTAssertFalse(replay.working)
    let takeover = try await engine.events(
      "b",
      [
        Sample.frame(Sample.event(106, "run.started")),
        Sample.frame(Sample.event(107, "computer.takeover.requested")),
      ])
    XCTAssertFalse(takeover.working)
  }

  func testAnswer() async throws {
    let question: [String: Any] = ["kind": "ask", "text": "Which city?"]
    let entries = [
      Sample.entry(
        1, "run.started",
        [
          "trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"],
          "effort": NSNull(),
        ],
        run: "r"), Sample.entry(2, "assistant.ask", ["block": question], run: "r"),
    ]
    let waiting = try await open(entries, run: Sample.run("waiting_input"))
    XCTAssertTrue(waiting.answering)
    XCTAssertFalse(waiting.working)
    // The stream shows the question before the server reports that the run waits for it.
    let asked = try await open(entries, run: Sample.run("running"))
    XCTAssertTrue(asked.answering)
    XCTAssertFalse(asked.working)
    let answered = try await open(
      entries + [Sample.entry(3, "card.answered", ["target": "e2"])], run: Sample.run("queued"))
    XCTAssertFalse(answered.answering)
  }

  func testSecret() async throws {
    let secret: [String: Any] = [
      "kind": "ask", "text": "Password for the mailbox?", "input": "secret",
    ]
    let asked = try await open(
      [
        Sample.entry(1, "assistant.ask", ["block": secret], run: "r"),
        Sample.user(2, "Why?", extra: ["replyTo": ["entryId": "e1"]]),
        Sample.entry(
          3, "effect.requested",
          [
            "effectId": "f", "effectKind": "login", "proposal": [String: Any](), "card": secret,
          ], run: "w"),
      ], run: Sample.run("waiting_input"))
    let notice = "Open Tangow to see this"
    XCTAssertEqual(asked.rows.map(\.text), [notice, "Why?", notice])
    XCTAssertEqual(asked.rows.map(\.kind), [.unsupported, .user, .unsupported])
    XCTAssertNil(asked.rows[1].quote)
    let started = Sample.entry(
      1, "run.started",
      ["trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"], "effort": NSNull()],
      run: "r")
    for (block, answering) in [(secret, false), (["kind": "ask", "text": "Which city?"], true)] {
      let waiting = try await open(
        [started, Sample.entry(2, "assistant.ask", ["block": block], run: "r")],
        run: Sample.run("waiting_input"))
      XCTAssertEqual(waiting.answering, answering)
      XCTAssertFalse(waiting.working)
    }
  }

  func testLong() async throws {
    let line = String(repeating: "x", count: 99) + "\n"
    let rows = try await open([
      Sample.bot(1, String(repeating: line, count: 600)),
      Sample.bot(2, String(repeating: line, count: 600) + "The end"),
    ]).rows
    XCTAssertEqual(rows[0].text.count, 60_000)
    XCTAssertEqual(rows[1].text, String(repeating: line, count: 600).dropLast() + "\n\n…")
  }

  func testRunError() async throws {
    let old = try await open(
      [Sample.user(1, "Go")], run: Sample.run("failed", error: String(repeating: "x", count: 400)))
    XCTAssertEqual(old.failure?.run, "r")
    XCTAssertEqual(old.failure?.text.count, 301)
    let live = try await engine.events(
      "b",
      [
        Sample.frame(Sample.event(101, "run.started", run: "n")),
        Sample.frame(Sample.event(102, "run.failed", ["error": "No model"], run: "n")),
      ])
    XCTAssertEqual(live.failure, Failed(run: "n", text: "No model"))
    XCTAssertEqual(live.status, "failed")
  }

  func testRefresh() async throws {
    _ = try await open([Sample.user(1, "Go")], run: Sample.run("running"))
    _ = try await engine.events("b", [Sample.delta(101, "Half a "), Sample.delta(102, "reply")])
    // An answer read before those events keeps the text they brought.
    let behind = try await open([Sample.user(1, "Go")], run: Sample.run("running"))
    XCTAssertTrue(behind.rows.isEmpty)
    XCTAssertNil(behind.order)
    // One read after a drop carries the text streamed so far, once.
    let ahead = try await open(
      [Sample.user(1, "Go")], run: Sample.run("running"),
      progress: [Sample.event(110, "thread.progress", ["text": "Half a reply and more"])],
      cursor: 110)
    XCTAssertEqual(ahead.rows.map(\.text), ["Half a reply and more"])
    let finished = try await open(
      [Sample.user(1, "Go"), Sample.bot(2, "Whole", run: "r")], cursor: 120)
    XCTAssertEqual(finished.order?.count, 2)
    XCTAssertEqual(finished.rows.map(\.text), ["Whole"])
  }
}
