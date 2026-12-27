import SwiftUI
import XCTest

@testable import Tangow

/// Home as the engine describes it and this device folds it.
@MainActor final class HomeTests: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  let device = UserDefaults(suiteName: "HomeTests")!
  var session: Session!
  let work = "s:section:w"

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    server.answers["me"] = { #"{"json":{"name":"Sam de Lee","spaceId":"s"}}"# }
    list()
    session = open()
  }
  override func tearDown() async throws {
    try store.clear()
    device.removePersistentDomain(forName: "HomeTests")
    session = nil
  }
  func open() -> Session {
    Session(store: store, device: device, transport: server.reply, stream: server.stream)
  }
  func list(
    unread: Bool = true, muted: Bool = false, name: String = "Atlas", status: String = "completed"
  ) {
    let work =
      [
        "id": "a", "name": name, "preview": "", "sectionId": "w", "unread": unread,
        "isOwner": true, "notifyOnFinish": !muted, "status": status,
      ] as [String: Any]
    let loose = ["id": "b", "name": "Ivy", "preview": ""]
    let sections = [
      ["id": "w", "name": "Work", "icon": "bulb"],
      ["id": "n", "name": "Newer", "icon": "from-a-newer-server"],
    ]
    let answer = Sample.json([
      "json": [
        "current": ["id": "s", "bots": [work, loose], "groups": []],
        "spaces": [["id": "s", "name": "Studio", "botSections": sections]],
      ]
    ])
    server.answers["spaces/list"] = { answer }
  }
  func section(_ id: String) throws -> ChatSection {
    try XCTUnwrap(session.sections?.first { $0.id == id })
  }

  func testHome() async {
    await session.refresh()
    XCTAssertEqual(session.space, "Studio")
    XCTAssertEqual(session.initials, "SD")
    server.answers["me"] = { #"{"json":{"name":" 🌊  sam lee","spaceId":"s"}}"# }
    await session.refresh()
    XCTAssertEqual(session.initials, "🌊S")
    XCTAssertNil(session.error)
    await session.logout(revoke: false)
    XCTAssertNil(session.space)
    XCTAssertNil(session.initials)
  }

  func testDeviceContext() async {
    let sent = expectation(description: "Home shared its language and time zone")
    server.answers["preferences/update"] = {
      sent.fulfill()
      throw Failure.server
    }
    await session.refresh()
    await fulfillment(of: [sent], timeout: 3)
    await session.refresh()
    XCTAssertNil(session.error)
    let writes = server.bodies["preferences/update"]
    XCTAssertEqual(writes?.count, 1)
    XCTAssertEqual(writes?.first?["locale"] as? String, Language.shared.code)
    XCTAssertEqual(writes?.first?["timezone"] as? String, TimeZone.current.identifier)
  }

  func testSwitchWhileOffline() async {
    let choice = Vault.preference("tangow.uiLocale")
    let saved = choice.value
    let previous = Language.shared.code
    defer {
      Language.shared.activate(previous)
      if let saved { choice.set(saved) } else { try? choice.clear() }
    }
    server.answers["me"] = {
      Sample.json(["json": ["spaceId": "s", "locale": "en", "timezone": TimeZone.current.identifier]])
    }
    let retry = expectation(description: "Home retries the failed change with device context")
    server.answers["preferences/update"] = { [server] in
      if server.bodies["preferences/update"]?.last?["timezone"] != nil { retry.fulfill() }
      throw Failure.server
    }
    await session.refresh()
    XCTAssertEqual(session.sections?.last?.title, "Direct messages")
    await session.choose("fr")
    XCTAssertEqual(session.sections?.last?.title, "Messages directs")
    XCTAssertEqual(session.sections?.last?.rows.first?.preview, "Aucun message pour l'instant")
    await session.refresh()
    await fulfillment(of: [retry], timeout: 3)
    await session.refresh()
    XCTAssertEqual(server.bodies["preferences/update"]?.compactMap { $0["locale"] as? String }, ["fr", "fr"])
  }

  func testSections() async {
    await session.refresh()
    XCTAssertEqual(session.sections?.map(\.title), ["Work", "Newer", "Direct messages"])
    XCTAssertEqual(session.sections?.map(\.icon), ["bulb", "briefcase", "talkie"])
    for section in session.sections ?? [] {
      XCTAssertNotNil(section.object, section.icon ?? "none")
    }
  }

  func testFolds() async throws {
    await session.refresh()
    XCTAssertEqual(try section(work).state, "Expanded")
    XCTAssertFalse(try section(work).news)

    await session.fold(work)
    XCTAssertTrue(try section(work).folded)
    XCTAssertEqual(try section(work).rows, [])
    XCTAssertEqual(session.sections?.last?.rows.map(\.id), ["b"], "The others stay open")
    XCTAssertEqual(try section(work).state, "Collapsed, unread")

    // Silenced it still counts; read it no longer does.
    list(muted: true)
    await session.refresh()
    XCTAssertTrue(try section(work).news)
    list(unread: false)
    await session.refresh()
    XCTAssertFalse(try section(work).news)
    XCTAssertEqual(try section(work).state, "Collapsed")

    await session.logout(revoke: false)
    try store.replace(Credential(origin: try origin("localhost"), token: "again"))
    session = open()
    await session.refresh()
    XCTAssertTrue(try section(work).folded, "Kept on the device")

    await session.fold(work)
    XCTAssertEqual(try section(work).rows.map(\.id), ["a"])
  }

  func testFoldedConversation() async throws {
    await session.refresh()
    let held = session.conversation(with: try XCTUnwrap(section(work).rows.first))
    await session.fold(work)
    list(muted: true, name: "Atlas the second", status: "running")
    await session.refresh()
    XCTAssertEqual(try section(work).rows, [])
    XCTAssertEqual(held.name, "Atlas the second")
    XCTAssertTrue(held.chat.muted)
    XCTAssertTrue(held.chat.working)
  }

  func testFoldWhileLoading() async throws {
    await session.refresh()
    let answer = server.answers["spaces/list"]!
    server.answers["spaces/list"] = { [unowned self] in
      await session.fold(work)
      return try await answer()
    }
    await session.refresh()
    XCTAssertTrue(try section(work).folded)
    XCTAssertEqual(try section(work).rows, [])
  }

  func testStill() async throws {
    await session.refresh()
    var redrawn = false
    withObservationTracking {
      _ = (session.sections, session.primary, session.space, session.initials, session.error)
    } onChange: {
      redrawn = true
    }
    await session.refresh()
    XCTAssertFalse(redrawn)
    list(unread: false)
    await session.refresh()
    XCTAssertTrue(redrawn)
  }
}

extension HomeTests {
  private func spaces(_ name: String = "Team", viewer: String = "viewer") {
    server.answers["me"] = {
      Sample.json(["json": ["userId": viewer, "spaceId": "s", "primaryBotId": "p",
        "timezone": TimeZone.current.identifier, "locale": Language.shared.code]])
    }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"Studio","botSections":[]},{"id":"t","name":"\#(name)","bots":[{"id":"p","name":"Main","preview":""},{"id":"a","name":"Notes","preview":"","unread":true,"sectionId":"w"}],"groups":[],"botSections":[{"id":"w","name":"Work"}]}]}}"#
    }
  }

  func testSpaces() async throws {
    spaces()
    await session.refresh()
    XCTAssertEqual(session.pages.map(\.unread), [false, true])
    XCTAssertEqual(session.sections, [])
    let talk = session.conversation(with: try XCTUnwrap(session.primary))
    XCTAssertEqual(talk.chat.spaceId, "t")
    session.select("t")
    XCTAssertEqual(server.asked, ["me", "spaces/list"])
    XCTAssertEqual(session.sections?.flatMap(\.rows).map(\.id), ["a"])
    await session.fold("t:section:w")
    session.select("s")
    session.select("t")
    XCTAssertTrue(try section("t:section:w").folded)
    spaces("Renamed")
    await session.refresh()
    XCTAssertEqual(session.space, "Renamed")
    let next = open()
    await next.refresh()
    XCTAssertEqual(next.selected, "t")
    spaces(viewer: "other")
    let other = open()
    await other.refresh()
    XCTAssertEqual(other.selected, "s")
    other.select("t")
    XCTAssertEqual(other.sections?.flatMap(\.rows).map(\.id), ["a"])
    spaces()
    list()
    await session.refresh()
    XCTAssertEqual(session.selected, "s")
    XCTAssertTrue(talk.gone)
    spaces()
    await session.refresh()
    XCTAssertEqual(session.selected, "s")
  }

  func testRouting() async throws {
    spaces()
    var expected: String?
    var requests = 0
    func record(_ request: URLRequest) {
      requests += 1
      XCTAssertEqual(
        request.value(forHTTPHeaderField: "x-tangow-space-id"), expected, request.url!.path)
    }
    session = Session(
      store: store, device: device,
      transport: { [server] request in
        record(request)
        return try await server.reply(request)
      },
      stream: { [server] request in
        record(request)
        return server.stream(request)
      })
    await session.refresh()
    let chat = try XCTUnwrap(session.primary)
    let hits = try await session.engine?.results(
      #"{"json":{"hits":[{"kind":"conversation","title":"Notes","snippet":"","botId":"a"}]}}"#)
    let match = try XCTUnwrap(hits?.first?.chat)
    XCTAssertEqual(match.spaceId, "t")
    let talk = session.conversation(with: match)
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go")]) }
    expected = "t"
    await talk.load()
    let goal = try XCTUnwrap(talk.rows?.first?.target)
    talk.answer(goal)
    talk.draft = "A note"
    await talk.send()
    await talk.react("👍", to: goal)
    XCTAssertEqual(server.bodies["threads/react"]?.count, 1)
    let settings = SettingsModel(session)
    try await session.listen(to: chat) { _, _ in }
    expected = "s"
    try await session.ask({ try await $0.setting("me", "", false) }, then: { _, _ in })
    session.select("t")
    expected = "t"
    await session.refresh()
    server.answers["search/query"] = { [unowned self] in
      session.select("s")
      return "{}"
    }
    do {
      try await session.ask(
        { try await $0.search("test") }, then: { _, _ in XCTFail("Stale result") })
      XCTFail("Expected cancellation")
    } catch is CancellationError {}
    expected = "s"
    server.answers["me"] = { [unowned self] in
      await session.logout(revoke: false)
      return "{}"
    }
    do {
      try await session.ask(
        { try await $0.setting("me", "", false) }, then: { _, _ in XCTFail("Stale profile") })
      XCTFail("Expected cancellation")
    } catch is CancellationError {}
    XCTAssertTrue(session.pages.isEmpty)
    try store.replace(Credential(origin: try origin("localhost"), token: "next"))
    session.restore()
    expected = nil
    spaces(viewer: "next")
    await session.refresh()
    let count = requests
    await talk.load()
    await settings.save(true)
    XCTAssertEqual(requests, count)
  }
}

extension HomeTests {
  func testPortrait() {
    XCTAssertEqual(
      Bundle.main.object(forInfoDictionaryKey: "UISupportedInterfaceOrientations") as? [String],
      ["UIInterfaceOrientationPortrait"])
  }
  func testSwitchWhilePolling() async throws {
    spaces()
    await session.refresh()
    let old = SettingsModel(session)
    server.answers["search/query"] = { #"{"json":{"hits":[]}}"# }
    session.search.edit("Notes", in: session)
    await session.search.task?.value
    let me = server.answers["me"]!
    server.asked = []
    server.answers["me"] = { [unowned self] in
      session.select("t")
      return try await me()
    }
    await session.refresh()
    XCTAssertEqual(server.asked.filter { $0 != "search/query" }, ["me", "me", "spaces/list"])
    await session.search.task?.value
    XCTAssertEqual(session.search.query, "Notes")
    XCTAssertTrue(server.asked.contains("search/query"))
    await old.save(true)
    XCTAssertFalse(server.asked.contains("autoReview/set"))
  }
  func testSnapshots() async throws {
    spaces()
    let raw = try await server.answers["spaces/list"]!()
    server.answers["spaces/list"] = {
      raw.replacingOccurrences(of: #""name":"Main""#, with: #""name":"Main","unread":true"#)
        .replacingOccurrences(
          of: #""unread":true,"sectionId""#, with: #""notifyOnFinish":false,"sectionId""#)
    }
    await session.refresh()
    XCTAssertEqual(session.pages.map(\.unread), [false, false])
    session.select("t")
    XCTAssertEqual(session.sections?.flatMap(\.rows).first?.muted, true)
    try store.clear()
    try store.save(Credential(origin: try origin("example.invalid"), token: "fixture"))
    let other = open()
    await other.refresh()
    XCTAssertEqual(other.selected, "s")
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"u","name":"Other","bots":[],"groups":[],"botSections":[]},{"id":"s","name":"Studio","botSections":[]}]}}"#
    }
    await session.refresh()
    XCTAssertEqual(session.selected, "s")
  }
  func testLostSpace() async throws {
    spaces()
    await session.refresh()
    let chat = try XCTUnwrap(session.primary)
    server.answers["threads/get"] = { [unowned self] in
      list()
      await session.refresh()
      return Sample.snapshot([Sample.user(1, "Late")])
    }
    do {
      try await session.ask(
        for: chat, { try await $0.read(chat) }, then: { _, _ in XCTFail("Accepted late chat") })
      XCTFail("Expected cancellation")
    } catch is CancellationError {}
    do {
      try await session.listen(to: chat) { _, _ in XCTFail("Opened a removed space") }
    } catch is CancellationError {}
    XCTAssertTrue(server.feeds.isEmpty)
  }
}
extension HomeTests {
  func testRemoteGroup() async throws {
    spaces()
    let raw = Sample.json([
      "json": [
        "current": ["id": "s", "bots": [], "groups": []],
        "spaces": [
          ["id": "s", "name": "Studio", "botSections": []],
          ["id": "t", "name": "Team", "botSections": [], "bots": [], "groups": [Sample.group()]],
        ],
      ]
    ])
    server.answers["spaces/list"] = { raw }
    server.answers["threads/get"] = {
      Sample.page([], runs: [Sample.run("running", from: "c")])
    }
    server.answers["threads/messages"] = { Sample.page([Sample.user(9, "Match")]) }
    session = Session(
      store: store, device: device,
      transport: { [server] request in
        if request.url?.path.hasPrefix("/rpc/threads/") == true || request.url?.path == "/rpc/artifacts/create" {
          XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "t")
        }
        return try await server.reply(request)
      })
    await session.refresh()
    let group = try XCTUnwrap(session.pages.last?.sections.flatMap(\.rows).first)
    let talk = session.conversation(with: group)
    await talk.load()
    await talk.locate("e9")
    XCTAssertEqual(talk.rows?.first?.text, "Match")
    XCTAssertEqual(server.bodies["threads/messages"]?.last?["groupId"] as? String, group.id)
    await talk.stop()
    let stop = try XCTUnwrap(server.bodies["threads/stop"]?.last)
    XCTAssertEqual(stop["groupId"] as? String, group.id)
    XCTAssertNil(stop["botId"])
    let goal = try XCTUnwrap(talk.rows?.first?.target)
    talk.answer(goal)
    server.answers["artifacts/create"] = { #"{"json":{"id":"agenda"}}"# }
    await talk.attach(Selection(name: "plan.txt", type: "text/plain", bytes: Data("Plan".utf8)))
    talk.draft = "@Ivy hello"
    await talk.send()
    let upload = try XCTUnwrap(server.bodies["artifacts/create"]?.last)
    XCTAssertEqual(upload["groupId"] as? String, group.id)
    XCTAssertNil(upload["botId"])
    let sent = try XCTUnwrap(server.bodies["threads/send"]?.last)
    XCTAssertEqual(
      Set(sent.keys), ["groupId", "text", "clientNonce", "replyToMessageId", "replyQuote", "artifactIds"])
    XCTAssertEqual(sent["artifactIds"] as? [String], ["agenda"])
    XCTAssertEqual(sent["text"] as? String, "@Ivy hello", "The words say who answers")
    XCTAssertEqual(sent["replyToMessageId"] as? String, "e9")
    await talk.react("👍", to: goal)
    let react = try XCTUnwrap(server.bodies["threads/react"]?.last)
    XCTAssertEqual(Set(react.keys), ["groupId", "messageId", "reaction", "clientNonce"])
  }
}

extension HomeTests {
  func testWaitingAcrossSpacesAndRetry() async throws {
    func pending(_ id: String, _ minute: Double) -> [String: Any] {
      [
        "entryId": id, "runId": "run-" + id, "botId": "a", "botName": "Atlas",
        "createdAt": Sample.at(minute),
        "card": [
          "kind": "ask", "text": "Publish?",
          "approvalEffectId": id,
          "actions": ["allow", "always", "deny"].map { ["id": $0, "label": $0] },
        ] as [String: Any],
      ]
    }
    let bot: [String: Any] = [
      "id": "a", "name": "Atlas", "preview": "", "isOwner": false, "notifyOnFinish": true,
    ]
    var unknown = pending("unknown", 4)
    unknown["card"] =
      [
        "kind": "ask", "text": "Open", "channel": "app", "approvalEffectId": "connection",
        "actions": [["id": "allow", "label": "Allow"], ["id": "deny", "label": "Deny"]],
      ] as [String: Any]
    let spaces: [[String: Any]] = [
      ["id": "s", "name": "Studio", "botSections": []],
      [
        "id": "other", "name": "Away", "bots": [bot], "groups": [], "botSections": [],
        "pending": [unknown, pending("later", 3), pending("first", 1)],
      ],
    ]
    let list = Sample.json([
      "json": [
        "current": ["id": "s", "bots": [], "groups": []] as [String: Any], "spaces": spaces,
      ]
    ])
    server.answers["spaces/list"] = { list }
    await session.refresh()
    XCTAssertEqual(session.turns.map(\.entryId), ["first", "later", "unknown"])
    XCTAssertNil(session.turns.last?.prompt)
    let item = try XCTUnwrap(session.turns.first)
    XCTAssertEqual(item.chat.spaceId, "other")
    XCTAssertEqual(item.chat.canMute, false)
    let card = try XCTUnwrap(session.conversation(with: item.chat).card(item))
    XCTAssertEqual(card.prompt.kind, "approval")
    server.answers["threads/answer"] = { throw Failure.rejected("Try later") }
    let failed = await card.send("allow")
    XCTAssertFalse(failed)
    XCTAssertEqual(card.error, "Try later")
    XCTAssertEqual(server.asked.filter { $0 == "spaces/list" }.count, 2)
    server.answers["threads/answer"] = nil
    let ok = await card.send("allow")
    XCTAssertTrue(ok)
    let twice = await card.send("allow")
    XCTAssertFalse(twice)
    let calls = try XCTUnwrap(server.bodies["threads/answer"])
    XCTAssertEqual(calls.count, 2)
    XCTAssertEqual(calls.last?["messageId"] as? String, "first")
    XCTAssertEqual(calls.last?["runId"] as? String, "run-first")
    XCTAssertEqual(session.selected, "s")
    try await Task.sleep(for: .milliseconds(500))
    XCTAssertEqual(session.receipts[item.id]?.checked, true)
    try await Task.sleep(for: .seconds(1))
    await session.refresh()
    XCTAssertEqual(session.turns.map(\.entryId), ["later", "unknown"])
    await session.logout(revoke: false)
    XCTAssertTrue(session.turns.isEmpty)
  }

  func testRefusedSilence() async throws {
    await session.refresh()
    let chat = try XCTUnwrap(try section(work).rows.first)
    server.answers["bots/update"] = { [unowned self] in
      XCTAssertTrue(try self.section(self.work).rows.first?.muted == true)
      throw Failure.rejected("No")
    }
    await session.organize(chat, pin: true)
    XCTAssertNil(server.bodies["bots/update"])
    await session.organize(chat, pin: false)
    XCTAssertEqual(server.bodies["bots/update"]?.first?["notifyOnFinish"] as? Bool, false)
    XCTAssertEqual(try section(work).rows.first?.muted, false)
    XCTAssertNil(session.error)
    await session.refresh()
    XCTAssertEqual(session.updateError, "No")
  }
}

extension HomeTests {
  func testGroupMenuMovesOnlyThatGroup() async throws {
    let second = Sample.group(["id": "second"])
    var following: Task<Void, Never>?
    server.answers["spaces/list"] = { Sample.list(groups: [Sample.group(), second]) }
    await session.refresh()
    let chat = try XCTUnwrap(session.sections?.flatMap(\.rows).first { $0.id == "second" })
    server.answers["groups/update"] = { [unowned self] in
      XCTAssertEqual(
        self.session.sections?.first { $0.title == "Pinned" }?.rows.map(\.id), ["second"])
      self.server.answers["groups/update"] = { [unowned self] in
        self.server.answers["spaces/list"] = {
          Sample.list(groups: [Sample.group(), Sample.group(["id": "second", "muted": true])])
        }
        return #"{"json":{"ok":true}}"#
      }
      following = Task { await self.session.organize(chat, pin: false) }
      await Task.yield()
      throw Failure.rejected("No")
    }
    await session.organize(chat, pin: true)
    await following?.value
    XCTAssertEqual(server.bodies["groups/update"]?.last?["muted"] as? Bool, true)
    XCTAssertEqual(session.sections?.flatMap(\.rows).first { $0.id == "second" }?.muted, true)
    XCTAssertNil(session.sections?.first { $0.title == "Pinned" })
    let request = try XCTUnwrap(server.bodies["groups/update"]?.first)
    XCTAssertEqual(request["groupId"] as? String, "second")
    XCTAssertEqual(request["pinned"] as? Bool, true)
    var pinned = chat
    pinned.pinned = true
    await session.organize(pinned, pin: true)
    XCTAssertEqual(server.bodies["groups/update"]?.last?["pinned"] as? Bool, false)
  }
}

extension HomeTests {
  func testAnswerHereSettlesAnOpenQuestion() async throws {
    let question = ["kind": "ask", "text": "Which city?"]
    let item: [String: Any] = [
      "entryId": "e2", "runId": "r", "botId": "b", "botName": "Ivy",
      "createdAt": Sample.at(2), "card": question,
    ]
    let space: [String: Any] = [
      "id": "s", "name": "Personal", "botSections": [], "pending": [item],
      "bots": [["id": "b", "name": "Ivy", "preview": ""]], "groups": [],
    ]
    let list = Sample.json(["json": ["current": space, "spaces": [space]]])
    server.answers["spaces/list"] = { list }
    await session.refresh()
    let turn = try XCTUnwrap(session.turns.first)
    let talk = session.conversation(with: turn.chat)
    let history = [
      Sample.user(1, "Go"), Sample.entry(2, "assistant.ask", ["block": question], run: "r"),
    ]
    server.answers["threads/get"] = { Sample.snapshot(history, run: Sample.run("waiting_input")) }
    await talk.load()
    let live = try XCTUnwrap(talk.live?.last?.decision)
    let card = try XCTUnwrap(talk.card(turn))
    let settled = Sample.snapshot(
      history + [Sample.entry(3, "card.answered", ["target": "e2", "answer": "Rome"])], cursor: 101)
    server.answers["threads/answer"] = { [server] in
      server.answers["threads/get"] = { settled }
      return #"{"json":{"ok":true}}"#
    }
    await card.intent("typeOther", "Rome")
    await card.intent("confirm")
    XCTAssertEqual(server.bodies["threads/answer"]?.first?["answer"] as? String, "Rome")
    XCTAssertNil(talk.live?.first { $0.id == "e2" }?.decision)
    await live.intent("confirm")
    XCTAssertEqual(server.bodies["threads/answer"]?.count, 1)
  }
}

extension HomeTests {
  func testChatAnswerAheadOfInbox() async throws {
    let question = ["kind": "ask", "text": "Which city?"]
    let bot = ["id": "b", "name": "Ivy", "preview": ""]
    let space: [String: Any] = [
      "id": "s", "name": "Personal", "bots": [bot], "groups": [], "botSections": [],
    ]
    let list = Sample.json(["json": ["current": space, "spaces": [space]]])
    server.answers["spaces/list"] = { list }
    await session.refresh()
    let talk = session.conversation(with: try XCTUnwrap(session.sections?.flatMap(\.rows).first))
    let entries = [
      Sample.user(1, "Go"), Sample.entry(2, "assistant.ask", ["block": question], run: "r"),
    ]
    server.answers["threads/get"] = { Sample.snapshot(entries, run: Sample.run("waiting_input")) }
    await talk.load()
    let card = try XCTUnwrap(talk.live?.last?.decision)
    await card.intent("typeOther", "Rome")
    await card.intent("confirm")
    let pending: [String: Any] = [
      "entryId": "e2", "runId": "r", "botId": "b", "botName": "Ivy", "createdAt": Sample.at(2),
      "card": question,
    ]
    let stale = space.merging(["pending": [pending]]) { _, new in new }
    server.answers["spaces/list"] = {
      Sample.json(["json": ["current": space, "spaces": [stale]]])
    }
    await session.refresh()
    XCTAssertFalse(session.hasTurns)
  }
}

extension HomeTests {
  func testEditedAndProtectedReceipts() async throws {
    let draft: [String: Any] = [
      "kind": "ask", "text": "Send?", "approvalEffectId": "mail",
      "actions": ["allow", "deny"].map { ["id": $0, "label": $0] },
      "draft": [
        "app": ["name": "Mail", "logo": NSNull()], "body": "Original",
        "recipients": [["role": "to", "address": "team@example.invalid"]],
      ] as [String: Any],
    ]
    let secret = ["kind": "ask", "text": "Save?", "input": "secret", "purpose": "code"]
    let cards = [draft, secret].enumerated().map { n, card -> [String: Any] in
      [
        "botId": "b", "botName": "Ivy", "entryId": "e\(n)", "runId": "r",
        "createdAt": Sample.at(Double(n)), "card": card,
      ]
    }
    let space: [String: Any] = [
      "id": "s", "name": "Personal", "botSections": [],
      "bots": [["id": "b", "name": "Ivy", "preview": ""]], "groups": [], "pending": cards,
    ]
    let list = Sample.json(["json": ["current": space, "spaces": [space]]])
    server.answers["spaces/list"] = { list }
    await session.refresh()
    let mail = try XCTUnwrap(session.turns.first)
    let code = try XCTUnwrap(session.turns.last)
    let talk = session.conversation(with: mail.chat)
    let edit = try XCTUnwrap(talk.card(mail))
    edit.fields["text"] = "Edited"
    await edit.send("allow")
    let protected = try XCTUnwrap(talk.card(code))
    await protected.send("", secret: "sample")
    try await Task.sleep(for: .milliseconds(100))
    XCTAssertEqual(session.receipts[mail.id]?.fields.first { $0.id == "text" }?.value, "Edited")
    XCTAssertEqual(session.receipts[code.id]?.status, "Saved")
    XCTAssertFalse(String(describing: session.receipts[code.id]).contains("sample"))
  }
}

extension HomeTests {
  func testCombinedHome() async throws {
    server.answers["me"] = { #"{"json":{"userId":"viewer","spaceId":"s"}}"# }
    await session.refresh()
    XCTAssertEqual(session.homePages.count, 1)
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"z","name":"Two","bots":[{"id":"c","name":"Chat","preview":"","unread":true}],"groups":[],"botSections":[]}]}}"#
    }
    await session.refresh()
    session.chooseHome("view:all-spaces")
    await session.fold("space:z")
    session = open()
    await session.refresh()
    XCTAssertEqual(session.homeID, "view:all-spaces")
    XCTAssertEqual(session.selected, "s")
    XCTAssertTrue(try XCTUnwrap(session.pages.last).foldNews)
    session.remember(try XCTUnwrap(session.roster["c"]), fromHome: true)
    XCTAssertEqual(session.selected, "z")
    XCTAssertEqual(session.lastBotID, "c")
    XCTAssertEqual(session.homeID, "view:all-spaces")
    session.chooseHome("z")
    XCTAssertEqual(session.homeID, "z")
    list()
    await session.refresh()
    XCTAssertEqual(session.homePages.count, 1)
  }

  func testRefusedFiling() async throws {
    await session.refresh()
    server.answers["bots/update"] = { [self] in
      XCTAssertEqual(try section("s:section:n").rows.map(\.id), ["a"])
      throw Failure.rejected("Section removed")
    }
    await session.filing.submit(["botId": "a", "sectionId": "n"], space: "s", session: session)
    XCTAssertEqual(try section(work).rows.map(\.id), ["a"])
    XCTAssertEqual(session.filing.errors["s"]?["a"]?.message, "Section removed")
    let draft = session.filing.editor("s", chat: session.roster["a"])
    await draft.load(session)
    draft.name = "Review"
    _ = await draft.save(session)
    XCTAssertNil(session.filing.errors["s"]?["a"])
  }
}

extension HomeTests {
  func testOrderAndHiddenDirect() async throws {
    let sections = (0..<30).map { ["id": "n\($0)", "name": "Section \($0)"] }
    let bots = (0..<200).map { ["id": "b\($0)", "name": "Chat \($0)", "preview": ""] }
    func snapshot(_ names: [[String: String]], _ chats: [[String: String]]) -> String {
      Sample.json([
        "json": [
          "current": ["id": "s", "groups": [], "bots": chats] as [String: Any],
          "spaces": [
            [
              "id": "s", "name": "One", "botSections": names,
              "directMessages": ["hidden": true, "position": 0] as [String: Any],
            ] as [String: Any]
          ],
        ] as [String: Any]
      ])
    }
    let original = snapshot(sections, bots)
    server.answers["spaces/list"] = { original }
    await session.refresh()
    let page = try XCTUnwrap(session.pages.first)
    XCTAssertEqual(page.sections.count, 30)
    XCTAssertEqual(page.layout.count, 231)
    let engine = try XCTUnwrap(session.engine)
    let fields = try await engine.drop(page.layout, from: 0, to: 202)
    let order = try XCTUnwrap(fields)
    let incoming = snapshot(sections, Array(bots.reversed()))
    server.answers["spaces/list"] = { incoming }
    await session.refresh()
    await session.filing.submit(order, space: "s", session: session)
    let write = try XCTUnwrap(server.bodies["botSections/reorder"]?.first)
    XCTAssertEqual(write["sectionIds"] as? [String], sections.compactMap { $0["id"] })
    XCTAssertEqual(write["directMessagesAt"] as? Int, 1)
    let saved = incoming.replacingOccurrences(of: #""position":0"#, with: #""position":1"#)
    server.answers["spaces/list"] = { saved }
    let acknowledged = await session.filing.submit(order, space: "s", session: session)
    XCTAssertTrue(acknowledged)
    XCTAssertEqual(server.bodies["botSections/reorder"]?.count, 1)
    let removed = snapshot(Array(sections.dropFirst()), bots)
    server.answers["spaces/list"] = { removed }
    await session.filing.submit(order, space: "s", session: session)
    XCTAssertEqual(server.bodies["botSections/reorder"]?.count, 1)
    let failure = try XCTUnwrap(session.filing.errors["s"]?[order["row"]!])
    XCTAssertFalse(failure.retryable)
  }

  func testSectionDraftAfterLostReply() async throws {
    await session.refresh()
    let chat = try XCTUnwrap(session.roster["a"])
    let draft = session.filing.editor("s", chat: chat)
    await draft.load(session)
    draft.name = "  Notes "
    draft.icon = "book"
    server.answers["botSections/create"] = { [server] in
      server.answers["spaces/list"] = {
        #"{"json":{"current":{"id":"s","bots":[{"id":"a","name":"Atlas","preview":"","sectionId":"x"}],"groups":[]},"spaces":[{"id":"s","name":"Studio","botSections":[{"id":"x","name":"Notes","icon":"book"}]}]}}"#
      }
      throw URLError(.timedOut)
    }
    let saved = await draft.save(session)
    XCTAssertTrue(saved)
    XCTAssertEqual(server.bodies["botSections/create"]?.first?["botId"] as? String, "a")
    XCTAssertEqual(server.bodies["botSections/create"]?.first?["name"] as? String, "Notes")
    await session.refresh(again: true)
    let edit = session.filing.editor("s", section: "x")
    server.answers["botSections/list"] = {
      #"{"json":[{"id":"x","name":"Recently changed","icon":"book"}]}"#
    }
    await edit.load(session)
    XCTAssertEqual(edit.name, "Recently changed")
    server.answers["botSections/remove"] = { [server] in
      server.answers["spaces/list"] = {
        #"{"json":{"current":{"id":"s","bots":[{"id":"a","name":"Atlas","preview":""}],"groups":[]},"spaces":[{"id":"s","name":"Studio","botSections":[]}]}}"#
      }
      return #"{"json":{"ok":true}}"#
    }
    let deleted = await edit.save(session, remove: true)
    XCTAssertTrue(deleted)
    await session.refresh(again: true)
    XCTAssertEqual(session.sections?.first?.title, "Direct messages")
    XCTAssertEqual(session.sections?.first?.rows.first?.id, "a")
    XCTAssertFalse(session.pages[0].named.contains { $0.id == "x" })
  }

  func testQueuedFiling() async throws {
    await session.refresh()
    let first = expectation(description: "First move reached server")
    var resume: CheckedContinuation<Void, Never>?
    server.answers["bots/update"] = { [server] in
      if server.bodies["bots/update"]?.count == 1 {
        await withCheckedContinuation {
          resume = $0
          first.fulfill()
        }
        throw Failure.rejected("Old refusal")
      }
      server.answers["spaces/list"] = {
        #"{"json":{"current":{"id":"s","bots":[{"id":"a","name":"Atlas","preview":""}],"groups":[]},"spaces":[{"id":"s","name":"Studio","botSections":[{"id":"w","name":"Work"},{"id":"n","name":"Newer"}]}]}}"#
      }
      throw URLError(.timedOut)
    }
    let one = Task {
      await session.filing.submit(["botId": "a", "sectionId": "n"], space: "s", session: session)
    }
    await fulfillment(of: [first], timeout: 3)
    let two = Task {
      await session.filing.submit(["botId": "a", "sectionId": ""], space: "s", session: session)
    }
    let deadline = ContinuousClock.now.advanced(by: .seconds(3))
    while session.sections?.last?.rows.first?.id != "a" && ContinuousClock.now < deadline {
      await Task.yield()
    }
    XCTAssertEqual(session.sections?.last?.rows.first?.id, "a")
    await session.refresh()
    XCTAssertEqual(session.sections?.last?.rows.first?.id, "a")
    XCTAssertEqual(server.bodies["bots/update"]?.count, 1)
    resume?.resume()
    _ = await one.value
    let saved = await two.value
    XCTAssertTrue(saved)
    XCTAssertNil(session.filing.errors["s"]?["a"])
    XCTAssertTrue(server.bodies["bots/update"]?.last?["sectionId"] is NSNull)
  }

  func testFilingAfterSwitchAndLogout() async throws {
    spaces()
    await session.refresh()
    session.select("t")
    server.answers["bots/update"] = { [self] in
      session.select("s")
      throw Failure.rejected("Moved elsewhere")
    }
    await session.filing.submit(["botId": "a", "sectionId": ""], space: "t", session: session)
    XCTAssertEqual(session.selected, "s")
    XCTAssertEqual(session.filing.errors["t"]?["a"]?.message, "Moved elsewhere")
    server.answers["bots/update"] = { [self] in
      await session.logout(revoke: false)
      throw Failure.rejected("Signed out")
    }
    await session.filing.submit(["botId": "a", "sectionId": ""], space: "t", session: session)
    XCTAssertFalse(session.signedIn)
    XCTAssertTrue(session.filing.errors.isEmpty)
  }
}

extension HomeTests {
  func testRefreshStartedBeforeFiling() async throws {
    await session.refresh()
    let old = try await server.answers["spaces/list"]!()
    let reading = expectation(description: "Old Home snapshot in flight")
    var release: CheckedContinuation<Void, Never>?
    server.answers["spaces/list"] = { [server] in
      server.answers["spaces/list"] = { throw Failure.server }
      await withCheckedContinuation {
        release = $0
        reading.fulfill()
      }
      return old
    }
    let refresh = Task { await session.refresh() }
    await fulfillment(of: [reading], timeout: 3)
    await session.filing.submit(["botId": "a", "sectionId": "n"], space: "s", session: session)
    release?.resume()
    await refresh.value
    XCTAssertEqual(try section("s:section:n").rows.first?.id, "a")
    server.answers["spaces/list"] = { old }
    await session.refresh(again: true)
    XCTAssertEqual(try section(work).rows.first?.id, "a")
  }

  func testQueuedSpaceHeader() async throws {
    spaces()
    var headers = [String]()
    session = Session(
      store: store, device: device,
      transport: { [server] request in
        if request.url?.path == "/rpc/bots/update" {
          headers.append(request.value(forHTTPHeaderField: "x-tangow-space-id") ?? "")
        }
        return try await server.reply(request)
      })
    await session.refresh()
    session.select("t")
    let started = expectation(description: "First write")
    var release: CheckedContinuation<Void, Never>?
    server.answers["bots/update"] = {
      if headers.count == 1 {
        await withCheckedContinuation {
          release = $0
          started.fulfill()
        }
      }
      return #"{"json":{"ok":true}}"#
    }
    let first = Task {
      await session.filing.submit(["botId": "a", "sectionId": ""], space: "t", session: session)
    }
    await fulfillment(of: [started], timeout: 3)
    let second = Task {
      await session.filing.submit(["botId": "a", "sectionId": "w"], space: "t", session: session)
    }
    let deadline = ContinuousClock.now.advanced(by: .seconds(3))
    while session.sections?.first(where: { $0.namedID == "w" })?.rows.first?.id != "a"
      && ContinuousClock.now < deadline
    { await Task.yield() }
    session.select("s")
    release?.resume()
    _ = await (first.value, second.value)
    XCTAssertEqual(headers, ["t", "t"])
  }
}

extension HomeTests {
  func testLegacyOrigin() async throws {
    let address = "https://EXAMPLE.invalid:443"
    try store.replace(Credential(origin: try XCTUnwrap(URL(string: address)), token: UUID().uuidString))
    let key = "tangow.space." + address + ".viewer"
    device.set("t", forKey: key)
    device.set(["t:section:w"], forKey: key + ".folds")
    let last = Vault(service: store.service, account: key + ".t.lastBot")
    defer { try? last.clear() }
    last.set("a")
    spaces()
    session = open()
    XCTAssertEqual(session.server, "https://example.invalid")
    await session.refresh()
    XCTAssertEqual(session.selected, "t")
    XCTAssertTrue(try section("t:section:w").folded)
    XCTAssertEqual(session.lastBotID, "a")
  }
}

extension HomeTests {
  func testRenamedDuringFirstChoice() async throws {
    server.answers["me"] = {
      #"{"json":{"name":"Sample","spaceId":"s","primarySpaceId":"s","primaryBotId":"a","needsOnboarding":true,"needsModel":false}}"#
    }
    server.answers["bots/get"] = { #"{"json":{"name":"Atlas","spawnKey":"onboarding:first"}}"# }
    server.answers["threads/messages"] = { #"{"json":{"entries":[]}}"# }
    server.answers["integrationSetup/get"] = {
      #"{"json":{"canConfigure":true,"needsSetup":true,"webUrl":"https://example.invalid","providers":[]}}"#
    }
    await session.refresh()
    let arrival = try XCTUnwrap(session.onboarding)
    await arrival.load()
    guard case .picker = arrival.step else { return XCTFail("No initial choice") }
    server.answers["bots/get"] = { #"{"json":{"name":"Renamed","spawnKey":"onboarding:first"}}"# }
    server.answers["onboarding/start"] = { throw Failure.server }
    await arrival.dress(name: "New name", character: "ivy")
    XCTAssertFalse(server.asked.contains("bots/update"))
    XCTAssertTrue(server.asked.contains("onboarding/start"))
    XCTAssertFalse(server.asked.contains("onboarding/promptFocus"))
    guard case .setup = arrival.step else { return XCTFail("Skipped required setup") }
    let restored = open()
    await restored.refresh()
    let resumed = try XCTUnwrap(restored.onboarding)
    await resumed.load()
    guard case .setup = resumed.step else { return XCTFail("Relaunch repeated the choice") }
    resumed.close()
    server.answers["me"] = { #"{"json":{"name":"Sample","spaceId":"s"}}"# }
    await session.refresh()
    XCTAssertNil(session.onboarding)
    await arrival.dress(name: "Stale", character: "ivy")
    XCTAssertFalse(server.asked.contains("bots/update"))
  }
}

extension HomeTests {
  func testPickerRestart() async throws {
    server.answers["me"] = {
      #"{"json":{"spaceId":"s","primarySpaceId":"s","primaryBotId":"a","needsOnboarding":true,"needsModel":false}}"#
    }
    server.answers["bots/get"] = {
      #"{"json":{"name":"Atlas","spawnKey":"onboarding:first"}}"#
    }
    server.answers["threads/messages"] = { #"{"json":{"entries":[]}}"# }
    await session.refresh()
    let first = try XCTUnwrap(session.onboarding)
    await first.load()
    guard case .picker = first.step else { return XCTFail() }
    server.answers["bots/get"] = {
      #"{"json":{"name":"Atlas","avatarCharacter":"ivy","spawnKey":"onboarding:first"}}"#
    }
    session = open()
    await session.refresh()
    let resumed = try XCTUnwrap(session.onboarding)
    await resumed.load()
    guard case .chat = resumed.step else { return XCTFail("Overwriting a new look") }
    resumed.close()
    await session.refresh()
    XCTAssertNil(session.onboarding)
  }

  func testLostFirstEdit() async throws {
    server.answers["me"] = {
      #"{"json":{"spaceId":"s","primarySpaceId":"s","primaryBotId":"a","needsOnboarding":true,"needsModel":false}}"#
    }
    var name = "Atlas"
    server.answers["bots/get"] = {
      Sample.json([
        "json": ["name": name, "avatarCharacter": name == "Atlas" ? "scout" : "ivy", "spawnKey": "onboarding:first"]
      ])
    }
    server.answers["threads/messages"] = { #"{"json":{"entries":[]}}"# }
    await session.refresh()
    let first = try XCTUnwrap(session.onboarding)
    await first.load()
    guard case .picker = first.step else { return XCTFail() }
    server.answers["bots/update"] = {
      name = "One"
      throw URLError(.networkConnectionLost)
    }
    await first.dress(name: "One", character: "ivy")
    server.answers["bots/update"] = {
      name = "Two"
      return #"{"json":{}}"#
    }
    await first.dress(name: "Two", character: "ivy")
    XCTAssertEqual(name, "Two")
  }

  func testUnavailableFirstProfile() async throws {
    server.answers["me"] = {
      #"{"json":{"spaceId":"s","primarySpaceId":"s","primaryBotId":"a","needsOnboarding":true,"needsModel":false}}"#
    }
    await session.refresh()
    let first = try XCTUnwrap(session.onboarding)
    server.answers["me"] = { throw Failure.server }
    await first.load()
    guard case .retry = first.step else { return XCTFail() }
    var reads = 0
    server.answers["me"] = {
      reads += 1
      if reads == 1 { throw Failure.server }
      return
        #"{"json":{"spaceId":"s","primarySpaceId":"s","primaryBotId":"a","needsOnboarding":false,"needsModel":false}}"#
    }
    try await first.connected()
    XCTAssertTrue(first.awake)
    server.answers["bots/get"] = { throw Failure.server }
    await first.afterAnimation()
    guard case .chat = first.step else { return XCTFail() }
    XCTAssertFalse(server.asked.contains("bots/update"))
  }
}

extension HomeTests {
  func testClayStays() async throws {
    let shown = await ClayPicture.load("p01-1600", pixels: 200)
    XCTAssertNotNil(shown)
    // The renderer draws once and runs no task, like the first frame of a new view.
    let renderer = ImageRenderer(
      content: ClayPicture(name: "p01-1600").frame(width: 200, height: 100))
    renderer.scale = 1
    let first = try XCTUnwrap(renderer.cgImage)
    var pixel = [UInt8](repeating: 0, count: 4)
    let context = try XCTUnwrap(
      CGContext(
        data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    context.draw(first, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    XCTAssertGreaterThan(pixel[3], 250)
  }
}
