import XCTest

@testable import Tangow

/// Names picked from the `@` list, from the field to the wire.
@MainActor final class Mentioning: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  let device = UserDefaults(suiteName: "mentions." + UUID().uuidString)!
  var session: Session!
  var spaces: [String: Set<String?>] = [:]

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    func bot(_ id: String, _ name: String, in space: String) -> [String: Any] {
      ["id": id, "spaceId": space, "name": name, "preview": "", "color": "#C96442"]
    }
    let group = Sample.group(["spaceId": "s"])
    let pair = Sample.group([
      "id": "h", "spaceId": "s", "name": "Ideas", "members": [Sample.member("c", "Ivy", "ivy")],
    ])
    let home: [String: Any] = [
      "id": "s", "bots": [bot("b", "Atlas", in: "s"), bot("c", "Ivy", in: "s")],
      "groups": [group, pair],
    ]
    let lab: [String: Any] = [
      "id": "t", "name": "Lab", "bots": [bot("x", "Ito", in: "t")], "groups": [], "botSections": [],
    ]
    let list = Sample.json([
      "json": ["current": home, "spaces": [["id": "s", "name": "Studio", "botSections": []], lab]]
    ])
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { list }
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go"), Sample.bot(2, "Done")]) }
    server.answers["routines/list"] = { [server] in
      let bot = server.bodies["routines/list"]!.last!["botId"] as! String
      let routine: (String, String) -> [String: Any] = {
        ["id": $0, "botId": bot, "name": $1, "crons": ["0 9 * * 1"]]
      }
      if bot == "x" { return Sample.json(["json": [routine("lab", "Inventory")]]) }
      return Sample.json(["json": [routine("d\(bot)", "Digest")]])
    }
    server.answers["connections/list"] = {
      Sample.json([
        "json": [
          ["id": "k1", "provider": "mail", "displayName": "Inbox mail", "status": "connected"],
          ["id": "k2", "provider": "old", "displayName": "Old", "status": "revoked"],
        ]
      ])
    }
    server.answers["connections/catalog"] = {
      let item: (String, String, Bool) -> [String: Any] = {
        ["connectorId": "z", "slug": $0, "name": $1, "connected": false, "noAuth": $2]
      }
      return Sample.json([
        "json": [item("MAIL", "Mail", false), item("issues", "Issues", false), item("web", "Web", true)]
      ])
    }
    session = Session(
      store: store, device: device,
      transport: { [unowned self] request in
        let path = String(request.url!.path.dropFirst("/rpc/".count))
        spaces[path, default: []].insert(request.value(forHTTPHeaderField: "x-tangow-space-id"))
        return try await server.reply(request)
      }, stream: server.stream)
  }
  override func tearDown() async throws {
    session = nil
    try store.clear()
  }

  func open(_ id: String) async throws -> Conversation {
    await session.refresh()
    let all = session.pages.flatMap(\.sections).flatMap(\.rows)
    let talk = session.conversation(with: try XCTUnwrap(all.first { $0.id == id }))
    await talk.load()
    return talk
  }
  func until(_ what: String, _ done: @escaping () -> Bool, line: UInt = #line) async {
    for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
    XCTAssertTrue(done(), what, line: line)
  }
  /// Types up to the caret, or to the end.
  func type(_ text: String, caret: Int? = nil, in talk: Conversation) async {
    talk.write(text, caret: caret ?? text.utf16.count)
    try? await Task.sleep(for: .milliseconds(40))
  }
  func pick(_ name: String, in talk: Conversation, line: UInt = #line) async throws {
    await until(name, { talk.mentions.options.contains { $0.name == name } }, line: line)
    await talk.mentions.choose(
      try XCTUnwrap(talk.mentions.options.first { $0.name == name }, line: line))
  }
  var sent: [[String: Any]] { server.bodies["threads/send"] ?? [] }
  func mentions(_ body: [String: Any]?) -> [[String: String]]? {
    body?["mentions"] as? [[String: String]]
  }

  func testOptions() async throws {
    let talk = try await open("g")
    await talk.mentions.stock()
    await type("Hi @", in: talk)
    XCTAssertEqual(
      talk.mentions.options.map(\.name),
      ["everyone", "Atlas", "Ivy", "Ideas", "Digest", "Digest", "Inbox mail", "Issues"])
    XCTAssertEqual(
      talk.mentions.options.map(\.subtitle),
      [
        "Everyone in this group", "Bot", "Bot", "Group", "Every Monday at 9:00 AM · Atlas",
        "Every Monday at 9:00 AM · Ivy", "Connected", "Needs auth",
      ])
    await type("Hi @I", in: talk)
    XCTAssertEqual(talk.mentions.options.map(\.name), ["Ivy", "Ideas", "Inbox mail", "Issues"])
    await type("Hi @I you", in: talk)
    XCTAssertEqual(talk.mentions.options, [])
    await type("Hi @I you", caret: 5, in: talk)
    XCTAssertEqual(talk.mentions.options.count, 4, "The caret came back to the name")
    talk.write("Hi @I you", caret: nil)
    await until("selecting closes the list") { talk.mentions.options.isEmpty }
    await type("me@i", in: talk)
    XCTAssertEqual(talk.mentions.options, [], "An address is no name")
  }

  func testOwnOptions() async throws {
    let talk = try await open("b")
    await type("@", in: talk)
    XCTAssertEqual(
      talk.mentions.options.map(\.name), ["Atlas", "Ivy", "Launch"],
      "Only the groups the bot is in, and nobody to call everyone")
  }

  func testSpace() async throws {
    let talk = try await open("x")
    XCTAssertEqual(session.selected, "s")
    await talk.mentions.stock()
    await type("@i", in: talk)
    XCTAssertEqual(talk.mentions.options.map(\.name), ["Ito", "Inventory", "Inbox mail", "Issues"])
    for path in ["routines/list", "connections/list", "connections/catalog"] {
      XCTAssertEqual(spaces[path], ["t"], path)
    }
  }

  func testUnavailableSources() async throws {
    for path in ["routines/list", "connections/list", "connections/catalog"] {
      server.answers[path] = { throw Failure.server }
    }
    let talk = try await open("b")
    await talk.mentions.stock()
    await type("@", in: talk)
    XCTAssertEqual(talk.mentions.options.map(\.name), ["Atlas", "Ivy", "Launch"])
  }

  func testChoose() async throws {
    let talk = try await open("g")
    await type("👋 Ask @iv about it", caret: 10, in: talk)
    try await pick("Ivy", in: talk)
    XCTAssertEqual(talk.draft, "👋 Ask @Ivy about it")
    XCTAssertEqual(talk.landing?.caret, 12)
    await until("bold") { talk.mentions.names.ranges == [NSRange(location: 7, length: 4)] }
    XCTAssertEqual(talk.mentions.options, [])
    await talk.send()
    XCTAssertEqual(sent.first?["text"] as? String, "👋 Ask @Ivy about it")
    XCTAssertEqual(mentions(sent.first), [["kind": "bot", "id": "c"]])
    XCTAssertEqual(talk.mentions.names.ranges, [])
    // Written by hand it is only words, which the server reads by itself.
    await type("@Ivy again", in: talk)
    await talk.send()
    XCTAssertNil(sent.last?["mentions"])
  }

  func testUnpick() async throws {
    let talk = try await open("g")
    await type("@iv", in: talk)
    try await pick("Ivy", in: talk)
    await type("@Iy ", caret: 2, in: talk)
    XCTAssertEqual(talk.mentions.names.ranges, [])
    await type("@Ivy ", caret: 3, in: talk)
    XCTAssertEqual(talk.mentions.names.ranges, [], "It takes another pick")
    await talk.send()
    XCTAssertNil(sent.last?["mentions"])
  }

  func testRetry() async throws {
    let talk = try await open("g")
    talk.answer(try XCTUnwrap(talk.rows?.last?.target))
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    await type("@iv", in: talk)
    try await pick("Ivy", in: talk)
    await talk.send()
    XCTAssertEqual(talk.draft, "@Ivy ")
    await until("still picked") { talk.mentions.names.ranges == [NSRange(location: 0, length: 4)] }
    // Words written while it left join it with their own names.
    server.answers["threads/send"] = { [unowned self] in
      await type("@at", in: talk)
      try await pick("Atlas", in: talk)
      throw URLError(.timedOut)
    }
    await talk.send()
    XCTAssertEqual(talk.draft, "@Ivy \n@Atlas ")
    server.answers["threads/send"] = nil
    await talk.send()
    XCTAssertEqual(
      mentions(sent.last), [["kind": "bot", "id": "c"], ["kind": "bot", "id": "b"]])
    XCTAssertEqual(sent.prefix(2).map { $0["replyToMessageId"] as? String }, ["e2", "e2"])
    XCTAssertEqual(sent[0]["clientNonce"] as? String, sent[1]["clientNonce"] as? String)
    XCTAssertNotEqual(sent[1]["clientNonce"] as? String, sent[2]["clientNonce"] as? String)
  }

  /// The same words naming someone else are another message.
  func testRetryAnotherName() async throws {
    let talk = try await open("g")
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    await type("@iv", in: talk)
    try await pick("Ivy", in: talk)
    await talk.send()
    await type("@Iv", in: talk)
    await type("@Ivy", in: talk)
    await talk.send()
    XCTAssertEqual(sent.map { $0["text"] as? String }, ["@Ivy", "@Ivy"])
    XCTAssertNotEqual(sent[0]["clientNonce"] as? String, sent[1]["clientNonce"] as? String)
  }

  func testRoutine() async throws {
    let talk = try await open("b")
    await talk.mentions.stock()
    await type("@dig", in: talk)
    try await pick("Digest", in: talk)
    server.answers["routines/testRun"] = { throw URLError(.timedOut) }
    await talk.send()
    XCTAssertEqual(talk.draft, "@Digest ")
    server.answers["routines/testRun"] = nil
    await talk.send()
    XCTAssertEqual(talk.draft, "")
    XCTAssertTrue(sent.isEmpty, "It runs, and says nothing here")
    let runs = try XCTUnwrap(server.bodies["routines/testRun"])
    XCTAssertEqual(runs.map { $0["routineId"] as? String }, ["db", "db"])
    XCTAssertEqual(runs[0]["clientNonce"] as? String, runs[1]["clientNonce"] as? String)
    // With other words it runs first, and they are sent without its name.
    await type("@dig", in: talk)
    try await pick("Digest", in: talk)
    await type("@Digest and tell me", in: talk)
    await talk.send()
    XCTAssertEqual(sent.last?["text"] as? String, "and tell me")
    XCTAssertNil(sent.last?["mentions"])
    XCTAssertEqual(
      server.asked.filter { $0 == "routines/testRun" || $0 == "threads/send" }.suffix(2),
      ["routines/testRun", "threads/send"])
  }

  func testConnector() async throws {
    let talk = try await open("b")
    await talk.mentions.stock()
    await type("Check @inb", in: talk)
    try await pick("Inbox mail", in: talk)
    await type("Check @Inbox mail and @iss", in: talk)
    try await pick("Issues", in: talk)
    await talk.send()
    XCTAssertEqual(
      sent.last?["text"] as? String, "Check and\n\nUse these connectors if relevant: Issues.")
    XCTAssertEqual(mentions(sent.last), [["kind": "connector", "id": "k1"]])
  }
}
