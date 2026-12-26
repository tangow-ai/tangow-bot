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
    server.answers["bots/list"] = { #"{"json":[]}"# }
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
    server.answers["bots/list"] = { #"{"json":[]}"# }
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
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"new","name":"Studio","bots":[],"groups":[],"botSections":[]}]}}"#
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
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"new","name":"Archive","bots":[],"groups":[],"botSections":[]}]}}"#
    }
    await form.create(session) { _ in XCTFail() }
    XCTAssertEqual(session.selected, "new")
    XCTAssertEqual(server.bodies["spaces/create"]?.count, 1)
  }
}
