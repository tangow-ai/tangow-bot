import XCTest

@testable import Tangow

@MainActor final class CreationTests: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  var session: Session!
  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    session = Session(
      store: store, device: UserDefaults(suiteName: store.service)!, transport: server.reply)
    server.answers["me"] = { #"{"json":{"spaceId":"s","userId":"me"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"t","name":"Two","bots":[],"groups":[],"botSections":[]}]}}"#
    }
    await session.refresh()
  }
  override func tearDown() async throws { try store.clear() }

  func testLostBotReplyAndDoubleTap() async throws {
    let draft = session.form(.bot, in: "s")
    server.answers["bots/list"] = { throw URLError(.timedOut) }
    server.answers["bots/create"] = { [self] in
      await draft.create(session) { _ in XCTFail("Second tap opened another chat") }
      server.answers["bots/list"] = {
        #"{"json":[{"id":"new","name":"New Bot","preview":"","isOwner":true}]}"#
      }
      throw URLError(.timedOut)
    }
    server.answers["onboarding/start"] = { throw Failure.server }
    var opened: Chat?
    await draft.create(session) { opened = $0 }
    XCTAssertEqual(opened?.id, "new")
    XCTAssertEqual(opened?.spaceId, "s")
    let writes = server.bodies["bots/create"]
    XCTAssertEqual(writes?.count, 1)
    XCTAssertEqual(writes?.first?["notifyOnFinish"] as? Bool, true)
    XCTAssertEqual(writes?.first?["computerMode"] as? String, "team")
    XCTAssertEqual(server.bodies["onboarding/start"]?.first?["botId"] as? String, "new")
    XCTAssertNil(server.bodies["onboarding/promptFocus"])
    XCTAssertNil(draft.error)
  }

  func testSwitchWhileCreating() async {
    server.answers["bots/list"] = { throw URLError(.timedOut) }
    server.answers["bots/create"] = { [self] in
      session.select("t")
      return #"{"json":{"id":"new","name":"New Bot","preview":""}}"#
    }
    await session.form(.bot, in: "s").create(session) { _ in XCTFail("Took over another space") }
    XCTAssertEqual(server.bodies["onboarding/promptFocus"]?.first?["botId"] as? String, "new")
    let form = session.form(.space, in: "t")
    form.name = "Draft"
    await session.logout(revoke: false)
    XCTAssertTrue(session.forms.isEmpty)
  }

  func testChannelMemory() async throws {
    let form = session.form(.edit("crew"), in: "t")
    let page = BotModel(session, id: "", channel: form)
    let list = page.accountMemory
    let personal = #"{"id":"mine","scope":"user","text":"Brief","createdAt":"","canDelete":true}"#
    server.answers["memory/listRecords"] = { #"{"json":[\#(personal)]}"# }
    await list.load(page)
    XCTAssertEqual(list.groups?.first?.lines.count, 0)
    server.answers["memory/save"] = { throw Failure.rejected("Invalid input") }
    do {
      try await RecordSave().save(.add(nil, nil), "Brief", on: page)
      XCTFail("An old server rejected this channel input")
    } catch Failure.rejected {}
    XCTAssertEqual(server.bodies["memory/save"] as? [[String: String]], [
      ["groupId": "crew", "text": "Brief"]
    ])
    server.answers["memory/save"] = { [server] in
      server.answers["memory/listRecords"] = {
        #"{"json":[\#(personal),{"id":"new","scope":"group","text":"Brief","createdAt":"","canDelete":true}]}"#
      }
      throw URLError(.networkConnectionLost)
    }
    let save = RecordSave()
    try await save.save(.add(nil, nil), "Brief", on: page)
    server.answers["memory/save"] = { throw Failure.rejected("Memory changed elsewhere. Your edits weren’t saved.") }
    do {
      try await save.save(.add(nil, nil), "Changed", on: page)
      XCTFail("Overwrote a newer correction")
    } catch Failure.rejected(let reason) {
      XCTAssertEqual(reason, "Memory changed elsewhere. Your edits weren’t saved.")
    }
    XCTAssertEqual(server.bodies["memory/save"]?.last as? [String: String],
      ["groupId": "crew", "id": "new", "text": "Changed"])
    let account = session.account.memories
    server.answers["memory/account"] = {
      #"{"json":[{"spaceId":null,"spaceName":null,"records":[\#(personal)],"documents":[]}]}"#
    }
    await account.load(BotModel(session, id: ""))
    server.answers["memory/listRecords"] = {
      #"{"json":[{"id":"other","scope":"group","text":"Keep","createdAt":"","canDelete":true}]}"#
    }
    await list.forget("new", on: page)
    XCTAssertEqual(account.record("mine")?.text, "Brief")
    for failure in [Failure.server, URLError(.notConnectedToInternet)] as [Error] {
      server.answers["memory/listRecords"] = { throw failure }
      await list.load(page)
      XCTAssertTrue(list.failed)
      XCTAssertEqual(list.record("other")?.text, "Keep")
    }
    server.answers["memory/listRecords"] = { throw Failure.rejected("Denied") }
    await list.load(page)
    XCTAssertTrue(list.failed)
    XCTAssertNil(list.groups)
    XCTAssertEqual(server.bodies["memory/delete"]?.first as? [String: String],
      ["groupId": "crew", "id": "new"])
    for body in try XCTUnwrap(server.bodies["memory/listRecords"]) {
      XCTAssertEqual(body as? [String: String], ["groupId": "crew"])
    }
    for path in ["memory/listRecords", "memory/save", "memory/delete"] {
      XCTAssertEqual(server.spaces[path], "t")
    }
    form.finished = true
    XCTAssertFalse(page.current)
  }

  func testGroupUpdateAfterDeparture() async throws {
    let draft = session.form(.edit("g"), in: "s")
    server.answers["groups/list"] = {
      #"{"json":[{"id":"g","name":"Team","canManage":true,"creatorId":"me","members":[{"botId":"a","name":"A"},{"botId":"b","name":"B"}],"leadBotId":"a","people":[{"userId":"gone","name":"Someone"}]}]}"#
    }
    await draft.load(session)
    draft.bots = ["b", "c"]
    draft.people.append("d")
    server.answers["groups/list"] = {
      #"{"json":[{"id":"g","name":"Renamed","canManage":true,"creatorId":"me","members":[{"botId":"a","name":"A"},{"botId":"b","name":"B"}],"leadBotId":"a","people":[]}]}"#
    }
    await draft.save(session)
    let change = try XCTUnwrap(server.bodies["groups/update"]?.first)
    XCTAssertEqual(change["botIds"] as? [String], ["b", "c"])
    XCTAssertEqual(change["userIds"] as? [String], ["d"])
    XCTAssertEqual(change["leadBotId"] as? String, "b")
    XCTAssertNil(change["name"])
  }

  func testSignOutDuringCreate() async {
    let draft = session.form(.space, in: "s")
    draft.name = "Archive"
    server.answers["spaces/create"] = { [self] in
      await session.logout(revoke: false)
      return #"{"json":{"id":"a","name":"Archive"}}"#
    }
    await draft.create(session) { _ in XCTFail() }
    XCTAssertFalse(session.signedIn)
    XCTAssertTrue(session.forms.isEmpty)
    XCTAssertNil(session.updateError)
  }

  func testUnknownCreationChecksBeforeRetry() async {
    let form = session.form(.space, in: "s")
    form.name = "  Studio  "
    server.answers["spaces/create"] = { [self] in
      server.answers["spaces/list"] = { throw URLError(.notConnectedToInternet) }
      throw URLError(.timedOut)
    }
    await form.create(session) { _ in XCTFail() }
    XCTAssertNotNil(form.error)
    XCTAssertEqual(session.form(.space, in: "s").name, "  Studio  ")
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"new","canRename":true,"name":"Studio","bots":[],"groups":[],"botSections":[]}]}}"#
    }
    await form.create(session) { _ in XCTFail() }
    XCTAssertEqual(session.selected, "new")
    XCTAssertEqual(server.bodies["spaces/create"]?.count, 1)
  }

  func testLargeGroupPickerAndSharedBot() async throws {
    let form = session.form(.group, in: "s")
    let rows = (0..<200).map {
      ["id": String($0), "name": "Helper " + String($0), "isOwner": false] as [String: Any]
    }
    let list = Sample.json([
      "json": rows + [["id": "old", "name": "Old", "archivedAt": "yesterday"]]
    ])
    server.answers["bots/list"] = { list }
    server.answers["spaces/members"] = {
      #"{"json":{"members":[{"userId":"me","name":"Me"},{"userId":"other","name":"Editor"}]}}"#
    }
    server.answers["groups/list"] = { #"{"json":[]}"# }
    server.answers["groups/create"] = {
      #"{"json":{"id":"g","name":"Crew","members":[{"botId":"199","name":"Helper 199"}],"preview":""}}"#
    }
    await form.load(session)
    XCTAssertEqual(form.availableBots.count, 200)
    XCTAssertEqual(form.availablePeople.map(\.id), ["other"])
    form.name = " Crew "
    XCTAssertFalse(form.valid)
    form.bots = Array(form.availableBots.prefix(7).map(\.id))
    XCTAssertFalse(form.valid)
    form.bots = ["199"]
    form.people = ["other"]
    var chat: Chat?
    await form.create(session) { chat = $0 }
    XCTAssertEqual(chat?.members?.first?.id, "199")
    XCTAssertEqual(server.bodies["groups/create"]?.first?["userIds"] as? [String], ["other"])
  }

  func testLeaveRefusalThenLostReply() async throws {
    let form = session.form(.edit("g"), in: "s")
    server.answers["groups/list"] = {
      #"{"json":[{"id":"g","name":"Crew","canManage":false,"members":[],"people":[]}]}"#
    }
    await form.load(session)
    let chat = Chat(
      id: "g", name: "Crew", preview: "", unread: false, muted: false, avatar: "", updatedAt: nil,
      status: "",
      working: false, spaceId: "s", members: [])
    let talk = session.conversation(with: chat)
    talk.draft = "unsent"
    server.answers["groups/leave"] = { throw Failure.rejected("Still a member") }
    await form.remove(session, path: "groups/leave")
    XCTAssertEqual(form.error, "Still a member")
    XCTAssertFalse(talk.gone)
    server.answers["groups/leave"] = { [self] in
      server.answers["groups/list"] = { #"{"json":[]}"# }
      throw URLError(.timedOut)
    }
    await form.remove(session, path: "groups/leave")
    XCTAssertTrue(talk.gone)
    XCTAssertTrue(talk.draft.isEmpty)
  }

  func testRemoteDeletionDuringEdit() async {
    let form = session.form(.edit("g"), in: "s")
    server.answers["groups/list"] = {
      #"{"json":[{"id":"g","name":"Crew","canManage":true,"members":[{"botId":"a","name":"Writer"}],"people":[]}]}"#
    }
    await form.load(session)
    form.name = "Unsent"
    server.answers["groups/list"] = { #"{"json":[]}"# }
    await form.save(session)
    XCTAssertTrue(form.finished)
    XCTAssertNil(server.bodies["groups/update"])
    XCTAssertNil(session.forms[form.key])
  }

  func testLateCreationAppearsBeforeSecondTap() async {
    let form = session.form(.space, in: "s")
    form.name = "Archive"
    server.answers["spaces/create"] = { throw URLError(.timedOut) }
    await form.create(session) { _ in XCTFail() }
    XCTAssertNotNil(form.error)
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"new","canRename":true,"name":"Archive","bots":[],"groups":[],"botSections":[]}]}}"#
    }
    await form.create(session) { _ in XCTFail() }
    XCTAssertEqual(session.selected, "new")
    XCTAssertEqual(server.bodies["spaces/create"]?.count, 1)
  }

  func testJoinedSpaceIsNotAReceipt() async {
    let form = session.form(.space, in: "s")
    form.name = "Lab"
    server.answers["spaces/create"] = { [self] in
      server.answers["spaces/list"] = {
        #"{"json":{"spaces":[{"id":"other","name":"Lab","canRename":false}]}}"#
      }
      throw URLError(.timedOut)
    }
    await form.create(session) { _ in XCTFail() }
    XCTAssertNotNil(form.error)
    XCTAssertFalse(form.finished)
  }

  func testOwnerWritesAndLostUpdate() async throws {
    let list =
      #"{"json":[{"id":"g","name":"Team","canManage":true,"members":[{"botId":"a","name":"A"},{"botId":"b","name":"B"}],"people":[]}]}"#
    server.answers["groups/list"] = { list }
    let form = session.form(.edit("g"), in: "s")
    await form.load(session)
    form.name = " Studio "
    form.description = " Releases "
    form.lead = "b"
    server.answers["groups/update"] = { [self] in
      server.answers["groups/list"] = { throw URLError(.timedOut) }
      throw URLError(.timedOut)
    }
    await form.save(session)
    XCTAssertEqual(form.error, t("The request timed out. Check the result before trying again."))
    server.answers["groups/list"] = { list }
    server.answers["groups/update"] = { #"{"json":{"id":"g"}}"# }
    await form.save(session)
    XCTAssertTrue(form.finished)
    let change = try XCTUnwrap(server.bodies["groups/update"]?.last)
    XCTAssertEqual(change["name"] as? String, "Studio")
    XCTAssertEqual(change["description"] as? String, "Releases")
    XCTAssertEqual(change["leadBotId"] as? String, "b")
    for path in ["groups/archive", "groups/remove"] {
      let owner = session.form(.edit("g"), in: "s")
      await owner.load(session)
      await owner.remove(session, path: path)
      XCTAssertTrue(owner.finished)
      XCTAssertEqual(server.bodies[path]?.first?["groupId"] as? String, "g")
    }
  }

  func testLateGroupKeepsNewEdits() async {
    let draft = session.form(.group, in: "s")
    await draft.load(session)
    draft.name = "Team"
    draft.bots = ["a"]
    server.answers["groups/create"] = { throw URLError(.timedOut) }
    server.answers["groups/list"] = { #"{"json":[]}"# }
    await draft.create(session) { _ in XCTFail() }
    draft.description = "Edited after timeout"
    server.answers["groups/list"] = {
      #"{"json":[{"id":"g","name":"Team","canManage":true,"members":[],"preview":""}]}"#
    }
    await draft.create(session) { _ in XCTFail() }
    XCTAssertEqual(session.form(.group, in: "s").description, "Edited after timeout")
    XCTAssertNotNil(draft.error)
    XCTAssertEqual(server.bodies["groups/create"]?.count, 1)
  }
}
