import XCTest

@testable import Tangow

/// A group's rows, as the engine describes them.
final class GroupRows: XCTestCase {
  let engine = Engine()

  override func setUp() async throws {
    _ = try await engine.inbox(Sample.list(groups: [Sample.group()]), me: Sample.me)
  }
  func by(_ person: String, _ seq: Int, _ words: String, minute: Double? = nil) -> [String: Any] {
    Sample.user(seq, words, minute: minute, extra: ["authorId": person])
  }
  func open(
    _ entries: [[String: Any]], cursor: Int = 100, runs: [[String: Any]] = [],
    extra: [String: Any] = [:]
  ) async throws -> Change {
    try await engine.open("g", Sample.page(entries, cursor: cursor, runs: runs, extra: extra))
  }

  func testPhoto() async throws {
    let source = "data:image/png;base64,AAAA"
    let rows = try await open([by("you", 1, "Hello"), by("you", 2, "Again")], extra: [
      "people": [["userId": "you", "name": "Guest", "image": source]]
    ]).rows
    XCTAssertNil(rows.first?.speaker?.image)
    XCTAssertEqual(rows.last?.speaker?.image, source)
  }

  func testSharedHistory() async throws {
    let rows = try await open([by("me", 1, "Mine"), by("you", 2, "Yours")]).rows
    XCTAssertEqual(rows.map(\.kind), [.user, .person])
    XCTAssertTrue(rows.allSatisfy { $0.edit == nil && $0.swipe != true })
  }

  func testVoices() async throws {
    let started: [String: Any] = [
      "sessionId": "x", "routineId": "q", "name": "Morning brief", "trigger": "routine",
      "scheduledAt": Sample.at(40), "model": ["provider": "p", "id": "m"],
    ]
    let file: [String: Any] = [
      "kind": "file", "artifactId": "a", "mimeType": "text/plain", "name": "a.txt", "size": 3,
    ]
    let widget: [String: Any] = ["kind": "widget", "artifactId": "a", "title": "Sales"]
    let rows = try await open(
      [
        by("me", 1, "Mine"), by("you", 2, "First"), by("you", 3, "Second"),
        Sample.user(4, "Unsigned", minute: 20),
        Sample.bot(5, "One", minute: 21), Sample.bot(6, "Two", minute: 22),
        Sample.bot(7, "Three", minute: 23, from: "c"),
        Sample.bot(8, "Guest", minute: 24, from: "z"),
        Sample.entry(9, "handoff", ["fromBotId": "b", "toBotId": "c", "text": "Go", "hop": 1]),
        Sample.entry(10, "routine.started", started, run: "q", from: "c"),
        Sample.entry(
          11, "routine.finished",
          [
            "usage": ["inputTokens": 0, "outputTokens": 0], "status": "completed",
            "result": "All good",
          ], run: "q", from: "c"),
        Sample.user(12, "", minute: 60,
          extra: [
            "authorId": "you",
            "blocks": [file, widget],
          ]),
      ],
      extra: ["authorBots": [Sample.member("z", "Genie", "genie")]]
    ).rows
    XCTAssertEqual(
      rows.map(\.text),
      [
        "Mine", "First", "Second", "Unsigned", "One", "Two", "Three", "Guest",
        "Atlas messaged Ivy · Go", "All good", "", "",
      ])
    XCTAssertEqual(
      rows.map(\.kind),
      [.user, .person, .person, .person, .bot, .bot, .bot, .bot, .line, .bot, .person, .person])
    let (noor, atlas, ivy) = ("Noor Haddad", "Atlas", "Ivy")
    XCTAssertEqual(
      rows.map(\.speaker?.name),
      [nil, noor, noor, noor, atlas, atlas, ivy, "Genie", nil, ivy, noor, noor])
    XCTAssertEqual(
      rows.map(\.speaker?.avatar),
      [nil, nil, nil, nil, "atlas", "atlas", "ivy", "genie", nil, "ivy", nil, nil])
    XCTAssertEqual(rows[1].speaker?.initials, "NH")
    XCTAssertEqual(rows[9].title, "Morning brief")
    // Named above the first of a burst, with the portrait beside its last.
    XCTAssertEqual(
      rows.map(\.named),
      [false, true, false, true, true, false, true, true, false, true, true, false])
    XCTAssertEqual(
      rows.map(\.faced),
      [false, false, true, true, false, true, true, true, false, true, false, true])

    XCTAssertEqual(rows[10].files?.map(\.name), ["a.txt"])

    // A message drawn as several bubbles is named once and faced once.
    let split = try await engine.open(
      "g",
      Sample.page(
        [
          Sample.bot(
            1,
            [
              Sample.text("Before"), ["kind": "steps", "steps": [["label": "Read", "count": 1]]],
              Sample.text("After"), widget,
              ["kind": "skill_source", "skillId": "k", "name": "Notes", "change": "updated"],
            ])
        ], cursor: 200)
    ).rows
    XCTAssertEqual(split.map(\.kind), [.bot, .bot, .bot, .line])
    XCTAssertEqual(split.map(\.named), [true, false, false, false])
    XCTAssertEqual(split.map(\.faced), [false, false, true, false])
  }

  func testOldServer() async throws {
    let missing = ["muted", "creatorId", "leadBotId"]
    let group = Sample.group(["people": [["userId": "you", "name": "🌊 Noor"]]])
      .filter { !missing.contains($0.key) }
    let inbox = try await engine.inbox(Sample.list(groups: [group]), me: Sample.me)
    XCTAssertEqual(inbox.pages.flatMap(\.sections).flatMap(\.rows).first { $0.id == "g" }?.muted, false)
    let rows = try await open(
      [Sample.user(1, "Hi")], extra: ["people": [["userId": "you", "name": "🌊 Noor"]]]
    ).rows
    XCTAssertEqual(rows.first?.kind, .person)
    XCTAssertEqual(rows.first?.speaker?.initials, "🌊N")
  }

  func testTwoBots() async throws {
    _ = try await open([by("me", 1, "Go")])
    let both = try await engine.events(
      "g",
      [
        Sample.frame(Sample.event(101, "run.started", run: "x")),
        Sample.frame(Sample.event(102, "run.started", run: "y", from: "c")),
        Sample.delta(103, "From Atlas", run: "x"), Sample.delta(104, "From Ivy", run: "y", from: "c"),
      ])
    XCTAssertEqual(both.rows.map(\.text), ["From Atlas", "From Ivy"])
    XCTAssertEqual(both.rows.map(\.speaker?.name), ["Atlas", "Ivy"])
    XCTAssertTrue(both.rows.allSatisfy { $0.writing && $0.named && $0.faced })
    let word = try await engine.events("g", [Sample.delta(105, " now", run: "x")])
    XCTAssertEqual(word.rows.map(\.text), ["From Atlas now"])
    XCTAssertNil(word.order)
    let done = try await engine.events(
      "g",
      [
        Sample.appended(106, [Sample.bot(2, "Atlas is done", run: "x")], run: "x"),
        Sample.frame(Sample.event(107, "run.completed", run: "x")),
      ])
    XCTAssertEqual(done.order, ["e1", "e2", "progress:y"])
    XCTAssertEqual(done.workers.map(\.name), ["Ivy"])
  }

  func testGroupWorking() async throws {
    let one = try await open([by("me", 1, "Go")], runs: [Sample.run("running", id: "x")])
    XCTAssertTrue(one.working && one.typing)
    XCTAssertEqual(one.workers.map(\.name), ["Atlas"])
    let tool = Sample.event(
      101, "thread.progress", ["text": "Reading a file", "activity": true], run: "x")
    let busy = try await engine.events("g", [Sample.frame(tool)])
    XCTAssertEqual(busy.activity, "Reading a file")
    let two = try await engine.events(
      "g", [Sample.frame(Sample.event(102, "run.started", run: "y", from: "c"))])
    XCTAssertEqual(two.workers.map(\.avatar), ["atlas", "ivy"])
    XCTAssertNil(two.activity, "It would not say whose tool it is")
    let writing = try await engine.events("g", [Sample.delta(103, "Words", run: "y", from: "c")])
    XCTAssertTrue(writing.typing, "The line stays while a bot writes")
    let end = try await engine.events(
      "g",
      [
        Sample.frame(Sample.event(104, "computer.takeover.requested", run: "x")),
        Sample.frame(Sample.event(105, "run.completed", run: "y", from: "c")),
      ])
    XCTAssertFalse(end.working || end.typing)
    XCTAssertTrue(end.workers.isEmpty)
  }

  /// The tool one bot uses, as an event of its run.
  func tool(_ seq: Int, _ words: String, run: String, from bot: String) -> String {
    Sample.frame(
      Sample.event(
        seq, "thread.progress", ["text": words, "activity": true], run: run, from: bot))
  }

  func testToolOwner() async throws {
    _ = try await open(
      [by("me", 1, "Go")],
      runs: [Sample.run("running", id: "x"), Sample.run("running", id: "y", from: "c")])
    let left = try await engine.events(
      "g",
      [
        tool(101, "Reading a file", run: "x", from: "b"),
        Sample.frame(Sample.event(102, "computer.takeover.requested", run: "x")),
      ])
    XCTAssertEqual(left.workers.map(\.name), ["Ivy"])
    XCTAssertNil(left.activity, "Atlas was reading, and waits now")
    let own = try await engine.events("g", [tool(103, "Searching", run: "y", from: "c")])
    XCTAssertEqual(own.activity, "Searching")
    let guest = try await engine.events(
      "g",
      [
        Sample.frame(Sample.event(104, "run.started", run: "u", from: "q")),
        tool(105, "Writing a file", run: "u", from: "q"),
      ])
    XCTAssertEqual(guest.workers.map(\.name), ["Ivy"])
    XCTAssertEqual(guest.activity, "Searching", "Not the tool of a bot without a name")
  }

  func testThreeBots() async throws {
    let trio = ["members": Sample.members + [Sample.member("n", "Nova", "punk")]]
    _ = try await open(
      [by("me", 1, "Go")],
      runs: [
        Sample.run("running", id: "x"), Sample.run("running", id: "y", from: "c"),
        Sample.run("running", id: "z", from: "n"),
      ], extra: trio)
    let two = try await engine.events(
      "g", [Sample.delta(101, "One", run: "x"), Sample.delta(102, "Two", run: "y", from: "c")])
    let busy = try await engine.events("g", [tool(103, "Reading a file", run: "z", from: "n")])
    XCTAssertEqual(busy.workers.map(\.name), ["Atlas", "Ivy", "Nova"])
    XCTAssertNil(busy.activity)
    let words = Sample.event(104, "thread.progress", ["text": "Three"], run: "z", from: "n")
    let third = try await engine.events("g", [Sample.frame(words)])
    let live = two.rows + third.rows
    XCTAssertEqual(live.map(\.text), ["One", "Two", "Three"])
    XCTAssertEqual(live.map(\.speaker?.avatar), ["atlas", "ivy", "punk"])
    XCTAssertTrue(live.allSatisfy { $0.named && $0.faced })
    let stranger = try await engine.events("g", [Sample.delta(105, "Four", run: "u", from: "q")])
    XCTAssertEqual(stranger.rows.map(\.speaker?.id), ["q"])
    XCTAssertEqual(stranger.rows.map(\.speaker?.name), ["Launch"], "Until the page names it")

    func fails(_ seq: Int, _ run: String, _ bot: String, _ why: String) async throws -> Change {
      try await engine.events(
        "g", [Sample.frame(Sample.event(seq, "run.failed", ["error": why], run: run, from: bot))])
    }
    let first = try await fails(106, "z", "n", "No model")
    XCTAssertEqual(first.failure, Failed(run: "z", text: "No model"))
    XCTAssertEqual(first.workers.map(\.name), ["Atlas", "Ivy"])
    let second = try await fails(107, "y", "c", "No credit")
    XCTAssertEqual(second.failure, Failed(run: "y", text: "No credit"))
  }

  func testLateNames() async throws {
    let said = [
      by("new", 1, "Hey"), by("you", 2, "Hi"), Sample.bot(3, "Hello", run: "n", from: "n"),
    ]
    let known: [String: Any] = [
      "people": Sample.people + [["userId": "new", "name": "Ada"]],
      "authorBots": [Sample.member("n", "Nova", "punk")],
    ]
    let before: [String: Any] = [
      "people": [["userId": "you", "name": "Former Name"]],
      "authorBots": [Sample.member("n", "Old Nova", "atlas")],
    ]
    func names() async throws -> [String?] {
      try await engine.open("g", Sample.page(said, cursor: 120, extra: known), whole: true)
        .rows.map(\.speaker?.name)
    }
    _ = try await open(said, cursor: 110, extra: before)
    let caught = try await names()
    XCTAssertEqual(caught, ["Ada", "Noor Haddad", "Nova"])
    let late = try await engine.open(
      "g", Sample.page([], cursor: 115, extra: before), whole: true
    ).rows
    XCTAssertEqual(late.map(\.speaker?.name), ["Ada", "Noor Haddad", "Nova"])
    XCTAssertEqual(late.map(\.speaker?.initials), ["A", "NH", nil])
    XCTAssertEqual(late.map(\.speaker?.avatar), [nil, nil, "punk"])
  }

  func testGroupFailure() async throws {
    _ = try await open([by("me", 1, "Go")])
    let failed = try await engine.events(
      "g",
      [
        Sample.frame(Sample.event(101, "run.started", run: "x")),
        Sample.frame(Sample.event(102, "run.started", run: "y", from: "c")),
        Sample.frame(Sample.event(103, "run.failed", ["error": "No model"], run: "x")),
      ])
    XCTAssertEqual(failed.failure, Failed(run: "x", text: "No model"))
    let next = try await engine.events(
      "g", [Sample.frame(Sample.event(104, "run.started", run: "z"))])
    XCTAssertEqual(next.failure?.run, "x")
    XCTAssertEqual(next.workers.map(\.name), ["Ivy", "Atlas"])
  }

  func testGroupAnswer() async throws {
    var cursor = 100
    /// What the field asks for while each of these bots waits on its question.
    func answers(
      _ asking: [(bot: String, person: String)], lead: String? = nil
    ) async throws -> String? {
      _ = try await engine.inbox(
        Sample.list(groups: [Sample.group(["leadBotId": lead as Any? ?? NSNull()])]), me: Sample.me)
      cursor += 1
      let started: [String: Any] = [
        "trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"], "effort": NSNull(),
      ]
      let entries = asking.enumerated().flatMap { index, asked in
        [
          Sample.entry(
            index * 2 + 1, "run.started", started, run: "r\(index)", from: asked.bot),
          Sample.entry(
            index * 2 + 2, "assistant.ask", ["block": ["kind": "ask", "text": "Which city?"]],
            run: "r\(index)", from: asked.bot),
        ]
      }
      let runs = asking.enumerated().map {
        Sample.run("waiting_input", id: "r\($0)", from: $1.bot, for: $1.person)
      }
      let change = try await open(entries, cursor: cursor, runs: runs)
      return change.answering ? change.asker : nil
    }
    let first = try await answers([("b", "me")])
    XCTAssertEqual(first, "Atlas", "The first bot leads unless another was chosen")
    let other = try await answers([("c", "me")])
    XCTAssertNil(other)
    let chosen = try await answers([("c", "me")], lead: "c")
    XCTAssertEqual(chosen, "Ivy")
    let several = try await answers([("c", "me"), ("b", "me")])
    XCTAssertNil(several)
    for person in ["you", "new"] {
      let theirs = try await answers([("b", person)])
      XCTAssertNil(theirs)
    }
  }

  func testGroupChoice() async throws {
    let choice: [String: Any] = [
      "kind": "choice", "question": "What first?",
      "options": [["id": "mail", "letter": "A", "label": "Mail"]],
    ]
    let page = try await open([Sample.bot(1, [choice])])
    let prompt = try XCTUnwrap(page.rows.first?.prompt)
    XCTAssertTrue(prompt.key.isEmpty)
    XCTAssertTrue(prompt.actions.isEmpty)
  }

  @MainActor func testGroupCard() async throws {
    var chat = Sample.chat("g", "Launch")
    chat.members = []
    let question = Sample.entry(
      1, "assistant.ask", ["block": ["kind": "ask", "text": "Where?"]], run: "r")
    let page = try await open([question], runs: [Sample.run("waiting_input", for: "me")])
    let key = try XCTUnwrap(page.rows.first?.prompt?.key)
    _ = try await engine.question(chat,row:"e1",key:key,intent:"typeOther",value:"Paris")
    _ = try await engine.question(chat,row:"e1",key:key,intent:"confirm",value:"")
    let input = "{}"
    let request = try await engine.answer(chat, row: "e1", key: key, input: input, secret: "")
    let body =
      try JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: [String: String]]
    XCTAssertEqual(
      body?["json"], ["groupId": "g", "messageId": "e1", "runId": "r", "answer": "Paris"])
    _ = try await open(
      [question, Sample.entry(2, "card.answered", ["target": "e1", "answer": "Rome"], run: "r")],
      cursor: 101)
    do {
      _ = try await engine.answer(chat, row: "e1", key: key, input: input, secret: "")
      XCTFail("Already answered elsewhere")
    } catch {}
  }

  func testStrangers() async throws {
    _ = try await open([by("me", 1, "Go")])
    let known = try await engine.events("g", [Sample.appended(101, [by("you", 2, "Hi")], run: nil)])
    XCTAssertFalse(known.stale)
    let person = try await engine.events("g", [Sample.appended(102, [by("new", 3, "Hey")], run: nil)])
    XCTAssertTrue(person.stale)
    XCTAssertEqual(person.rows.last?.speaker?.name, "")
    XCTAssertEqual(person.rows.last?.kind, .person)
    let bot = try await engine.events(
      "g", [Sample.appended(103, [Sample.bot(4, "Hello", run: "n", from: "n")], run: "n")])
    XCTAssertTrue(bot.stale)
    // The page names them even when it was read before the last words.
    let named = try await open(
      [by("me", 1, "Go")], cursor: 101,
      extra: [
        "people": Sample.people + [["userId": "new", "name": "Ada"]],
        "authorBots": [Sample.member("n", "Nova", "punk")],
      ])
    XCTAssertEqual(named.rows.map(\.speaker?.name), ["Ada", "Nova"])
    XCTAssertNil(named.order)
  }

  func testOwners() async throws {
    _ = try await open([by("you", 1, "Go")])
    let started: [String: Any] = [
      "trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"], "effort": NSNull(),
    ]
    let entries = [
      Sample.entry(2, "run.started", started, run: "r"),
      Sample.entry(3, "assistant.ask", ["block": ["kind": "ask", "text": "Which city?"]], run: "r"),
    ]
    let asked = try await engine.events(
      "g", [Sample.frame(Sample.event(101, "run.started")), Sample.appended(102, entries)])
    XCTAssertTrue(asked.stale)
    XCTAssertTrue(asked.answering, "Until the page says whose it is")
    let owned = try await open(
      [by("you", 1, "Go")], cursor: 101, runs: [Sample.run("running", for: "you")])
    XCTAssertFalse(owned.answering)

    // The start of the run was missed: the question alone asks for the page.
    _ = try await open([by("you", 1, "Go")], cursor: 102)
    let missed = try await engine.events("g", [Sample.appended(103, entries)])
    XCTAssertTrue(missed.stale)
  }
}

/// A group from the list to its conversation, against a scripted server.
@MainActor final class GroupTests: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  let device = UserDefaults(suiteName: "GroupTests")!
  var session: Session!
  var life: Task<Void, Never>?
  var following = true

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    server.answers["me"] = { Sample.me }
    server.answers["threads/get"] = { Sample.page([Sample.user(1, "Go", extra: ["authorId": "me"])]) }
    list([Sample.group()])
    session = Session(store: store, device: device, transport: server.reply, stream: server.stream)
  }
  override func tearDown() async throws {
    life?.cancel()
    await life?.value
    try store.clear()
    device.removePersistentDomain(forName: "GroupTests")
    session = nil
  }
  func list(_ groups: [[String: Any]]) {
    let answer = Sample.list(groups: groups, sections: [["id": "w", "name": "Work", "icon": "bulb"]])
    server.answers["spaces/list"] = { answer }
  }
  func until(_ what: String, _ done: @escaping () -> Bool, line: UInt = #line) async {
    for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
    XCTAssertTrue(done(), what, line: line)
  }
  /// Lets what was started end.
  func rest() async { try? await Task.sleep(for: .milliseconds(80)) }
  /// Marking the chat read refreshes the list. A refresh asked for meanwhile would join that one, and
  /// miss what the test changes next.
  func settle() async {
    await until("read refresh") { self.server.asked.filter { $0 == "spaces/list" }.count >= 2 }
    await session.refresh()
  }
  func open() async throws -> Conversation {
    await session.refresh()
    let chat = try XCTUnwrap(session.sections?.flatMap(\.rows).first { $0.id == "g" })
    return session.conversation(with: chat)
  }
  func follow(_ talk: Conversation) {
    life = Task {
      await talk.follow { _ in await Task.yield() }
      following = false
    }
  }

  func testGroupList() async throws {
    list([
      Sample.group([
        "unread": true, "muted": true, "sectionId": "w", "preview": "All   set\nfor Monday",
      ]),
      Sample.group(["id": "h", "name": "Pinned one", "pinned": true, "sectionId": "w"]),
      Sample.group(["id": "i", "name": "Loose"]),
    ])
    await session.refresh()
    let sections = try XCTUnwrap(session.sections)
    XCTAssertEqual(sections.map(\.title), ["Pinned", "Work", "Other", "Direct messages"])
    XCTAssertEqual(sections.map { $0.icon != nil }, [false, true, false, true])
    XCTAssertEqual(sections.map { $0.rows.map(\.id) }, [["h"], ["g"], ["i"], ["b", "p"]])
    XCTAssertTrue(sections.dropLast().flatMap(\.rows).allSatisfy(\.isGroup))
    let group = sections[1].rows[0]
    XCTAssertFalse(group.fresh)
    XCTAssertNotNil(ChatRow(chat: group, today: .now).time)
    XCTAssertEqual(
      group.spoken(at: "9:05"), "Launch, notifications silenced, unread, 9:05, All set for Monday")
    XCTAssertEqual(sections[2].rows[0].preview, "No messages yet")
    XCTAssertNil(ChatRow(chat: sections[2].rows[0], today: .now).time)
    await session.fold(sections[1].id)
    XCTAssertEqual(session.sections?[1].news, true)
  }

  func testLeadChanges() async throws {
    let started: [String: Any] = [
      "trigger": ["kind": "direct"], "model": ["provider": "p", "id": "m"], "effort": NSNull(),
    ]
    let asks = Sample.page(
      [
        Sample.entry(1, "run.started", started, run: "r"),
        Sample.entry(2, "assistant.ask", ["block": ["kind": "ask", "text": "Where?"]], run: "r"),
      ], runs: [Sample.run("waiting_input", for: "me")])
    server.answers["threads/get"] = { asks }
    let talk = try await open()
    await talk.load()
    XCTAssertEqual(talk.prompt, "Answer Atlas…")
    list([Sample.group(["leadBotId": "c"])])
    await session.refresh()
    XCTAssertEqual(talk.prompt, "Message Launch")
    list([Sample.group()])
    await session.refresh()
    XCTAssertEqual(talk.prompt, "Answer Atlas…")
    // One the page has not listed yet.
    let nova = Sample.member("n", "Nova", "punk")
    list([Sample.group(["leadBotId": "n", "members": Sample.members + [nova]])])
    await session.refresh()
    XCTAssertEqual(talk.prompt, "Message Launch")
  }

  func testTwins() async throws {
    list([Sample.group(), Sample.group(["name": "Twin"])])
    let talk = try await open()
    await session.refresh()
    XCTAssertEqual(talk.name, "Launch")
  }

  func testGroupCalls() async throws {
    let talk = try await open()
    XCTAssertEqual(talk.prompt, "Message Launch")
    follow(talk)
    await until("read") { self.server.bodies["threads/markRead"] != nil && !self.server.feeds.isEmpty }
    server.feeds.last?.finish()
    await until("again") { self.server.feeds.count == 2 }
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    talk.draft = "Hello"
    await talk.send()
    XCTAssertEqual(talk.draft, "Hello")
    server.answers["threads/send"] = nil
    await talk.send()
    for path in ["threads/get", "stream", "threads/markRead", "threads/send"] {
      for body in try XCTUnwrap(server.bodies[path]) {
        XCTAssertEqual(body["groupId"] as? String, "g", path)
        XCTAssertNil(body["botId"], path)
      }
    }
    let nonces = server.bodies["threads/send"]!.map { $0["clientNonce"] as! String }
    XCTAssertEqual(nonces.count, 2)
    XCTAssertEqual(Set(nonces).count, 1)
    server.feeds.last?.finish(throwing: Failure.unauthorized)
    await until("signed out") { !self.session.signedIn }
  }

  func testGroupHeader() async throws {
    let talk = try await open()
    XCTAssertEqual(talk.chat.members?.map(\.name), ["Atlas", "Ivy"])
    let nova = Sample.member("n", "Nova", "punk")
    list([Sample.group(["name": "Landing", "muted": true, "members": Sample.members + [nova]])])
    await session.refresh()
    XCTAssertEqual(talk.name, "Landing")
    XCTAssertTrue(talk.chat.muted)
    XCTAssertEqual(talk.chat.members?.map(\.avatar), ["atlas", "ivy", "punk"])
  }

  func testNews() async throws {
    let talk = try await open()
    follow(talk)
    let reads = { self.server.asked.filter { $0 == "threads/markRead" }.count }
    await until("opened") { reads() == 1 && !self.server.feeds.isEmpty }
    let mine = Sample.user(2, "And mine", extra: ["authorId": "me"])
    server.say(Sample.appended(101, [mine], run: nil))
    await until("mine") { talk.rows?.count == 2 }
    XCTAssertEqual(talk.arrivals, 0)
    let theirs = Sample.user(3, "Hello all", extra: ["authorId": "you"])
    server.say(Sample.appended(102, [theirs], run: nil))
    await until("theirs") { reads() == 2 }
    XCTAssertEqual(talk.arrivals, 1)
  }

  func testGroupGone() async throws {
    let talk = try await open()
    follow(talk)
    await until("open") { talk.rows?.count == 1 && !self.server.feeds.isEmpty }
    await settle()
    let bot = session.conversation(with: Sample.chat("elsewhere", "Old bot"))
    list([])
    let reads = { self.server.asked.filter { $0 == "threads/get" }.count }
    let asked = reads()
    await session.refresh()
    await until("asked again") { reads() > asked }
    await rest()
    XCTAssertFalse(talk.gone, "The server still shows it")
    server.answers["threads/get"] = { throw URLError(.timedOut) }
    await session.refresh()
    await rest()
    XCTAssertFalse(talk.gone, "No answer is not a refusal")
    server.answers["threads/get"] = { throw Failure.rejected("Resource not found") }
    await session.refresh(again: true)
    await until("gone") { talk.gone }
    XCTAssertFalse(bot.gone, "A bot’s conversation stays, as before")
    server.feeds.last?.finish()
    await until("It stops following") { !self.following }
    XCTAssertEqual(server.feeds.count, 1)

    let last = reads()
    await session.refresh()
    await rest()
    XCTAssertEqual(reads(), last, "Nothing more to ask")

    // Back again, it opens whole.
    list([Sample.group()])
    server.answers["threads/get"] = { Sample.page([Sample.user(1, "Go", extra: ["authorId": "me"])]) }
    let again = try await open()
    XCTAssertFalse(again === talk)
    await again.load()
    XCTAssertEqual(again.rows?.map(\.text), ["Go"])
  }

  func testUnlistedReads() async throws {
    let talk = try await open()
    follow(talk)
    await until("open") { talk.rows?.count == 1 && !self.server.feeds.isEmpty }
    await settle()
    list([])
    let reads = { self.server.asked.filter { $0 == "threads/get" }.count }
    let asked = reads()
    var slow = true
    server.answers["threads/get"] = {
      while slow { try await Task.sleep(for: .milliseconds(5)) }
      return Sample.page([Sample.user(1, "Go", extra: ["authorId": "me"])])
    }
    await session.refresh()
    await until("asked") { reads() > asked }
    await session.refresh()
    await rest()
    XCTAssertEqual(reads(), asked + 1, "One at a time, however slow")
    slow = false
    await rest()
    await session.refresh()
    await rest()
    XCTAssertEqual(reads(), asked + 2, "The next list asks again")

    life?.cancel()
    await life?.value
    await session.refresh()
    await rest()
    XCTAssertEqual(reads(), asked + 2, "Nobody is there to send back to the list")
  }
}
