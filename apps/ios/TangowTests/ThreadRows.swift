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

  func testMentionLabel() async throws {
    let url = "https://example.test/guide"
    let row = try await open([Sample.bot(1, [
      Sample.text("Read [\(url)](\(url)) and [my notes](\(url))"),
      ["kind": "link_mention", "url": url, "title": "Guide", "icon": ["artifactId": "site"]],
    ])]).rows.first
    guard case .text(let line) = row?.blocks.first else { return XCTFail() }
    XCTAssertEqual(line.icons.values.compactMap { $0?.id }, ["site"])
    XCTAssertEqual(String(line.text.characters), "Read Guide and my notes")
    XCTAssertEqual(line.text.runs.compactMap { $0.link?.absoluteString }, [url, url])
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
    let hostile = try await open(
      routine(
        1, "unsafe", ["status": "completed", "result": "![private](https://example.invalid/data)"]))
    XCTAssertFalse(
      try XCTUnwrap(hostile.rows.first).blocks.contains {
        if case .image = $0 { true } else { false }
      })
    let rows = try await open(
      routine(1, "a", ["status": "completed", "result": "Three things today."])
        + routine(3, "b", ["status": "failed", "error": "x"])
        + routine(5, "c", ["status": "failed", "error": "x"])
    ).rows
    XCTAssertEqual(rows.map(\.kind), [.bot, .failure])
    XCTAssertEqual(rows.first?.title, "Morning brief")
    XCTAssertEqual(rows.first?.text, "Three things today.")
    XCTAssertEqual(rows.first?.copyText, "Three things today.")
    let reading = try await engine.reading("b", rows[0].id, pinned: false)
    XCTAssertEqual(reading.text, "Three things today.")
    XCTAssertEqual(rows.last?.text, "Morning brief")
    XCTAssertTrue(try XCTUnwrap(rows.last?.count).hasPrefix("2 failures since "))
  }

  func testUnsupported() async throws {
    let widget: [String: Any] = ["kind": "widget", "artifactId": "a", "title": "Sales"]
    let question: [String: Any] = ["kind": "ask", "text": "Which city?"]
    let dismissed: [String: Any] = [
      "kind": "choice", "question": "Gone?", "options": [[String: Any]](),
      "answerId": "_dismissed",
    ]
    let rows = try await open([
      Sample.bot(1, [Sample.text("Here it is"), widget, widget]),
      Sample.user(2, "Mine", extra: ["blocks": [Sample.text("Mine"), widget]]),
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
      ["Here it is", "", "", "Mine", "", notice, "Which city? · No longer active", ""])
    XCTAssertEqual(rows.filter { $0.kind == .unsupported }.count, 1)
    XCTAssertEqual(rows.compactMap(\.widget).map(\.name), ["Sales", "Sales", "Sales"])
    let mixed = try await open([Sample.bot(1, [question, widget])])
    XCTAssertEqual(mixed.rows.last?.widget?.id, "a")
  }

  func testImages() async throws {
    let rows = try await open([
      Sample.user(
        1, "Two of them", extra: ["blocks": [Sample.text("Two of them"), Sample.image("a")]]),
      Sample.user(2, "", extra: ["blocks": [Sample.image("b"), Sample.image("c")]]),
      Sample.bot(3, [Sample.image("d"), Sample.file("e", "plan.pdf"), Sample.text("Mine")]),
      Sample.user(4, "Why?", extra: ["replyTo": ["entryId": "e2"]]),
    ]).rows
    // Words, then the pile, then the files. The images that follow join the pile.
    XCTAssertEqual(rows.map(\.kind), [.user, .user, .bot, .bot, .bot, .user])
    XCTAssertEqual(rows.map(\.text), ["Two of them", "", "Mine", "", "", "Why?"])
    XCTAssertEqual(
      rows.map { $0.images?.map(\.id) }, [nil, ["a", "b", "c"], nil, ["d"], nil, nil])
    XCTAssertEqual(rows.map { $0.files?.map(\.name) }, [nil, nil, nil, nil, ["plan.pdf"], nil])
    XCTAssertEqual(rows.map(\.share), [nil, 0.78, nil, 0.82, nil, nil], "Expo’s widths")
    XCTAssertEqual(rows.last?.quote, "Attachment", "The newest of the pile, not its words")
    let bare = try await open([
      Sample.bot(1, [Sample.image("a")]),
      Sample.user(2, "Why?", extra: ["replyTo": ["entryId": "e1"]]),
    ]).rows
    XCTAssertEqual(bare.last?.quote, "Attachment")
  }

  func testFiles() async throws {
    let rows = try await open([
      Sample.bot(1, [Sample.text("Here"), Sample.file("a", "a.pdf"), Sample.file("b/c", "b.pdf")]),
      Sample.user(2, "", extra: ["blocks": [Sample.file("d", "d.txt", "text/plain", size: 0)]]),
    ]).rows
    XCTAssertEqual(rows.map(\.text), ["Here", ""])
    XCTAssertEqual(rows.map { $0.files?.count }, [2, 1])
    XCTAssertEqual(rows[0].files?.map(\.size), [2048, 2048])
    XCTAssertEqual(
      rows[0].files?.map(\.file), ["a.pdf/a.pdf", "b_c.pdf/b.pdf"], "Safe as a path")

    // The name it leaves the app with.
    let names = [
      ("memo.docx", "application/x"), ("../../etc/x", "text/plain"),
      ("photo.pdf\u{202E}gnp.exe", "image/png"), (" . ", "image/png"),
      (String(repeating: "é", count: 200), "application/pdf"),
    ]
    let named = try await open([Sample.bot(1, names.map { Sample.file("x", $0, $1) })]).rows
    XCTAssertEqual(
      named[0].files?.map { $0.file.split(separator: "/").dropFirst().joined(separator: "/") },
      [
        "memo.docx", "-..-etc-x.txt", "photo.pdf-gnp.exe.png", "x.png",
        String(repeating: "é", count: 98) + ".pdf",
      ])
  }

  func testCards() async throws {
    let url = "https://www.example.com/plan"
    let picture: [String: Any] = ["artifactId": "p", "width": 400, "height": 300]
    func rows(_ words: String, _ blocks: [String: Any]...) async throws -> [Row] {
      try await open([Sample.bot(1, [Sample.text(words)] + blocks)]).rows
    }
    // Alone, the card stands for the message; its line leaves the words around it.
    let alone = try await rows(url, Sample.link(url, "compact"))
    XCTAssertEqual(alone.map(\.text), [""])
    let card = try XCTUnwrap(alone.first?.card)
    XCTAssertEqual(card.format, .compact)
    XCTAssertEqual([card.title, card.site, card.initial], ["The plan", "example.com", "E"])
    XCTAssertEqual(card.label, "The plan, example.com")
    XCTAssertNil(card.image)
    let around = try await rows(
      "Read this\n\n\(url)", Sample.link(url, "large", ["title": "The plan", "image": picture]))
    XCTAssertEqual(around.map(\.text), ["Read this", ""])
    XCTAssertEqual(around[1].card?.ratio ?? 0, 1 / 1.91, accuracy: 0.001)
    XCTAssertEqual(around[1].card?.image?.file, "p.webp/p.webp")
    XCTAssertEqual(around[1].gap, 4)
    let within = try await rows(
      "See \(url) today", Sample.link(url, "photo", ["image": picture]))
    XCTAssertEqual(within.map(\.text), ["See \(url) today", ""])
    XCTAssertEqual(within[1].card?.ratio, 0.75)
    XCTAssertEqual(within[1].card?.label, "example.com")

    // One the person removed, and one that must not open, are not drawn at all.
    let gone: [String: Any] = ["kind": "link_preview", "url": url, "removed": true]
    for (what, blocks) in [
      ("removed", [Sample.link(url, "compact"), gone]),
      ("script", [Sample.link("javascript:alert(1)", "compact")]),
      ("credentials", [Sample.link("https://me:secret@example.com", "compact")]),
      ("no title", [Sample.link(url, "compact", [:])]),
      ("no picture", [Sample.link(url, "large")]),
    ] {
      let plain = try await engine.open(
        "b", Sample.snapshot([Sample.bot(1, [Sample.text(url)] + blocks)]), whole: true
      ).rows
      XCTAssertEqual(plain.map(\.text), [url], what)
      XCTAssertNil(plain.first?.card, what)
    }
    // A name written to look like another stays visible as one.
    let lookalike = try await rows("Hi", Sample.link("https://ex\u{0430}mple.com", "compact"))
    XCTAssertEqual(lookalike.last?.card?.site, "xn--exmple-4nf.com")
    let quoted = try await open([
      Sample.bot(1, "The plan"),
      Sample.user(
        2, url,
        extra: [
          "blocks": [Sample.text(url), Sample.link(url, "compact")], "replyTo": ["entryId": "e1"],
        ]),
    ]).rows
    XCTAssertEqual(quoted.last?.quote, "The plan")
    XCTAssertNotNil(quoted.last?.card)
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

  /// Which rows can be answered or reacted to, as which message, and in what words.
  func testTargets() async throws {
    let usage = ["inputTokens": 0, "outputTokens": 0]
    let phone: [String: Any] = [
      "kind": "channel_message", "provider": "sendblue", "channelId": "c",
      "fromAddress": "+15555550100", "fromLabel": "Pat", "text": "Hi",
    ]
    let rows = try await open(
      [
        Sample.user(1, "Mine"),
        // A run's message goes by its first words, after the run's own start.
        Sample.entry(
          2, "run.started",
          ["trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"], "effort": NSNull()],
          run: "r2"),
        Sample.bot(3, "**Hi**\nthere", run: "r2"),
        Sample.user(
          4, "", extra: ["blocks": [Sample.text("Look"), Sample.image("a")]]),
        Sample.user(5, "", extra: ["blocks": [Sample.image("b")]]),
        Sample.bot(6, [["kind": "widget", "artifactId": "w", "title": "Sales"]]),
        Sample.user(7, "", extra: ["blocks": [phone], "source": "channel"]),
        Sample.entry(8, "system.note", ["text": "Moved"]),
        Sample.entry(
          9, "routine.started",
          [
            "sessionId": "x", "routineId": "q", "name": "Brief", "trigger": "routine",
            "scheduledAt": Sample.at(9), "model": ["provider": "p", "id": "m"],
          ], run: "q"),
        Sample.entry(
          10, "routine.finished", ["usage": usage, "status": "completed", "result": "All good"],
          run: "q"),
      ], run: Sample.run("running"),
      progress: [Sample.event(100, "thread.progress", ["text": "Half a rep"])]
    ).rows
    XCTAssertEqual(
      rows.map(\.kind), [.user, .bot, .user, .user, .bot, .line, .line, .bot, .bot])
    XCTAssertEqual(
      rows.map(\.target?.id), ["e1", "e3", "e4", "e5", "e6", nil, nil, "e9", nil])
    XCTAssertEqual(
      rows.map(\.target?.text),
      ["Mine", "**Hi**\nthere", "Look", "Attachment", "Message", nil, nil, "All good", nil])
    XCTAssertTrue(rows.compactMap(\.target).allSatisfy(\.reacts))
    // Cut between characters: half an emoji would refuse the whole page.
    let long = try await open([Sample.bot(1, "a" + String(repeating: "🎉", count: 5000))]).rows
    XCTAssertLessThan(try XCTUnwrap(long.first?.target).text.count, 1000)
    XCTAssertTrue(try XCTUnwrap(long.first?.target).text.hasPrefix("a🎉🎉"))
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
    let settled = try await open(
      entries + [Sample.entry(3, "card.answered", ["target": "e2", "answer": "Paris"])],
      run: Sample.run("queued"), cursor: 101)
    XCTAssertEqual(settled.rows.last?.kind, .user)
    XCTAssertEqual(settled.rows.last?.text, "Paris")
    XCTAssertEqual((settled.rows + answered.rows).first(where: { $0.questionLine != nil })?.target?.text, "Which city?")
  }

  func testSecret() async throws {
    let secret: [String: Any] = [
      "kind": "ask", "text": "Password for the mailbox?", "input": "secret",
    ]
    let hidden = try await open([Sample.user(1, "Earlier"), Sample.entry(2, "assistant.ask", ["block": secret], run: "r")], run: Sample.run("waiting_input"))
    XCTAssertEqual(hidden.context?.entries.count, 0)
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
    XCTAssertEqual(asked.rows.map(\.text), ["", "Why?", ""])
    XCTAssertEqual(asked.rows.map(\.kind), [.bot, .user, .bot])
    XCTAssertEqual(asked.rows[1].quote, "Message")
    let started = Sample.entry(
      1, "run.started",
      ["trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"], "effort": NSNull()],
      run: "r")
    for (block, answering) in [(secret, false), (["kind": "ask", "text": "Which city?"], true)] {
      let waiting = try await open(
        [started, Sample.entry(2, "assistant.ask", ["block": block], run: "r")],
        run: Sample.run("waiting_input"))
      XCTAssertEqual(waiting.answering, answering)
      XCTAssertEqual(waiting.rows.last?.copyText, answering ? "Which city?" : nil)
      XCTAssertEqual(waiting.rows.last?.target?.text, answering ? "Which city?" : "Message")
      XCTAssertFalse(waiting.working)
    }
  }

  @MainActor func testStack() async throws {
    let chat = Sample.chat("b", "Scout")
    let ask: [String: Any] = [
      "kind": "ask", "text": "Routes",
      "questions": [
        [
          "id": "route", "question": "Where?", "multiSelect": true,
          "options": [
            ["id": "a", "label": "Paris", "recommended": true], ["id": "b", "label": "Rome"],
          ],
        ],
        ["id": "date", "question": "When?", "required": false],
      ],
    ]
    let page = try await open(
      [Sample.entry(1, "assistant.ask", ["block": ask], run: "r")],
      run: Sample.run("waiting_input"))
    let card = try XCTUnwrap(page.rows.first?.prompt)
    func act(_ name: String, _ value: String = "") async throws -> QuestionView {
      try await engine.question(chat, row: "e1", key: card.key, intent: name, value: value)
    }
    let initial = try await act("view")
    XCTAssertEqual(initial.options.first?.detail, "Recommended")
    XCTAssertEqual(initial.header, "1 more")
    _ = try await act("tap", "a")
    _ = try await act("openOther")
    _ = try await act("typeOther", " Lyon ")
    let next = try await act("confirm")
    XCTAssertEqual(next.header, "Last one")
    _ = try await act("skip")
    let again = try await act("reopen", "route")
    XCTAssertEqual(again.field?.text, "Lyon")
    _ = try await act("tap", "b")
    let recap = try await act("confirm")
    XCTAssertEqual(recap.primary, "Send")
    let send = try await act("confirm")
    XCTAssertTrue(send.busy)
    let request = try await engine.answer(chat, row: "e1", key: card.key, input: "{}", secret: "")
    let body =
      try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: [String: String]]
    let answer = try XCTUnwrap(body?["json"]?["answer"])
    let values = try JSONSerialization.jsonObject(with: Data(answer.utf8)) as? NSDictionary
    XCTAssertEqual(
      values,
      [
        "answers": [
          "route": ["selected": ["a", "b"], "other": "Lyon"], "date": ["skipped": true],
        ]
      ] as NSDictionary)
  }

  @MainActor func testDraft() async throws {
    let draft: [String: Any] = [
      "app": ["name": "Mail", "logo": NSNull()], "subject": "Trip", "body": "Hello",
      "recipients": [["role": "to", "address": "team@example.invalid"]],
      "fields": ["to": 1, "subject": true],
    ]
    let block: [String: Any] = [
      "kind": "ask", "text": "Send?", "approvalEffectId": "mail", "draft": draft,
      "actions": [["id": "allow", "label": "Send"], ["id": "deny", "label": "Discard"]],
    ]
    let request = Sample.entry(
      1, "effect.requested",
      [
        "effectId": "mail", "effectKind": "send", "proposal": ["body": "Hello"], "card": block,
      ], run: "r")
    let page = try await open([request], run: Sample.run("waiting_input"))
    let key = try XCTUnwrap(page.rows.first?.prompt?.key)
    let chat = Sample.chat("b", "Scout")
    let language = Language.shared
    let previous = language.code
    defer { language.activate(previous) }
    language.activate("fr")
    let reason = try await engine.editError(key, fields: [
      "text": "Hi", "subject": String(repeating: "a", count: 1001), "to": "team@example.invalid"
    ])
    XCTAssertTrue(reason.hasPrefix("L’objet dépasse"), reason)
    language.activate(previous)
    func send(_ address: String) async throws -> Read {
      let input = Sample.json([
        "action": "allow", "fields": ["text": "Hi", "subject": "Trip", "to": address],
      ])
      return try await engine.answer(chat, row: "e1", key: key, input: input, secret: "")
    }
    do {
      _ = try await send("team@example.invalid, broken")
      XCTFail("An unfinished address cannot be dropped")
    } catch {}
    let mail = try await send("other@example.invalid")
    let body =
      try JSONSerialization.jsonObject(with: Data(mail.body.utf8)) as? [String: [String: Any]]
    XCTAssertEqual(
      body?["json"]?["edits"] as? NSDictionary,
      ["text": "Hi", "recipients": [["role": "to", "address": "other@example.invalid"]]]
        as NSDictionary)
  }

  func testDisconnectedDraft() async throws {
    let draft: [String: Any] = [
      "app": ["name": "Mail", "logo": NSNull()], "body": "Meet at noon",
      "recipients": [["role": "to", "address": "team@example.invalid"]],
      "failure": ["reason": "No session", "disconnected": true],
    ]
    let block: [String: Any] = [
      "kind": "ask", "text": "Send?", "draft": draft, "approvalEffectId": "f",
      "actions": [["id": "allow", "label": "Send"], ["id": "deny", "label": "Discard"]],
    ]
    let entry = Sample.entry(
      1, "effect.requested",
      [
        "effectId": "f", "effectKind": "send_mail", "proposal": ["body": "Meet at noon"],
        "card": block,
      ], run: "r")
    let page = try await open([entry], run: Sample.run("waiting_input"))
    let prompt = try XCTUnwrap(page.rows.first?.prompt)
    XCTAssertEqual(prompt.detail, "Mail is disconnected.")
    XCTAssertEqual(prompt.actions.first?.label, "Reconnect Mail")
    XCTAssertFalse(prompt.key.isEmpty)
  }

  func testRestrictedEdit() async throws {
    let bot: [String: Any] = [
      "ownerUserId": "other", "name": "Scout", "title": "Research", "instructions": "Read",
      "prompt": "Start", "computerMode": "",
    ]
    let block: [String: Any] = [
      "kind": "ask", "text": "Create bot?", "approvalEffectId": "f", "spawnBot": bot,
      "actions": [["id": "allow", "label": "Create bot"], ["id": "deny", "label": "Cancel"]],
    ]
    let entry = Sample.entry(
      1, "effect.requested",
      ["effectId": "f", "effectKind": "spawn_bot", "proposal": ["name": "Scout"], "card": block],
      run: "r")
    let page = try await open([entry], run: Sample.run("waiting_input"))
    let prompt = try XCTUnwrap(page.rows.first?.prompt)
    XCTAssertFalse(prompt.key.isEmpty)
    XCTAssertTrue(prompt.fields.isEmpty)
  }

  @MainActor func testFocusChoice() async throws {
    let choice: [String: Any] = [
      "kind": "choice", "question": "What first?",
      "options": [["id":"mail","letter":"A","label":"Emails"],["id": "week", "letter": "B", "label": "Plan my week"]],
    ]
    let page = try await open([Sample.entry(1, "bot.text", ["blocks": [choice]])])
    let key = try XCTUnwrap(page.rows.first?.prompt?.key)
    for (action, path) in [("week", "choose"), ("_dismissed", "dismissFocus")] {
      let request = try await engine.answer(
        Sample.chat("b", "Scout"), row: "e1", key: key,
        input: Sample.json(["action": action]), secret: "")
      XCTAssertEqual(request.path, "rpc/onboarding/" + path)
      let body =
        try JSONSerialization.jsonObject(with: Data(request.body.utf8))
        as? [String: [String: String]]
      XCTAssertEqual(
        body?["json"], action == "week" ? ["botId": "b", "optionId": "week"] : ["botId": "b"])
    }
  }

  @MainActor func testProtectedAnswer() async throws {
    let secret = Sample.entry(
      1, "assistant.ask",
      ["block": ["kind": "ask", "text": "Enter the key", "input": "secret", "purpose": "api_key"]],
      run: "r")
    let page = try await open([secret], run: Sample.run("waiting_input"))
    let prompt = try XCTUnwrap(page.rows.first?.prompt)
    XCTAssertEqual(prompt.secret, "API key")
    let request = try await engine.answer(
      Sample.chat("b", "Scout"), row: "e1", key: prompt.key, input: "{}", secret: " demo ")
    let body =
      try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: [String: String]]
    XCTAssertEqual(body?["json"]?["answer"], " demo ")
    XCTAssertFalse(prompt.receiptBody(request).contains("demo"))
    let saved = try await open(
      [secret, Sample.entry(2, "card.answered", ["target": "e1"])], cursor: 101)
    let row = try XCTUnwrap(saved.rows.first)
    XCTAssertEqual(row.prompt?.status, "Saved")
    XCTAssertEqual(row.prompt?.key, "")
    XCTAssertNil(row.copyText)
    XCTAssertNil(row.speech)
    XCTAssertFalse(String(describing: row).contains("demo"))
  }

  func testRoutineApproval() async throws {
    let card: [String: Any] = [
      "kind": "ask", "text": "Create routine?", "proposal": "routine", "approvalEffectId": "f",
      "actions": [
        ["id": "allow", "label": "Create routine", "outcome": "created"],
        ["id": "deny", "label": "Not now", "outcome": "cancelled"],
      ],
      "routine": ["name": "Digest", "schedule": "Daily", "prompt": "Read", "notify": true],
    ]
    let request = Sample.entry(
      1, "effect.requested",
      [
        "effectId": "f", "effectKind": "create_routine", "proposal": ["name": "Digest"],
        "card": card,
      ], run: "r")
    let page = try await open([request], run: Sample.run("waiting_input"))
    XCTAssertEqual(page.rows.first?.prompt?.detail, "Digest\nDaily\nRead\nNotifies you each run")
    let done = try await open(
      [
        request,
        Sample.entry(
          2, "effect.resolved", ["effectId": "f", "decision": "approved", "answerId": "allow"],
          run: "r"),
        Sample.entry(
          3, "effect.applied", ["target": "e1", "routineId": "digest", "change": "created"],
          run: "r"),
      ], cursor: 101)
    XCTAssertEqual(done.rows.first?.prompt?.status, "Routine created · Digest")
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
