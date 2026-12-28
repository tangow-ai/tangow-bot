import XCTest

@testable import Tangow

/// Names picked from the `@` list, from the field to the wire.
@MainActor final class Mentioning: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  let device = UserDefaults(suiteName: "mentions." + UUID().uuidString)!
  var session: Session!
  var spaces: [String: Set<String?>] = [:]
  func bot(_ id: String, _ name: String, in space: String) -> [String: Any] {
    ["id": id, "spaceId": space, "name": name, "preview": "", "color": "#C96442"]
  }
  lazy var bots = [bot("b", "Atlas", in: "s"), bot("c", "Ivy", in: "s")]

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    let group = Sample.group(["spaceId": "s"])
    let pair = Sample.group([
      "id": "h", "spaceId": "s", "name": "Ideas", "members": [Sample.member("c", "Ivy", "ivy")],
    ])
    let lab: [String: Any] = [
      "id": "t", "name": "Lab", "bots": [bot("x", "Ito", in: "t")], "groups": [], "botSections": [],
    ]
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { [unowned self] in
      let home: [String: Any] = ["id": "s", "bots": bots, "groups": [group, pair]]
      return Sample.json([
        "json": ["current": home, "spaces": [["id": "s", "name": "Studio", "botSections": []], lab]]
      ])
    }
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
  func pick(_ name: String, id: String? = nil, in talk: Conversation, line: UInt = #line)
    async throws
  {
    let wanted = { (one: Mention) in one.name == name && (id == nil || one.id == id) }
    await until(name, { talk.mentions.options.contains(where: wanted) }, line: line)
    await talk.mentions.choose(
      try XCTUnwrap(talk.mentions.options.first(where: wanted), line: line))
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
        "Everyone in this channel", "Bot", "Bot", "Channel", "Every Monday at 9:00 AM · Atlas",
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

  /// The list that is open takes in what is read after it.
  func testLateSources() async throws {
    let talk = try await open("b")
    await type("@dig", in: talk)
    XCTAssertEqual(talk.mentions.options, [])
    await talk.mentions.stock()
    await until("read") { talk.mentions.options.map(\.name) == ["Digest", "Digest"] }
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
    await until("bold") { talk.mentions.picks.map(\.range) == [NSRange(location: 7, length: 4)] }
    XCTAssertEqual(talk.mentions.options, [])
    await talk.send()
    XCTAssertEqual(sent.first?["text"] as? String, "👋 Ask @Ivy about it")
    XCTAssertEqual(mentions(sent.first), [["kind": "bot", "id": "c"]])
    XCTAssertEqual(talk.mentions.picks.map(\.range), [])
    // Written by hand it is only words, which the server reads by itself.
    await type("@Ivy again", in: talk)
    await talk.send()
    XCTAssertNil(sent.last?["mentions"])
  }

  func testNamesakes() async throws {
    bots.append(bot("e", "Ivy", in: "s"))
    let talk = try await open("g")
    await type("@iv", in: talk)
    try await pick("Ivy", id: "c", in: talk)
    await type("@Ivy and @iv", in: talk)
    try await pick("Ivy", id: "e", in: talk)
    await type("@Ivy and @Ivy or @iv", in: talk)
    try await pick("Ivy", id: "e", in: talk)
    await talk.send()
    XCTAssertEqual(mentions(sent.first), [["kind": "bot", "id": "c"], ["kind": "bot", "id": "e"]])
  }

  func testUnpick() async throws {
    let talk = try await open("g")
    await type("@iv", in: talk)
    try await pick("Ivy", in: talk)
    await type("@Iy ", caret: 2, in: talk)
    XCTAssertEqual(talk.mentions.picks.map(\.range), [])
    await type("@Ivy ", caret: 3, in: talk)
    XCTAssertEqual(talk.mentions.picks.map(\.range), [], "It takes another pick")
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
    await until("still picked") { talk.mentions.picks.map(\.range) == [NSRange(location: 0, length: 4)] }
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

  /// It ran, and only the words did not leave: changing them does not run it again.
  func testRunOnce() async throws {
    let talk = try await open("b")
    await talk.mentions.stock()
    await type("@dig", in: talk)
    try await pick("Digest", id: "db", in: talk)
    await type("@Digest hello", in: talk)
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    await talk.send()
    await type("Now @Digest hello", in: talk)
    server.answers["threads/send"] = {
      talk.write("and more", caret: nil)
      throw URLError(.timedOut)
    }
    await talk.send()
    XCTAssertEqual(talk.draft, "Now @Digest hello\nand more")
    await talk.send()
    var runs: [String?] { server.bodies["routines/testRun"]!.map { $0["clientNonce"] as? String } }
    XCTAssertEqual(sent.map { $0["text"] as? String }, ["hello", "Now hello", "Now hello\nand more"])
    XCTAssertEqual(runs.count, 3)
    XCTAssertEqual(Set(runs).count, 1)
    await type("", in: talk)
    await type("@dig", in: talk)
    try await pick("Digest", id: "db", in: talk)
    await talk.send()
    XCTAssertEqual(Set(runs).count, 2, "Picked again, it runs again")
  }

  /// Words, a name, a routine, a photo, a file and a reply leave together. Whatever fails, all of it
  /// comes back, and the next try repeats nothing that was done.
  func testTogether() async throws {
    for id in ["b", "g"] {
      server.bodies = [:]
      let page = [Sample.user(1, "Go"), Sample.bot(2, "Done")]
      server.answers["threads/get"] = { Sample.snapshot(page) }
      let talk = try await open(id)
      await talk.mentions.stock()
      let reply = try XCTUnwrap(talk.rows?.last?.target)
      talk.answer(reply)
      await type("@dig", in: talk)
      try await pick("Digest", id: "db", in: talk)
      await type("@Digest ask @iv", in: talk)
      try await pick("Ivy", in: talk)
      await talk.attach(Selection(name: "a.png", type: "image/png", bytes: Data([1]), photo: true))
      await talk.attach(Selection(name: "b.txt", type: "text/plain", bytes: Data([2])))
      let leaving = { talk.timeline?.filter { $0.id.hasPrefix("outgoing-") }.map(\.row) ?? [] }
      func back(_ step: String) {
        XCTAssertEqual(talk.draft, "@Digest ask @Ivy ", step)
        XCTAssertEqual(talk.mentions.picks.map(\.mention.id), ["db", "c"], step)
        XCTAssertEqual(talk.pending.map(\.name), ["a.png", "b.txt"], step)
        XCTAssertEqual(talk.reply, reply, step)
        XCTAssertEqual(leaving(), [], step)
      }

      server.answers["routines/testRun"] = {
        XCTAssertEqual(leaving().map(\.text), ["ask @Ivy", "", ""])
        XCTAssertEqual(leaving().map { $0.quote != nil }, [true, false, false])
        throw URLError(.timedOut)
      }
      await talk.send()
      back("routine")
      XCTAssertNil(server.bodies["artifacts/create"])
      server.answers["routines/testRun"] = nil
      server.answers["artifacts/create"] = { [server] in
        if server.bodies["artifacts/create"]!.last!["name"] as? String == "b.txt" {
          throw URLError(.timedOut)
        }
        return #"{"json":{"id":"photo"}}"#
      }
      await talk.send()
      back("upload")
      XCTAssertNil(server.bodies["threads/send"])
      server.answers["artifacts/create"] = { #"{"json":{"id":"file"}}"# }
      server.answers["threads/send"] = { throw URLError(.timedOut) }
      await talk.send()
      back("send")
      await talk.send()
      back("send again")
      XCTAssertEqual(sent[0]["clientNonce"] as? String, sent[1]["clientNonce"] as? String)

      talk.edit(NSRange(location: 0, length: 0), "Please ")
      server.answers["threads/send"] = nil
      server.answers["threads/get"] = {
        Sample.snapshot(
          page + [
            Sample.user(
              3, "",
              extra: [
                "blocks": [
                  Sample.text("Please ask @Ivy"), Sample.image("photo", "a.png"),
                  Sample.file("file", "b.txt", "text/plain"),
                ]
              ])
          ])
      }
      await talk.send()
      XCTAssertEqual(leaving(), [])
      let files = talk.timeline?.flatMap { ($0.row.images ?? []) + ($0.row.files ?? []) }
      XCTAssertEqual(files?.map(\.id), ["photo", "file"])
      XCTAssertEqual([talk.draft, talk.reply?.id, talk.error], ["", nil, nil])
      XCTAssertEqual([talk.pending.count, talk.mentions.picks.count, sent.count], [0, 0, 3])
      XCTAssertNotEqual(sent[1]["clientNonce"] as? String, sent[2]["clientNonce"] as? String)
      let last = try XCTUnwrap(sent.last)
      XCTAssertEqual(last["text"] as? String, "Please ask @Ivy")
      XCTAssertEqual(mentions(last), [["kind": "bot", "id": "c"]])
      XCTAssertEqual(last["artifactIds"] as? [String], ["photo", "file"])
      XCTAssertEqual(last["replyToMessageId"] as? String, reply.id)
      XCTAssertEqual(last[id == "g" ? "groupId" : "botId"] as? String, id)
      XCTAssertEqual(
        server.bodies["artifacts/create"]?.map { $0["name"] as? String },
        ["a.png", "b.txt", "b.txt"])
      let runs = try XCTUnwrap(server.bodies["routines/testRun"])
      XCTAssertEqual(runs.count, 5)
      XCTAssertEqual(Set(runs.map { $0["clientNonce"] as? String }).count, 1)
      server.answers["artifacts/create"] = nil
    }
  }

  /// The routine runs, and the photo leaves without words.
  func testPhotoForARoutine() async throws {
    let talk = try await open("b")
    await talk.mentions.stock()
    await type("@dig", in: talk)
    try await pick("Digest", id: "db", in: talk)
    await talk.attach(Selection(name: "a.png", type: "image/png", bytes: Data([1]), photo: true))
    server.answers["artifacts/create"] = { #"{"json":{"id":"photo"}}"# }
    await talk.send()
    XCTAssertEqual(
      server.asked.suffix(4),
      ["routines/testRun", "artifacts/create", "threads/send", "threads/get"])
    XCTAssertEqual(sent.last?["text"] as? String, "")
    XCTAssertEqual(sent.last?["artifactIds"] as? [String], ["photo"])
    XCTAssertNil(sent.last?["mentions"])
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
