import Network
import XCTest

@testable import Tangow

/// A server the tests script: each path answers from a queue, and streams are fed by hand.
@MainActor final class Server {
  var asked: [String] = []
  var spaces: [String: String] = [:]
  var bodies: [String: [[String: Any]]] = [:]
  var answers: [String: () async throws -> String] = [:]
  var feeds: [AsyncThrowingStream<Data, Error>.Continuation] = []
  var opened = XCTestExpectation(description: "stream")
  private(set) var closed = 0

  func reply(_ request: URLRequest) async throws -> Data {
    let path = String(request.url!.path.dropFirst("/rpc/".count))
    if path == "artifacts/create" { XCTAssertEqual(request.timeoutInterval, 60) }
    asked.append(path)
    spaces[path] = request.value(forHTTPHeaderField: "x-tangow-space-id")
    let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: Any]
    bodies[path, default: []].append(body?["json"] as? [String: Any] ?? [:])
    return Data(try await (answers[path]?() ?? #"{"json":{"ok":true}}"#).utf8)
  }
  /// What each artifact holds. One left out is refused.
  var artifacts: [String: Data] = [:]
  var requests: [URLRequest] = []
  var refusal: Error?
  /// The downloads nobody waited for.
  var dropped: [String] = []
  /// Holds the answers back.
  var held = false
  func download(_ request: URLRequest, to place: URL) async throws {
    requests.append(request)
    let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
    let input = body["json"] as! [String: Any]
    bodies["artifacts/get", default: []].append(input)
    while held, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
    if Task.isCancelled { dropped.append(input["artifactId"] as! String) }
    if let refusal { throw refusal }
    guard let bytes = artifacts[input["artifactId"] as! String] else { throw Failure.server }
    let answer = ["json": ["id": "a", "size": 1, "contentBase64": bytes.base64EncodedString()]]
    try JSONSerialization.data(withJSONObject: answer).write(to: place)
  }
  func stream(_ request: URLRequest) -> AsyncThrowingStream<Data, Error> {
    let body = try! JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
    bodies["stream", default: []].append(body["json"] as! [String: Any])
    return AsyncThrowingStream { feed in
      feeds.append(feed)
      feed.onTermination = { _ in Task { @MainActor in self.closed += 1 } }
      opened.fulfill()
    }
  }
  func say(_ frames: String...) {
    feeds.last?.yield(Data(frames.map { "event: message\ndata: \($0)\n\n" }.joined().utf8))
  }
}

@MainActor final class Talk: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  var session: Session!
  var talk: Conversation!
  var waits: [Duration] = []
  var life: Task<Void, Never>?
  let history = [Sample.user(1, "Go")]

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    server.answers["threads/get"] = { [history] in Sample.snapshot(history) }
    server.answers["me"] = { #"{"json":{"name":"Sam Lee","spaceId":"s"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"Personal","botSections":[]}]}}"#
    }
    session = Session(store: store, transport: server.reply, stream: server.stream)
    talk = session.conversation(with: Sample.chat("b", "Scout"))
  }
  override func tearDown() async throws {
    life?.cancel()
    await life?.value
    try store.clear()
    session = nil
    talk = nil
  }
  func testStopSharingChangedAudience() async throws {
    server.answers["bots/get"] = { #"{"json":{"name":"Scout","isOwner":true,"isShared":true}}"# }
    let page = BotModel(session, id: "b")
    await page.read()
    page.viewerPrimary = "b"
    server.answers["bots/sharing"] = { #"{"json":{"visibility":"space","userIds":[],"connectors":[]}}"# }
    let shown: BotSharing = try await page.rpc("bots/sharing")
    server.answers["bots/sharing"] = { #"{"json":{"visibility":"people","userIds":["a"],"connectors":[]}}"# }
    server.answers["bots/share"] = { throw Failure.server }
    do {
      _ = try await page.changeSharing(shown, ["stop": "true"])
      XCTFail("The server did not finish releasing control")
    } catch Failure.server {}
    server.answers["bots/share"] = { throw URLError(.notConnectedToInternet) }
    do {
      _ = try await page.changeSharing(shown, ["stop": "true"])
      XCTFail("Other people still have access")
    } catch Failure.rejected {}
    server.answers["bots/sharing"] = { #"{"json":{"visibility":"private","userIds":[],"connectors":[]}}"# }
    server.answers["bots/share"] = { #"{"json":{"visibility":"private","userIds":[],"connectors":[]}}"# }
    let saved = try await page.changeSharing(shown, ["stop": "true"])
    XCTAssertEqual(saved.visibility, "private")
    let sent = server.bodies["bots/share"] ?? []
    XCTAssertEqual(sent.compactMap { $0["userIds"] as? [String] }, [[], [], []])
    XCTAssertEqual(sent.compactMap { $0["visibility"] as? String }, ["private", "private", "private"])
  }

  func testPrimaryRelease() async throws {
    server.answers["bots/get"] = { #"{"json":{"name":"Scout","isOwner":true,"isShared":true}}"# }
    await session.refresh()
    server.answers["me"] = { #"{"json":{"name":"Sam","spaceId":"s","primaryBotId":"b"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[{"id":"b","name":"Scout","spaceId":"s","preview":"","isOwner":true}]},"spaces":[{"id":"s","name":"Personal","botSections":[]}]}}"#
    }
    server.answers["bots/setPrimary"] = { throw Failure.server }
    let page = BotModel(session, id: "b")
    await page.read()
    page.personal = true
    await page.makePrimary(stopSharing: true)
    XCTAssertNotNil(page.issue)
    await session.refresh(again: true)
    XCTAssertEqual(session.primary?.id, "b")
    server.answers["bots/setPrimary"] = nil
    let refreshed = expectation(description: "Home rereads the roster after release")
    server.answers["spaces/list"] = { refreshed.fulfill(); throw Failure.server }
    await page.makePrimary(stopSharing: true)
    XCTAssertEqual(server.bodies["bots/setPrimary"]?.compactMap { $0["stopSharing"] as? Bool }, [true, true])
    XCTAssertNil(page.issue)
    await fulfillment(of: [refreshed], timeout: 2)
  }

  func testReadMessage() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(1, "Question"), Sample.entry(2, "assistant.text", ["blocks": [
        ["kind":"steps", "steps":[["label":"Hidden", "count":2]]], Sample.text("The answer")
      ]], run: "r", from: "guide")])
    }
    await talk.load()
    XCTAssertNil(talk.live?.first?.row.speech)
    let line = try XCTUnwrap(talk.live?.last)
    XCTAssertEqual(line.row.speech, true)
    server.answers["voice/prepare"] = { #"{"json":{"ready":false,"utterances":[]}}"# }
    await talk.speak(id: line.id)
    let body = try XCTUnwrap(server.bodies["voice/prepare"]?.first)
    XCTAssertEqual(body["text"] as? String, "The answer")
    XCTAssertEqual(body["botId"] as? String, "guide")
    XCTAssertEqual(talk.readingError, "Add a voice provider in Voice settings.")
    XCTAssertNil(session.playback.message)
  }

  func testStopBeforeAudio() async throws {
    server.answers["voice/prepare"] = { [session] in
      session?.playback.stop()
      return #"{"json":{"ready":true,"utterances":["Late"]}}"#
    }
    server.answers["threads/get"] = { Sample.snapshot([Sample.bot(1, "Late")]) }
    await talk.load()
    await talk.speak(id: "e1")
    XCTAssertEqual(server.asked.last, "voice/prepare")
    XCTAssertNil(talk.readingError)
  }

  func testClearAfterLostReply() async throws {
    await session.refresh()
    var chat = Sample.chat("other", "Guide")
    chat.spaceId = "s"
    talk = session.conversation(with: chat)
    await talk.load()
    server.answers["threads/messages"] = { Sample.snapshot([Sample.bot(6, "Found")]) }
    await talk.locate("e6")
    XCTAssertNotNil(talk.focus)
    talk.draft = "Unsent"
    server.answers["threads/clear"] = { [talk, weak server] in
      if server?.bodies["threads/clear"]?.count == 1 { await talk?.clearConversation() }
      throw Failure.server
    }
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.entry(1, "clear", [:]), Sample.bot(2, "New")], cursor: 101)
    }
    await talk.clearConversation()
    XCTAssertNil(talk.focus)
    XCTAssertEqual(talk.lines?.last?.copyText, "New")
    XCTAssertEqual(talk.draft, "Unsent")
    XCTAssertNil(talk.error)
    XCTAssertEqual(server.bodies["threads/clear"]?.count, 1)
    XCTAssertEqual(server.bodies["threads/clear"]?.first?["botId"] as? String, "other")
    XCTAssertEqual(server.spaces["threads/clear"], "s")
  }

  func testSharedTitleAndGroup() async throws {
    let owned = try await session.engine?.threadMenu(shared: false)
    XCTAssertTrue(owned?.contains { $0.id == "computer" } == true)
    let menu = try await session.engine?.threadMenu(shared: true)
    XCTAssertEqual(menu?.map(\.id), ["clear"])
    var group = Sample.chat("g", "Team")
    group.members = []
    await session.conversation(with: group).clearConversation()
    XCTAssertFalse(server.asked.contains("threads/clear"))
  }

  func testStreamClearsDuringRead() async throws {
    await talk.load()
    server.answers["threads/get"] = { [session, talk] in
      var clear = Sample.entry(2, "clear", [:])
      clear["parentId"] = NSNull()
      let delta = try await session!.engine!.events("b", [Sample.appended(101, [clear], run: nil)])
      XCTAssertEqual(delta.clearID, "e2")
      talk!.apply(delta)
      throw Failure.server
    }
    await talk.clearConversation()
    XCTAssertFalse(talk.unreachable)
    XCTAssertEqual(talk.live?.last?.row.text, "Conversation cleared")
  }

  func testOlderClearKeepsReply() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(3, "Three")], group: ["olderCursor": "e3"])
    }
    await talk.load()
    talk.answer(try XCTUnwrap(talk.live?.last?.row.target))
    server.answers["threads/messages"] = {
      Sample.snapshot([Sample.entry(1, "clear", [:]), Sample.bot(2, "Two")])
    }
    await talk.earlier()
    XCTAssertEqual(talk.live?.count, 3)
    XCTAssertEqual(talk.reply?.id, "e3")
  }

  func testClearOffline() async throws {
    await talk.load()
    server.answers["threads/get"] = { throw Failure.server }
    server.answers["threads/clear"] = { throw Failure.server }
    await talk.clearConversation()
    XCTAssertEqual(talk.error, "Could not confirm whether the conversation was cleared.")
    XCTAssertEqual(talk.live?.first?.copyText, "Go")
  }

  func testClearRefused() async throws {
    await talk.load()
    server.answers["threads/get"] = { throw Failure.server }
    server.answers["threads/clear"] = { throw Failure.rejected("Unavailable") }
    await talk.clearConversation()
    XCTAssertEqual(talk.error, "Unavailable")
    XCTAssertEqual(talk.lines?.first?.copyText, "Go")
    XCTAssertEqual(server.asked.last, "threads/get")
  }

  func testClearBeforeReading() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.entry(1, "clear", [:]), Sample.bot(2, "Still here")])
    }
    server.answers["threads/clear"] = { throw Failure.rejected("Unavailable") }
    await talk.clearConversation()
    XCTAssertEqual(talk.refusal, "Unavailable")
    XCTAssertEqual(talk.lines?.last?.copyText, "Still here")
  }

  func start() {
    server.opened = XCTestExpectation(description: "stream")
    life = Task {
      await talk.follow { delay in
        self.waits.append(delay)
        try Task.checkCancellation()
        await Task.yield()
      }
    }
  }
  func until(_ what: String, _ done: @escaping () -> Bool, line: UInt = #line) async {
    for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
    XCTAssertTrue(done(), what, line: line)
  }
  func connected(_ count: Int = 1, line: UInt = #line) async {
    await until("stream \(count)", { self.server.feeds.count >= count }, line: line)
  }

  func testLoading() async {
    var fail = true
    server.answers["threads/get"] = { [history] in
      if fail { throw URLError(.timedOut) }
      return Sample.snapshot(history)
    }
    XCTAssertNil(talk.rows)
    XCTAssertFalse(talk.unreachable)
    await talk.load()
    XCTAssertTrue(talk.unreachable)
    XCTAssertNil(talk.rows)
    fail = false
    await talk.load()
    XCTAssertFalse(talk.unreachable)
    XCTAssertEqual(talk.rows?.map(\.text), ["Go"])
  }

  func testLive() async {
    start()
    await connected()
    XCTAssertEqual(server.bodies["stream"]?.first?["cursor"] as? Int, 100)
    server.say(Sample.delta(101, "Hel"))
    server.say(Sample.delta(102, "lo"))
    await until("text", { self.talk.rows?.last?.text == "Hello" })
    XCTAssertEqual(talk.rows?.count, 2)
    server.say(Sample.appended(103, [Sample.bot(2, "Hello!", run: "r")]))
    await until("final", { self.talk.rows?.map(\.text) == ["Go", "Hello!"] })
  }

  private func quietTick() async {
    var fired = false
    await talk.reconcile(visible: { true }) { _ in
      if fired { throw CancellationError() }
      fired = true
    }
  }

  func testQuietReadYieldsToForegroundWork() async {
    await talk.load()
    server.answers["threads/get"] = { [unowned self] in
      self.server.answers["threads/get"] = { Sample.snapshot([]) }
      await self.quietTick()
      return Sample.snapshot(self.history, group: ["olderCursor": "e1"])
    }
    await talk.load()
    XCTAssertEqual(server.bodies["threads/get"]?.count, 2)
    server.answers["threads/messages"] = { [unowned self] in
      await self.quietTick()
      return Sample.snapshot([Sample.user(42, "Found")])
    }
    await talk.earlier()
    await talk.locate("e42")
    XCTAssertEqual(talk.rows?.first?.text, "Found")
    await quietTick()
    XCTAssertEqual(server.bodies["threads/get"]?.count, 2)
    talk.latest()
    server.answers["threads/send"] = { [unowned self] in
      await self.quietTick()
      XCTAssertEqual(self.server.bodies["threads/get"]?.count, 2)
      throw Failure.rejected("Later")
    }
    talk.draft = "Send"
    await talk.send()
    XCTAssertEqual(talk.error, "Later")
  }

  func testQuietRefresh() async throws {
    await talk.load()
    let line = try XCTUnwrap(talk.live?.first)
    var ticks = [Duration]()
    var visible = true
    let running = Sample.snapshot(history + [Sample.bot(2, "Recovered")], cursor: 101, run: Sample.run("running"))
    server.answers["threads/get"] = { throw URLError(.timedOut) }
    await talk.reconcile(visible: { visible }) { delay in
      ticks.append(delay)
      switch ticks.count {
      case 1: break
      case 2:
        XCTAssertNil(self.talk.error)
        XCTAssertFalse(self.talk.unreachable)
        self.server.answers["threads/get"] = { running }
      case 3: visible = false
      default: throw CancellationError()
      }
    }
    XCTAssertEqual(Array(ticks.prefix(3)), [.seconds(30), .seconds(30), .seconds(5)])
    XCTAssertEqual(server.bodies["threads/get"]?.count, 3)
    XCTAssertEqual(talk.live?.last?.row.text, "Recovered")
    XCTAssertTrue(talk.live?.first === line)
  }

  func testReconnect() async {
    start()
    await connected()
    server.feeds.last?.finish()
    await connected(2)
    XCTAssertEqual(waits, [.milliseconds(250)])
    server.say(Sample.delta(101, "Half a "))
    await until("text", { self.talk.rows?.last?.text == "Half a " })
    server.answers["threads/get"] = { throw URLError(.networkConnectionLost) }
    server.feeds.last?.finish(throwing: URLError(.networkConnectionLost))
    await until("retries", { self.waits.count >= 8 })
    XCTAssertEqual(
      Array(waits.dropFirst().prefix(7)),
      [250, 500, 1000, 2000, 4000, 5000, 5000].map { Duration.milliseconds($0) })
    XCTAssertEqual(talk.rows?.last?.text, "Half a ")
    XCTAssertFalse(talk.unreachable)
    server.answers["threads/get"] = { [history] in
      Sample.snapshot(
        history, cursor: 102, run: Sample.run("running"),
        progress: [Sample.event(102, "thread.progress", ["text": "Half a reply"])])
    }
    await connected(3)
    XCTAssertEqual(server.bodies["stream"]?.last?["cursor"] as? Int, 102)
    // The server replays an event the snapshot already held.
    server.say(Sample.delta(102, "reply"), Sample.delta(103, " done"))
    await until("resumed", { self.talk.rows?.last?.text == "Half a reply done" })
    let before = waits.count
    server.feeds.last?.finish()
    await until("again", { self.waits.count > before })
    XCTAssertEqual(waits[before], .milliseconds(250))
  }

  func testLeave() async {
    start()
    await connected()
    life?.cancel()
    await life?.value
    await until("closed", { self.server.closed == 1 })
    server.say(Sample.delta(101, "Late"))
    try? await Task.sleep(for: .milliseconds(50))
    XCTAssertEqual(talk.rows?.map(\.text), ["Go"])
    XCTAssertTrue(waits.isEmpty)
    // Coming back shows what was held at once, then catches up.
    XCTAssertTrue(session.conversation(with: Sample.chat("b", "Scout")) === talk)
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go"), Sample.bot(2, "Done")]) }
    start()
    await connected(2)
    XCTAssertEqual(talk.rows?.map(\.text), ["Go", "Done"])
  }

  func testExpired() async {
    server.answers["threads/get"] = { throw Failure.unauthorized }
    start()
    await life?.value
    XCTAssertFalse(session.signedIn)
    XCTAssertTrue(server.feeds.isEmpty)
  }

  func testLeaveWhileLoading() async {
    let gate = AsyncStream<Void>.makeStream()
    server.answers["threads/get"] = { [history] in
      // Holds its answer whatever happens to the request, like one already on its way.
      await Task { for await _ in gate.stream { break } }.value
      return Sample.snapshot(history)
    }
    start()
    await until("asked", { self.server.asked.contains("threads/get") })
    life?.cancel()
    gate.continuation.finish()
    await life?.value
    try? await Task.sleep(for: .milliseconds(20))
    XCTAssertNil(talk.rows)
    XCTAssertFalse(talk.unreachable)
    XCTAssertTrue(server.feeds.isEmpty)
    XCTAssertFalse(server.asked.contains("threads/markRead"))
    // What came too late is not lost to the next visit.
    start()
    await connected()
    XCTAssertEqual(talk.rows?.map(\.text), ["Go"])
  }

  func testStreamExpired() async {
    start()
    await connected()
    server.feeds.last?.finish(throwing: Failure.unauthorized)
    await until("signed out", { !self.session.signedIn })
    XCTAssertEqual(server.feeds.count, 1)
    XCTAssertNil(try store.load())
  }

  func testNextPerson() async throws {
    await talk.load()
    server.answers["auth/sign-in/email"] = { #"{"token":"next"}"# }
    let swap = { [session = session!] in
      await session.logout(revoke: false)
      await session.login(server: "localhost", email: "a", password: "b")
    }
    await swap()
    let next = session.conversation(with: Sample.chat("b", "Scout"))
    XCTAssertFalse(next === talk)
    XCTAssertNil(next.rows)

    // An answer that lands after its person left shows nothing.
    server.answers["threads/get"] = { [history] in
      await swap()
      return Sample.snapshot(history)
    }
    let loaded = await next.load()
    XCTAssertFalse(loaded)
    XCTAssertNil(next.rows)

    // A refusal meant for them leaves the next person signed in.
    server.answers["threads/get"] = {
      await swap()
      throw Failure.unauthorized
    }
    await session.conversation(with: Sample.chat("b", "Scout")).load()
    XCTAssertTrue(session.signedIn)
    XCTAssertEqual(try store.load()?.token, "next")
  }

  func testLostReply() async {
    start()
    await connected()
    server.say(Sample.delta(101, "Half a rep"))
    await until("text", { self.talk.rows?.last?.text == "Half a rep" })
    server.answers["threads/get"] = { [history] in
      Sample.snapshot(history + [Sample.bot(2, "Whole", run: "r")], cursor: 103)
    }
    let read = { self.server.asked.filter { $0 == "threads/markRead" }.count }
    await until("opened", { read() == 1 })
    server.say(
      String(Sample.appended(102, [Sample.bot(2, "Whole", run: "r")]).dropLast(3)),
      Sample.frame(Sample.event(103, "run.completed")))
    await until("reply", { self.talk.rows?.map(\.text) == ["Go", "Whole"] })
    await until("read", { read() == 2 })
    XCTAssertEqual(server.feeds.count, 1)
    XCTAssertTrue(waits.isEmpty)

    // A page asked for as the person leaves changes nothing.
    let gate = AsyncStream<Void>.makeStream()
    let asked = server.asked.count
    server.answers["threads/get"] = { [history] in
      for await _ in gate.stream { break }
      return Sample.snapshot(history + [Sample.bot(3, "Late")], cursor: 110)
    }
    server.say(Sample.frame(Sample.event(104, "run.started")), Sample.frame(Sample.event(105, "run.completed")))
    await until("asked", { self.server.asked.dropFirst(asked).contains("threads/get") })
    life?.cancel()
    await life?.value
    gate.continuation.finish()
    try? await Task.sleep(for: .milliseconds(20))
    XCTAssertEqual(talk.rows?.map(\.text), ["Go", "Whole"])
  }

  func testRead() async {
    start()
    await connected()
    await until("opened", { self.server.asked.filter { $0 == "threads/markRead" }.count == 1 })
    await until("list", { self.server.asked.contains("spaces/list") })
    server.say(Sample.delta(101, "Hel"))
    await until("text", { self.talk.rows?.count == 2 })
    XCTAssertEqual(server.asked.filter { $0 == "threads/markRead" }.count, 1)
    server.say(Sample.appended(102, [Sample.bot(2, "Hello", run: "r")]))
    await until("words", { self.server.asked.filter { $0 == "threads/markRead" }.count == 2 })
  }

  func testReadAfterRestart() async {
    let gate = AsyncStream<Void>.makeStream()
    server.answers["threads/get"] = { [history] in
      for await _ in gate.stream { break }
      return Sample.snapshot(history)
    }
    start()
    await until("asked", { self.server.asked.contains("threads/get") })
    let old = life
    server.answers["threads/get"] = { [history] in Sample.snapshot(history) }
    server.answers["threads/markRead"] = { throw URLError(.timedOut) }
    start()
    await connected()
    old?.cancel()
    gate.continuation.finish()
    await old?.value
    server.answers["threads/markRead"] = nil
    let before = server.asked.filter { $0 == "threads/markRead" }.count
    server.say(Sample.delta(101, "Hi"))
    await until("read", { self.server.asked.filter { $0 == "threads/markRead" }.count > before })
  }
  func testReadRetry() async {
    var failures = 2
    server.answers["threads/markRead"] = {
      failures -= 1
      if failures >= 0 { throw URLError(.timedOut) }
      return #"{"json":{"ok":true}}"#
    }
    start()
    await until("retried", { self.server.asked.filter { $0 == "threads/markRead" }.count == 3 })
    await until("list", { self.server.asked.contains("spaces/list") })

    // Nobody is there to read once the conversation left the screen.
    failures = .max
    server.say(Sample.appended(101, [Sample.bot(2, "Hi", run: "r")]))
    let asked = { self.server.asked.filter { $0 == "threads/markRead" }.count }
    await until("asked", { asked() > 3 })
    life?.cancel()
    await life?.value
    try? await Task.sleep(for: .milliseconds(20))
    let before = asked()
    try? await Task.sleep(for: .milliseconds(50))
    XCTAssertEqual(asked(), before)
  }

  func testSend() async throws {
    start()
    await connected()
    let gate = XCTestExpectation(description: "sent")
    server.answers["threads/send"] = {
      XCTAssertEqual(self.talk.draft, "")
      XCTAssertTrue(self.talk.sending)
      self.talk.draft = "Too soon"
      XCTAssertFalse(self.talk.canSend)
      self.talk.draft = ""
      gate.fulfill()
      return #"{"json":{"seq":101}}"#
    }
    talk.draft = "  Two\nlines \n"
    XCTAssertTrue(talk.canSend)
    async let first: Void = talk.send()
    async let second: Void = talk.send()
    _ = await (first, second)
    let sent = try XCTUnwrap(server.bodies["threads/send"])
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent.first?["text"] as? String, "Two\nlines")
    XCTAssertEqual(sent.first?["botId"] as? String, "b")
    XCTAssertEqual(talk.rows?.map(\.text), ["Go"])
    server.say(Sample.appended(101, [Sample.user(2, "Two\nlines")], run: nil))
    await until("shown", { self.talk.rows?.map(\.text) == ["Go", "Two\nlines"] })
    talk.draft = " \n"
    XCTAssertFalse(talk.canSend)
    await talk.send()
    XCTAssertEqual(server.bodies["threads/send"]?.count, 1)
    talk.draft = "Next"
    await talk.send()
    let nonces = server.bodies["threads/send"]!.map { $0["clientNonce"] as! String }
    XCTAssertEqual(Set(nonces).count, 2)
  }

  func testLateRefreshAfterSessionEnds() async {
    // A stream can queue a stale-page refresh just before its owner leaves.
    let pending = Task { [talk] in await talk!.load() }
    session = nil
    let loaded = await pending.value
    XCTAssertFalse(loaded)
    XCTAssertFalse(server.asked.contains("threads/get"))
  }

  func testSendFailure() async {
    await talk.load()
    server.answers["threads/send"] = {
      self.talk.draft = "typed since"
      throw Failure.rejected("This bot is archived.")
    }
    talk.draft = "Hello "
    await talk.send()
    XCTAssertEqual(talk.draft, "Hello \ntyped since")
    XCTAssertEqual(talk.error, "This bot is archived.")
    XCTAssertFalse(talk.sending)
    talk.dismiss()
    XCTAssertNil(talk.error)
    server.answers["threads/send"] = { throw URLError(.notConnectedToInternet) }
    talk.draft = "Hello"
    await talk.send()
    XCTAssertEqual(talk.draft, "Hello")
    XCTAssertEqual(talk.error, "Failed to send message")
  }

  func testSendRetry() async {
    await talk.load()
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    talk.draft = "Hello"
    await talk.send()
    await talk.send()
    talk.draft = "Hello you"
    await talk.send()
    server.answers["threads/send"] = nil
    talk.draft = "Hello you "
    await talk.send()
    XCTAssertNil(talk.error)
    talk.draft = "Hello you"
    await talk.send()
    let nonces = server.bodies["threads/send"]!.map { $0["clientNonce"] as! String }
    XCTAssertEqual(nonces[0], nonces[1])
    XCTAssertNotEqual(nonces[1], nonces[2])
    XCTAssertEqual(nonces[2], nonces[3])
    XCTAssertNotEqual(nonces[3], nonces[4])
  }

  func testPrompt() async {
    let question = Sample.entry(
      2, "assistant.ask", ["block": ["kind": "ask", "text": "Which city?"]], run: "r")
    server.answers["threads/get"] = { [history] in
      Sample.snapshot(history + [question], run: Sample.run("waiting_input"))
    }
    await talk.load()
    XCTAssertTrue(talk.stoppable)
    XCTAssertEqual(talk.prompt, "Answer Scout…")
    server.answers["threads/get"] = { [history] in
      Sample.snapshot(
        history + [question, Sample.entry(3, "card.answered", ["target": "e2"])], cursor: 101)
    }
    await talk.load()
    XCTAssertEqual(talk.prompt, "Message Scout")
  }

  func testApproval() async throws {
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"Personal","botSections":[]},{"id":"elsewhere","name":"Studio","groups":[],"bots":[],"botSections":[]}]}}"#
    }
    await session.refresh()
    XCTAssertTrue(session.pages.contains { $0.id == "elsewhere" })
    let block: [String: Any] = [
      "kind": "ask", "text": "Publish?", "approvalEffectId": "post",
      "actions": ["allow", "always", "deny"].map { ["id": $0, "label": $0] },
    ]
    let request = Sample.entry(
      2, "effect.requested",
      [
        "effectId": "post", "effectKind": "publish", "proposal": ["channel": "Travel"],
        "card": block,
      ], run: "r")
    let page = Sample.snapshot(history + [request], run: Sample.run("waiting_input"))
    server.answers["threads/get"] = { page }
    await talk.load()
    let row = try XCTUnwrap(talk.live?.last?.row)
    let key = try XCTUnwrap(row.prompt?.key)
    func approve() async -> Bool {
      await talk.answer(
        row: row.id, key: key, input: #"{"action":"always","fields":{},"answers":[]}"#, secret: "")
    }
    let original = talk.chat
    var moved = original
    moved.spaceId = "elsewhere"
    talk.meet(moved)
    let wrong = await approve()
    XCTAssertFalse(wrong)
    XCTAssertNil(server.bodies["threads/answer"])
    talk.meet(original)
    server.answers["threads/answer"] = { throw URLError(.timedOut) }
    let lost = await approve()
    XCTAssertFalse(lost)
    XCTAssertEqual(talk.live?.last?.row.prompt?.status, "")
    server.answers["threads/answer"] = nil
    let retry = await approve()
    XCTAssertTrue(retry)
    let duplicate = await approve()
    XCTAssertFalse(duplicate)
    let calls = try XCTUnwrap(server.bodies["threads/answer"])
    XCTAssertEqual(calls.count, 2)
    XCTAssertEqual(
      calls.last as? [String: String],
      ["botId": "b", "runId": "r", "messageId": "e2", "answer": "always"])
  }

  private func cityQuestion() async throws -> Decision {
    let ask = Sample.entry(
      2, "assistant.ask", ["block": ["kind": "ask", "text": "Which city?"]], run: "r")
    let page = Sample.snapshot(history + [ask], run: Sample.run("waiting_input"))
    server.answers["threads/get"] = { page }
    await talk.load()
    return try XCTUnwrap(talk.live?.last?.decision)
  }

  func testQuestionRetry() async throws {
    let card = try await cityQuestion()
    await card.intent("typeOther", "Paris")
    server.answers["threads/answer"] = { throw Failure.rejected("Choose another city") }
    await card.intent("confirm")
    XCTAssertEqual(card.question?.error, "Choose another city")
    XCTAssertEqual(card.question?.field?.text, "Paris")
    await card.intent("typeOther", "Rome")
    XCTAssertNil(card.error)
    XCTAssertNil(card.question?.error)
    server.answers["threads/answer"] = nil
    await card.intent("confirm")
    XCTAssertEqual(server.bodies["threads/answer"]?.last?["answer"] as? String, "Rome")
    XCTAssertEqual(server.bodies["threads/answer"]?.count, 2)
  }

  /// A question opened from Search is the live one: it settles there, whoever answers it.
  func testAnswerFound() async throws {
    let live = try await cityQuestion()
    let ask = Sample.entry(
      2, "assistant.ask", ["block": ["kind": "ask", "text": "Which city?"]], run: "r")
    let waiting = history + [ask]
    server.answers["threads/messages"] = { Sample.snapshot(waiting) }
    await talk.locate("e1")
    let card = try XCTUnwrap(talk.lines?.last?.decision)
    XCTAssertTrue(card === live)
    let settled = Sample.snapshot(
      waiting + [Sample.entry(3, "card.answered", ["target": "e2", "answer": "Rome"])], cursor: 101)
    server.answers["threads/answer"] = { [server] in
      server.answers["threads/get"] = { settled }
      return #"{"json":{"ok":true}}"#
    }
    await card.intent("typeOther", "Rome")
    await card.intent("confirm")
    XCTAssertEqual(server.bodies["threads/answer"]?.count, 1)
    let line = try XCTUnwrap(talk.lines?.first { $0.id == "e2" })
    XCTAssertNil(line.row.prompt, "The found page shows it settled")
    XCTAssertNil(line.decision, "Nor does it keep a card, or an error")
  }

  /// Reading another page meanwhile leaves the question ready for its refusal.
  func testRefusedWhileReading() async throws {
    let card = try await cityQuestion()
    await card.intent("typeOther", "Paris")
    server.answers["threads/messages"] = {
      Sample.snapshot([Sample.user(0, "Found")], group: ["olderCursor": "e0"])
    }
    server.answers["threads/answer"] = { [talk] in
      await talk!.locate("e0")
      await talk!.earlier()
      throw Failure.rejected("Choose another city")
    }
    await card.intent("confirm")
    XCTAssertEqual(server.bodies["threads/messages"]?.count, 2)
    XCTAssertEqual(card.question?.error, "Choose another city")
    XCTAssertEqual(card.question?.field?.text, "Paris")
    server.answers["threads/answer"] = nil
    await card.intent("confirm")
    XCTAssertEqual(server.bodies["threads/answer"]?.count, 2)
  }

  func testRemoteAnswerWhileEditing() async throws {
    let card = try await cityQuestion()
    await card.intent("typeOther", "Paris")
    await talk.closeCards()
    await talk.load()
    await card.intent("view")
    XCTAssertEqual(card.question?.field?.text, "Paris")
    let ask = Sample.entry(
      2, "assistant.ask", ["block": ["kind": "ask", "text": "Which city?"]], run: "r")
    let settled = Sample.snapshot(
      history + [ask, Sample.entry(3, "card.answered", ["target": "e2", "answer": "Milan"])],
      cursor: 101)
    server.answers["threads/get"] = { settled }
    await talk.load()
    await card.intent("confirm")
    XCTAssertNil(server.bodies["threads/answer"])
    XCTAssertEqual(talk.live?.last?.row.text, "Milan")
  }

  func testChannelProposal() async throws {
    let card = try await proposal(["channel": [
      "name": "Launch", "space": "Studio", "section": "Team",
      "bots": [["name": "Writer"]], "brief": "Draft the announcement",
    ] as [String: Any]])
    XCTAssertNil(card.open(.init(id: "gone", label: "Launch", spaceId: "removed")))
    XCTAssertEqual(card.error, "Could not load this chat")
    XCTAssertEqual(card.prompt.title, "Create channel?")
    XCTAssertEqual(card.prompt.actions.map(\.id), ["allow", "deny"])
    await card.send("deny")
    XCTAssertEqual(server.bodies["threads/answer"]?.last?["answer"] as? String, "deny")
  }

  private var mailDraft: [String: Any] {
    [
      "app": ["name": "Mail", "logo": NSNull()], "body": "Hello",
      "recipients": [["role": "to", "address": "team@example.invalid"]],
    ]
  }

  func testMailAtUploadCompletion() async throws {
    let card = try await proposal(["draft": mailDraft])
    card.fields["text"] = "First edit"
    talk.draft = "Shorter"
    await talk.attach(Selection(name: "plan.txt", type: "text/plain", bytes: Data("Friday".utf8)))
    server.answers["artifacts/create"] = {
      card.fields["text"] = "Second edit"
      return #"{"json":{"id":"plan"}}"#
    }
    server.answers["threads/send"] = { throw URLError(.networkConnectionLost) }
    await talk.send()
    card.fields["text"] = "After loss"
    await talk.send()
    let sends = try XCTUnwrap(server.bodies["threads/send"])
    XCTAssertEqual(sends.compactMap { ($0["draft"] as? [String: String])?["text"] }, ["Second edit", "After loss"])
    XCTAssertEqual(Set(sends.compactMap { $0["clientNonce"] as? String }).count, 1)
  }

  func testAskedAgainDuringUpload() async throws {
    let draft = mailDraft
    let card = try await proposal(["draft": draft])
    card.fields["text"] = "First"
    talk.draft = "Shorter"
    await talk.attach(Selection(name: "plan.txt", type: "text/plain", bytes: Data("Friday".utf8)))
    server.answers["artifacts/create"] = { [unowned self] in
      let again = try await self.proposal(["draft": draft, "text": "Review again"])
      again.fields["text"] = "Corrected"
      return #"{"json":{"id":"plan"}}"#
    }
    await talk.send()
    let sent = try XCTUnwrap(server.bodies["threads/send"]?.last)
    XCTAssertEqual(sent["draft"] as? [String: String], ["messageId": "e2", "text": "Corrected"])
  }

  func testReplaceEditedMail() async throws {
    var draft = mailDraft
    draft["fields"] = ["to": 1]
    let card = try await proposal(["draft": draft])
    card.fields["text"] = "New body"
    card.fields["to"] = "unfinished@"
    talk.draft = "Make it shorter"
    for failure in [Failure.rejected("Later") as Error, URLError(.networkConnectionLost)] {
      server.answers["threads/send"] = { throw failure }
      await talk.send()
      let sent = server.bodies["threads/send"]?.last
      XCTAssertEqual(sent?["draft"] as? [String: String], ["messageId": "e2", "text": "New body"])
      XCTAssertEqual(card.fields["text"], "New body")
      XCTAssertEqual(talk.draft, "Make it shorter")
    }
    // The decision changes while the attachment uploads.
    await talk.attach(Selection(name: "plan.txt", type: "text/plain", bytes: Data("Friday".utf8)))
    let next = Sample.snapshot(history + [Sample.bot(3, "Already sent")], cursor: 102)
    server.answers["threads/get"] = { next }
    server.answers["artifacts/create"] = { [unowned self] in
      await self.talk.load()
      return #"{"json":{"id":"plan"}}"#
    }
    server.answers["threads/send"] = nil
    await talk.send()
    let last = try XCTUnwrap(server.bodies["threads/send"]?.last)
    XCTAssertEqual(last["artifactIds"] as? [String], ["plan"])
    XCTAssertNil(last["draft"])
  }

  func testRetryDraft() async throws {
    var draft = mailDraft
    draft["failure"] = ["reason": "Disconnected", "disconnected": true] as [String: Any]
    let card = try await proposal(["draft": draft])
    XCTAssertTrue(card.prompt.reconnect == true)
    card.fields["text"] = " "
    await card.send("allow")
    XCTAssertNil(server.bodies["threads/answer"])
    XCTAssertEqual(card.error, "Enter a message.")
    let other = Decision(card.prompt, row: "feed", in: talk)
    other.fields["text"] = "Edited here"
    XCTAssertEqual(card.fields["text"], "Edited here")
    card.reconnectOpened = true
    card.fields["text"] = "Meet at noon"
    XCTAssertEqual(other.fields["text"], "Meet at noon")
    server.answers["threads/answer"] = { throw Failure.rejected("Try later") }
    await card.send("allow")
    XCTAssertEqual(card.error, "Try later")
    XCTAssertFalse(card.reconnectOpened)
    await talk.load()
    let reopened = try XCTUnwrap(talk.live?.last?.decision)
    XCTAssertEqual(reopened.fields["text"], "Meet at noon")
    server.answers["threads/answer"] = nil
    await reopened.send("allow")
    XCTAssertEqual(server.bodies["threads/answer"]?.count, 2)
    XCTAssertEqual(
      server.bodies["threads/answer"]?.last?["edits"] as? [String: String], ["text": "Meet at noon"]
    )
  }

  private func proposal(_ content: [String: Any]) async throws -> Decision {
    var block: [String: Any] = [
      "kind": "ask", "text": "Review", "approvalEffectId": "f",
      "actions": ["allow", "deny"].map { ["id": $0, "label": $0] },
    ]
    block.merge(content) { _, value in value }
    let entry = Sample.entry(
      2, "effect.requested",
      ["effectId": "f", "effectKind": "send", "proposal": content, "card": block], run: "r")
    let page = Sample.snapshot(history + [entry], run: Sample.run("waiting_input"))
    server.answers["threads/get"] = { page }
    await talk.load()
    if content["spawnBot"] != nil {
      let resolved = Sample.entry(
        3, "effect.resolved",
        ["effectId": "f", "decision": "approved", "answerId": "allow"], run: "r")
      let settled = Sample.snapshot(history + [entry, resolved], cursor: 101)
      server.answers["threads/get"] = { settled }
    }
    return try XCTUnwrap(talk.live?.last?.decision)
  }

  func testCreateBot() async throws {
    let card = try await proposal([
      "actions": [
        ["id": "allow", "label": "Create bot", "outcome": "created"],
        ["id": "deny", "label": "Cancel", "outcome": "cancelled"],
      ],
      "spawnBot": [
        "name": "Scout", "title": "Research", "instructions": "Read", "prompt": "Start",
        "computerMode": "",
      ]
    ])
    for invalid in ["", String(repeating: "A", count: 512)] {
      card.fields["name"] = invalid
      await card.send("allow")
      XCTAssertNotNil(card.invalid)
      XCTAssertNil(server.bodies["threads/answer"])
    }
    card.fields["name"] = "Guide"
    card.fields["instructions"] = "Plan a route"
    await card.send("allow")
    let body = try XCTUnwrap(server.bodies["threads/answer"]?.first)
    XCTAssertEqual(body["answer"] as? String, "allow")
    XCTAssertEqual(
      body["edits"] as? [String: String], ["name": "Guide", "instructions": "Plan a route"])
    XCTAssertEqual(talk.live?.last?.row.prompt?.status, "Created")
    XCTAssertEqual(talk.live?.last?.row.prompt?.key, "")
  }

  func testRevisedDraft() async throws {
    func page(_ body: String, _ subject: String, _ cursor: Int) -> String {
      let draft: [String: Any] = [
        "app": ["name": "Mail", "logo": NSNull()], "body": body, "subject": subject,
        "recipients": [["role": "to", "address": "team@example.invalid"]],
      ]
      let card: [String: Any] = [
        "kind": "ask", "text": "Send?", "draft": draft, "approvalEffectId": "f",
        "actions": [["id": "allow", "label": "Send"], ["id": "deny", "label": "Discard"]],
      ]
      let entry = Sample.entry(
        2, "effect.requested",
        ["effectId": "f", "effectKind": "send_mail", "proposal": ["body": body], "card": card],
        run: "r")
      return Sample.snapshot(history + [entry], cursor: cursor, run: Sample.run("waiting_input"))
    }
    let first = page("Original", "Monday", 100)
    server.answers["threads/get"] = { first }
    await talk.load()
    let old = try XCTUnwrap(talk.live?.last?.decision)
    old.fields["text"] = "Meet at noon"
    let revised = page("Revised", "Tuesday", 101)
    server.answers["threads/get"] = { revised }
    await talk.load()
    await old.send("allow")
    XCTAssertNil(server.bodies["threads/answer"])
    let current = try XCTUnwrap(talk.live?.last?.decision)
    XCTAssertEqual(current.fields["subject"], "Tuesday")
    XCTAssertEqual(current.fields["text"], "Meet at noon")
    let after = page("Revised", "Wednesday", 102)
    server.answers["threads/get"] = { after }
    server.answers["threads/answer"] = { throw Failure.rejected("Mailbox full") }
    await current.send("allow")
    XCTAssertEqual(talk.live?.last?.decision?.error, "Mailbox full")
    XCTAssertEqual(
      server.bodies["threads/answer"]?.first?["edits"] as? [String: String],
      ["text": "Meet at noon"])
  }

  func testLeaveDuringHold() async throws {
    let ask = Sample.entry(
      2, "assistant.ask",
      [
        "block": [
          "kind": "ask", "text": "Where?",
          "actions": [["id": "a", "label": "Paris"], ["id": "b", "label": "Rome"]],
        ]
      ], run: "r")
    let page = Sample.snapshot(history + [ask], run: Sample.run("waiting_input"))
    server.answers["threads/get"] = { page }
    await talk.load()
    let card = try XCTUnwrap(talk.live?.last?.decision)
    await card.intent("tap", "b")
    let hold = try XCTUnwrap(card.question?.timer)
    await talk.closeCards()
    await card.intent("fire", String(hold.id))
    XCTAssertNil(server.bodies["threads/answer"])
  }

  func testDiscardDeadline() async throws {
    let card = try await proposal(["draft":["app":["name":"Mail","logo":NSNull()],"body":"Hi","recipients":[["role":"to","address":"team@example.invalid"]]]])
    card.discard()
    try await Task.sleep(for:.milliseconds(5300))
    XCTAssertEqual(server.bodies["threads/answer"]?.count,1)
  }

  func testDiscard() async throws {
    let card = try await proposal([
      "draft": [
        "app": ["name": "Mail", "logo": NSNull()], "body": "Hi",
        "recipients": [["role": "to", "address": "team@example.invalid"]],
      ]
    ])
    card.discard()
    await card.disappear()
    XCTAssertTrue(card.discarding)
    card.undo()
    XCTAssertNil(server.bodies["threads/answer"])
    card.discard()
    await talk.closeCards()
    XCTAssertEqual(server.bodies["threads/answer"]?.first?["answer"] as? String, "deny")
  }

  func testDelivered() async {
    await talk.load()
    server.answers["threads/get"] = { throw URLError(.timedOut) }
    talk.draft = "Hello"
    await talk.send()
    XCTAssertEqual(talk.draft, "")
    XCTAssertNil(talk.error)
    XCTAssertFalse(talk.unreachable)
    // With the stream down, the message shows from the answer read after the send.
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(1, "Go"), Sample.user(2, "Hello")], cursor: 101)
    }
    talk.draft = "Hello"
    await talk.send()
    XCTAssertEqual(talk.rows?.map(\.text), ["Go", "Hello"])
  }

  func testRunErrorDismissal() async {
    start()
    await connected()
    server.say(
      Sample.frame(Sample.event(101, "run.started")),
      Sample.frame(Sample.event(102, "run.failed", ["error": "No model connected"])))
    await until("error", { self.talk.error == "No model connected" })
    talk.dismiss()
    XCTAssertNil(talk.error)
    await talk.load()
    XCTAssertNil(talk.error)
    server.say(
      Sample.frame(Sample.event(103, "run.started", run: "n")),
      Sample.frame(Sample.event(104, "run.failed", ["error": "Again"], run: "n")))
    await until("next", { self.talk.error == "Again" })
  }

  func testFrames() throws {
    let events = ["é👩‍🚀", "two", "three"].map { #"{"json":"\#($0)"}"# }
    let wire =
      ": ping\n\nevent: message\ndata: \(events[0])\n\n\r\n: ping\r\n\r\n"
      + "id: 4\r\ndata: \(events[1])\r\n\r\ndata: \n\ndata:\(events[2])\n\n"
    let bytes = Data(wire.utf8)
    for size in [1, 2, 3, 7, bytes.count] {
      var frames = Frames()
      var seen: [String] = []
      for start in stride(from: 0, to: bytes.count, by: size) {
        seen += frames.take(bytes[start..<min(start + size, bytes.count)])
      }
      XCTAssertEqual(seen.filter { !$0.isEmpty }, events, "chunks of \(size)")
    }
  }

  func testTransport() async throws {
    let site = try await Site()
    defer { site.stop() }
    func listen(_ path: String) throws -> AsyncThrowingStream<Data, Error> {
      HTTP.stream(post(try origin(site.address), path, body: Data("{}".utf8), token: "session"))
    }
    func refusal(_ path: String) async throws -> Failure? {
      do {
        for try await _ in try listen(path) { XCTFail("\(path) was read as a stream") }
        XCTFail("\(path) ended without an error")
      } catch { return error as? Failure }
      return nil
    }
    site.pages["/live"] = "200 OK\r\nContent-Type: text/event-stream\r\n\r\ndata: words\n\n"
    var text = ""
    for try await chunk in try listen("live") {
      text += String(decoding: chunk, as: UTF8.self)
      guard text.hasSuffix("\n\n") else { continue }
      let tasks = await HTTP.streams.allTasks
      XCTAssertEqual(tasks.last?.originalRequest?.timeoutInterval, 20)
      break
    }
    XCTAssertEqual(text, "data: words\n\n")
    let asked = try XCTUnwrap(site.asked.first?.lowercased())
    XCTAssertTrue(asked.contains("\r\naccept: text/event-stream\r\n"), asked)
    XCTAssertTrue(asked.contains("\r\nauthorization: bearer session\r\n"), asked)

    let page = "Content-Length: 13\r\n\r\ndata: words\n\n"
    site.pages["/expired"] = "401 Unauthorized\r\n" + page
    guard case .server = try await refusal("expired") else { return XCTFail("Proxy 401 expired the session") }
    site.pages["/broken"] = "503 Service Unavailable\r\n" + page
    guard case .server = try await refusal("broken") else { return XCTFail("Not a failure") }
    site.pages["/moved"] = "307 Temporary Redirect\r\nLocation: /live\r\n" + page
    guard case .server = try await refusal("moved") else { return XCTFail("Not a failure") }
    XCTAssertEqual(site.asked.count, 4, "A redirect was followed")
  }
}

/// A real server on this device: each path answers with raw HTTP.
final class Site: @unchecked Sendable {
  private let listener = try! NWListener(using: .tcp)
  private let queue = DispatchQueue(label: "site")
  var pages: [String: String] = [:]
  private(set) var asked: [String] = []
  /// The pages whose words come one letter a second.
  var slow: Set<String> = []
  var address: String { "http://127.0.0.1:\(listener.port!.rawValue)" }

  init() async throws {
    listener.newConnectionHandler = { [unowned self] connection in
      connection.start(queue: queue)
      serve(connection)
    }
    await withCheckedContinuation { ready in
      listener.stateUpdateHandler = { if case .ready = $0 { ready.resume() } }
      listener.start(queue: queue)
    }
  }
  private func serve(_ connection: NWConnection) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, _, _ in
      guard let self, let data else { return }
      let head = String(decoding: data, as: UTF8.self)
      // The body may come on its own.
      if head.hasPrefix("POST ") || head.hasPrefix("GET ") {
        asked.append(head)
        let path = String(head.split(separator: " ")[1])
        let page = "HTTP/1.1 " + (pages[path] ?? "404 Not Found\r\n\r\n")
        let words = slow.contains(path) ? page.components(separatedBy: "\r\n\r\n")[1] : ""
        // Without a length, the end of the connection ends the answer.
        connection.send(
          content: Data(page.dropLast(words.count).utf8),
          contentContext: page.hasSuffix("xx") ? .finalMessage : .defaultMessage,
          completion: .idempotent)
        for (second, letter) in words.enumerated() {
          queue.asyncAfter(deadline: .now() + Double(second + 1)) {
            connection.send(content: Data(String(letter).utf8), completion: .idempotent)
          }
        }
      }
      serve(connection)
    }
  }
  func stop() { listener.cancel() }
}

extension Talk {
  func testEarlier() async {
    let latest = Sample.snapshot([Sample.user(2, "Two")], group: ["olderCursor": "e2"])
    server.answers["threads/get"] = { latest }
    await talk.load()
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(1, " One ")]) }
    await talk.earlier()
    XCTAssertEqual(server.bodies["threads/messages"]?.last?["before"] as? String, "e2")
    server.answers["threads/get"] = { latest }
    await talk.load()
    XCTAssertEqual(talk.rows?.map(\.id), ["e1", "e2"])
    XCTAssertEqual(talk.lines?.first?.copyText, "One")
    XCTAssertFalse(talk.hasEarlier)
  }

  func testAround() async {
    await talk.load()
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(42, "Found")]) }
    await talk.locate("e42")
    let body = server.bodies["threads/messages"]?.last
    XCTAssertEqual((body?["around"] as? [String: String])?["entryId"], "e42")
    XCTAssertEqual(talk.rows?.first?.text, "Found")
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(43, "New reply")]) }
    await talk.load()
    XCTAssertEqual(talk.rows?.first?.text, "Found")
    talk.latest()
    XCTAssertEqual(talk.rows?.map(\.id), ["e43"])
    await talk.locate("missing")
    XCTAssertEqual(talk.rows?.map(\.id), ["e43"])
  }

  func testStop() async {
    server.answers["threads/get"] = { Sample.snapshot([], run: Sample.run("running")) }
    await talk.load()
    XCTAssertTrue(talk.stoppable)
    server.answers["threads/stop"] = {
      try await Task.sleep(for: .milliseconds(50))
      throw Failure.server
    }
    async let first: Void = talk.stop()
    await until("stopping") { self.talk.sending }
    await talk.stop()
    await first
    XCTAssertEqual(server.bodies["threads/stop"]?.count, 1)
    XCTAssertEqual(talk.error, "Failed to stop work")
    XCTAssertEqual(server.bodies["threads/stop"]?.last?["botId"] as? String, "b")
  }
}

extension Talk {
  func testDelayedPage() async {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(2, "Two")], group: ["olderCursor": "e2"]) }
    await talk.load()
    server.answers["threads/messages"] = { throw Failure.server }
    await talk.earlier()
    XCTAssertEqual(talk.error, "Could not load earlier messages")
    var resume: CheckedContinuation<String, Never>?
    server.answers["threads/messages"] = { await withCheckedContinuation { resume = $0 } }
    let pending = Task { await talk.earlier() }
    await until("paging") { resume != nil }
    XCTAssertTrue(talk.loadingEarlier)
    server.answers["threads/messages"] = { throw Failure.server }
    await talk.earlier()
    XCTAssertEqual(server.asked.filter { $0 == "threads/messages" }.count, 2)
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(9, "Nine")], group: ["olderCursor": "e9"]) }
    await talk.load()
    resume?.resume(returning: Sample.snapshot([Sample.user(1, "One")]))
    await pending.value
    XCTAssertEqual(talk.rows?.map(\.id), ["e9"])
    XCTAssertNil(talk.error)
    resume = nil
    server.answers["threads/messages"] = { await withCheckedContinuation { resume = $0 } }
    let jump = Task { await talk.locate("e2") }
    await until("jumping") { resume != nil }
    talk.draft = "New"
    await talk.send()
    resume?.resume(returning: Sample.snapshot([Sample.user(2, "Two")]))
    await jump.value
    XCTAssertNil(talk.focus)
    server.answers["threads/messages"] = { throw Failure.server }
    await talk.locate("e2")
    XCTAssertEqual(talk.error, "Could not open message")
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(2, "Two")], group: ["olderCursor": "e2"]) }
    await talk.locate("e2")
    XCTAssertNil(talk.error)
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(1, "One")]) }
    await talk.earlier()
    XCTAssertEqual(talk.rows?.map(\.id), ["e1", "e2"])
    talk.draft = "Return"
    await talk.send()
    XCTAssertNil(talk.focus)
  }
}

/// Answering a message, and reacting to it.
extension Talk {
  func target(_ row: Int, line: UInt = #line) throws -> Target {
    try XCTUnwrap(talk.rows?[row].target, line: line)
  }
  /// What a reaction becomes on the server: a reply that holds only the emoji.
  func reaction(_ seq: Int, _ emoji: String, to entry: String, nonce: String? = nil) -> [String: Any]
  {
    var extra: [String: Any] = ["replyTo": ["entryId": entry]]
    extra["clientNonce"] = nonce
    return Sample.user(seq, emoji, extra: extra)
  }
  var sentReactions: [[String: Any]] { server.bodies["threads/react"] ?? [] }

  func testReply() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(8, "Go"), Sample.bot(9, "Done")], group: ["olderCursor": "e8"])
    }
    await talk.load()
    talk.draft = "Why?"
    talk.answer(try target(0))
    XCTAssertEqual(talk.reply?.text, "Go")
    talk.answer(try target(1))
    XCTAssertEqual(talk.reply?.text, "Done", "The last one chosen wins")
    talk.answer(nil)
    XCTAssertNil(talk.reply)
    XCTAssertEqual(talk.draft, "Why?")

    // It keeps naming its message whatever the page shows meanwhile.
    talk.answer(try target(1))
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(1, "First")]) }
    await talk.earlier()
    await talk.locate("e1")
    XCTAssertEqual(talk.rows?.map(\.text), ["First"])
    XCTAssertTrue(session.conversation(with: Sample.chat("b", "Scout")).reply?.text == "Done")
    server.answers["threads/send"] = {
      XCTAssertNil(self.talk.reply, "The banner closes at once")
      return #"{"json":{"seq":101}}"#
    }
    server.answers["threads/get"] = {
      Sample.snapshot(
        [
          Sample.user(8, "Go"), Sample.bot(9, "Done"),
          Sample.user(10, "Why?", extra: ["replyTo": ["entryId": "e9"]]),
        ], cursor: 101)
    }
    await talk.send()
    let sent = try XCTUnwrap(server.bodies["threads/send"]?.last)
    XCTAssertEqual(sent["replyToMessageId"] as? String, "e9")
    XCTAssertNil(sent["replyQuote"], "The live page holds the words")
    XCTAssertEqual(sent["text"] as? String, "Why?")
    XCTAssertNil(talk.reply)
    XCTAssertEqual(talk.rows?.last?.quote, "Done")

    talk.draft = "And then?"
    await talk.send()
    XCTAssertNil(server.bodies["threads/send"]?.last?["replyToMessageId"], "It answers only once")
  }

  /// An older message is not on the live page: its words leave with the reply, for the quote to stay.
  func testReplyFound() async throws {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(50, "New")]) }
    await talk.load()
    let whole = String(repeating: "a", count: 2000)
    server.answers["threads/messages"] = {
      Sample.snapshot([
        Sample.bot(6, [Sample.text(" **Found**\nit "), Sample.link("https://example.com", "compact")]), Sample.bot(7, whole), Sample.bot(8, whole + "a"),
        Sample.user(9, "", extra: ["blocks": [Sample.image("a")]]),
        Sample.user(10, "", extra: ["blocks": [Sample.text("Look"), Sample.image("b")]]),
        Sample.user(50, "New"),
      ])
    }
    for row in 0..<8 {
      await talk.locate("e6")
      XCTAssertEqual(talk.rows?.count, 8)
      talk.answer(try target(row))
      talk.draft = "Why?"
      await talk.send()
    }
    let sent = server.bodies["threads/send"]!
    XCTAssertEqual(
      sent.map { $0["replyToMessageId"] as? String }, ["e6", "e6", "e7", "e8", "e9", "e10", "e10", "e50"])
    // Only a whole message: the bot reads the quote alone, and would miss the rest or the image.
    // It never reads a link's card.
    XCTAssertEqual(
      sent.map { $0["replyQuote"] as? String }, ["**Found**\nit", "**Found**\nit", whole, nil, nil, nil, nil, nil])
  }

  func testPhotoEcho() async throws {
    await session.refresh()
    let media = try XCTUnwrap(session.media)
    let size = CGSize(width: 80, height: 40)
    let image = UIGraphicsImageRenderer(size: size).pngData { context in
      UIColor.blue.setFill()
      context.fill(CGRect(origin: .zero, size: size))
    }
    await talk.load()
    await talk.attach(Selection(name: "sea.png", type: "image/png", bytes: image, photo: true))
    talk.answer(Target(id: "past", text: "Earlier", reacts: false, quote: "Earlier"))
    var shown: UIImage?
    server.answers["artifacts/create"] = { [unowned self] in
      let row = try XCTUnwrap(self.talk.lines?.last?.row)
      XCTAssertEqual(row.quote, "“Earlier”")
      let photo = try XCTUnwrap(row.images?.first)
      shown = try await media.picture(photo, in: self.talk.chat, filling: size, .middle)
      return #"{"json":{"id":"sea"}}"#
    }
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(1, "", extra: ["blocks": [Sample.image("sea", "sea.png")]])])
    }
    await talk.send()
    let echoed = try XCTUnwrap(talk.lines?.last?.row.images?.first)
    XCTAssertEqual(echoed.id, "sea")
    XCTAssertNotNil(shown)
    XCTAssertTrue(media.held(echoed, filling: size, .middle) === shown)
    await session.logout(revoke: false)
  }

  func testPickingDuringStop() async {
    server.answers["threads/get"] = { Sample.snapshot([], run: Sample.run("running")) }
    await talk.load()
    talk.picking = true
    server.answers["threads/stop"] = { [unowned self] in
      await self.talk.attach(Selection(name: "a.txt", type: "text/plain", bytes: Data([1])))
      return #"{"json":{}}"#
    }
    await talk.stop()
    XCTAssertEqual(talk.pending.map(\.name), ["a.txt"])
  }

  func testEmptyFile() async {
    await talk.attach(Selection(name: "empty.txt", type: "text/plain", bytes: Data()))
    XCTAssertEqual(talk.skips, ["empty.txt (empty file)"])
    XCTAssertFalse(talk.canSend)
  }

  func testPhotoLeaves() async throws {
    let image = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 300)).pngData { context in
      UIColor.blue.setFill()
      context.fill(CGRect(x: 0, y: 0, width: 600, height: 300))
    }
    await talk.attach(Selection(name: "sea.png", type: "image/png", bytes: image, photo: true))
    XCTAssertEqual(talk.pending.first?.preview?.size.width, 192)
    var other = talk.chat
    other.spaceId = "other"
    XCTAssertTrue(session.conversation(with: other).pending.isEmpty)
    XCTAssertTrue(talk.pending.isEmpty)
  }

  func testAttachments() async throws {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go")]) }
    await talk.load()
    talk.answer(try target(0))
    let bytes = Data((0...50_000).map { UInt8(truncatingIfNeeded: $0) })
    let file = Selection(name: "note.txt", type: "text/plain", bytes: bytes)
    await talk.attach(Selection(name: "unknown.exe", type: "", bytes: Data()))
    await talk.attach(Selection(name: "big.txt", type: "", bytes: Data(count: 10_485_761)))
    for _ in 0..<10 { await talk.attach(file) }
    XCTAssertEqual(talk.pending.count, 4)
    XCTAssertEqual(
      talk.skips.prefix(2), ["unknown.exe (unsupported type)", "big.txt (over 10 MiB)"])
    XCTAssertEqual(talk.skips.filter { $0 == "note.txt (max 4 attachments)" }.count, 6)
    talk.pending.removeFirst(3)
    talk.picking = true
    XCTAssertFalse(talk.canSend)
    talk.picking = false
    XCTAssertTrue(talk.canSend)
    server.answers["artifacts/create"] = { [unowned self] in
      XCTAssertEqual(self.talk.lines?.last?.row.files?.first?.name, "note.txt")
      XCTAssertEqual(self.talk.lines?.last?.row.files?.first?.size, bytes.count)
      return #"{"json":{"id":"a"}}"#
    }
    server.answers["threads/send"] = { [unowned self] in
      XCTAssertEqual(self.talk.lines?.last?.row.files?.first?.name, "note.txt")
      throw URLError(.timedOut)
    }
    await talk.send()
    XCTAssertTrue(talk.lines?.flatMap { $0.row.files ?? [] }.isEmpty == true)
    XCTAssertEqual(talk.pending.count, 1)
    XCTAssertEqual(talk.reply?.id, "e1")
    server.answers["threads/get"] = {
      Sample.snapshot([
        Sample.user(1, "Go"),
        Sample.user(2, "", extra: ["blocks": [Sample.file("a", "note.txt", "text/plain")]])
      ])
    }
    await talk.load()
    server.answers["threads/send"] = nil
    await talk.send()
    XCTAssertTrue(talk.pending.isEmpty)
    XCTAssertEqual(talk.lines?.flatMap { $0.row.files ?? [] }.map(\.id), ["a"])
    let uploads = try XCTUnwrap(server.bodies["artifacts/create"])
    XCTAssertEqual(uploads.count, 1)
    let encoded = try XCTUnwrap(uploads.first?["contentBase64"] as? String)
    XCTAssertEqual(Data(base64Encoded: encoded), bytes)
    let sent = try XCTUnwrap(server.bodies["threads/send"])
    XCTAssertEqual(sent.count, 2)
    XCTAssertEqual(sent.last?["artifactIds"] as? [String], ["a"])
    XCTAssertEqual(sent.first?["clientNonce"] as? String, sent.last?["clientNonce"] as? String)
  }

  func testReplyFailure() async throws {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go"), Sample.bot(2, "Done")]) }
    await talk.load()
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    talk.draft = "Why?"
    for goal in [1, 1, 0, 1, nil, 1] {
      talk.answer(try goal.map { try target($0) })
      await talk.send()
      XCTAssertEqual(talk.draft, "Why?")
      XCTAssertEqual(talk.reply?.id, goal.map { "e\($0 + 1)" })
      XCTAssertEqual(talk.error, "Failed to send message")
    }
    server.answers["threads/send"] = nil
    await talk.send()
    XCTAssertNil(talk.reply)
    // Said again on purpose once it left, it is a new message.
    talk.draft = "Why?"
    talk.answer(try target(1))
    await talk.send()
    let sent = server.bodies["threads/send"]!
    XCTAssertEqual(
      sent.map { $0["replyToMessageId"] as? String },
      ["e2", "e2", "e1", "e2", nil, "e2", "e2", "e2"])
    // The server may hold an attempt whose answer was lost: each message keeps its own nonce.
    let nonces = sent.map { $0["clientNonce"] as! String }
    XCTAssertEqual(Set([0, 1, 3, 5, 6].map { nonces[$0] }).count, 1)
    XCTAssertEqual(Set([0, 2, 4, 7].map { nonces[$0] }).count, 4)
  }

  /// What is written while a message leaves stays, and never ends up under the other's quote.
  func testReplyFailureMeanwhile() async throws {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go"), Sample.bot(2, "Done")]) }
    await talk.load()
    func fail(_ first: Int?, then second: Int?, words: String) async throws -> String? {
      talk.draft = "First"
      talk.answer(try first.map { try target($0) })
      let next = try second.map { try target($0) }
      server.answers["threads/send"] = {
        self.talk.answer(next)
        self.talk.draft = words
        throw URLError(.timedOut)
      }
      await talk.send()
      return talk.reply?.id
    }
    for (first, second, quote) in [
      (0, 1, nil), (0, nil, nil), (nil, 1, nil), (0, 0, "e1"), (nil, nil, nil),
    ] as [(Int?, Int?, String?)] {
      let kept = try await fail(first, then: second, words: "Second")
      XCTAssertEqual(kept, quote, "\(first as Int?) then \(second as Int?)")
      XCTAssertEqual(talk.draft, "First\nSecond")
    }
    // With no new words the failed message comes back as it was, as in Expo.
    for (first, second, quote) in [(0, 1, "e1"), (0, nil, "e1"), (nil, 1, nil)]
      as [(Int?, Int?, String?)]
    {
      let kept = try await fail(first, then: second, words: " ")
      XCTAssertEqual(kept, quote, "\(first as Int?) then \(second as Int?)")
      XCTAssertEqual(talk.draft, "First")
    }
  }

  func testReact() async throws {
    start()
    await connected()
    await talk.load()
    var resume: CheckedContinuation<Void, Never>?
    server.answers["threads/react"] = {
      await withCheckedContinuation { resume = $0 }
      return #"{"json":{"ok":true}}"#
    }
    let tap = Task { await talk.react("👍", to: try target(0)) }
    await until("sent") { resume != nil }
    XCTAssertEqual(talk.rows?.map(\.text), ["Go"])
    XCTAssertEqual(talk.rows?[0].reactions, [Reaction(emoji: "👍", count: 1)], "It shows at once")
    XCTAssertEqual(talk.reacted, 0)
    let body = try XCTUnwrap(sentReactions.first)
    XCTAssertEqual(body["botId"] as? String, "b")
    XCTAssertEqual(body["messageId"] as? String, "e1")
    XCTAssertEqual(body["reaction"] as? String, "👍")
    let nonce = try XCTUnwrap(body["clientNonce"] as? String)

    // A page read before the server took it does not take it away.
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, "Go")], cursor: 100) }
    await talk.load()
    XCTAssertEqual(talk.rows?[0].reactions.first?.count, 1)
    // The stream can say it back before the call ends. It counts once, and another's adds up.
    server.say(Sample.appended(101, [reaction(2, "👍", to: "e1", nonce: nonce)], run: nil))
    server.say(Sample.appended(102, [reaction(3, "👍", to: "e1", nonce: "other")], run: nil))
    server.say(Sample.appended(103, [reaction(4, "🎉", to: "e1", nonce: "last")], run: nil))
    let all = [Reaction(emoji: "👍", count: 2), Reaction(emoji: "🎉", count: 1)]
    await until("all") { self.talk.rows?[0].reactions.last?.emoji == "🎉" }
    XCTAssertEqual(talk.rows?[0].reactions, all)
    XCTAssertEqual(talk.rows?.count, 1)
    resume?.resume()
    try await tap.value
    XCTAssertEqual(talk.rows?[0].reactions, all)
    XCTAssertEqual(talk.reacted, 1)
    XCTAssertNil(talk.error)

    // One on a conversation since cleared never shows as a message.
    server.answers["threads/react"] = nil
    let gone = try target(0)
    var clear = Sample.entry(5, "clear", [:])
    clear["parentId"] = NSNull()
    server.say(Sample.appended(104, [clear], run: nil))
    await until("cleared") { self.talk.rows?.map(\.text) == ["Conversation cleared"] }
    await talk.react("🎉", to: gone)
    XCTAssertEqual(talk.rows?.map(\.text), ["Conversation cleared"])
  }

  func testReactRefused() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(1, "Go"), self.reaction(2, "👍", to: "e1", nonce: "old")])
    }
    await talk.load()
    server.answers["threads/react"] = {
      XCTAssertEqual(
        self.talk.rows?[0].reactions,
        [Reaction(emoji: "👍", count: 1), Reaction(emoji: "❤️", count: 1)])
      throw Failure.rejected("Resource not found")
    }
    await talk.react("❤️", to: try target(0))
    XCTAssertEqual(talk.rows?[0].reactions, [Reaction(emoji: "👍", count: 1)])
    XCTAssertEqual(talk.error, "Resource not found")
    server.answers["threads/react"] = { throw URLError(.timedOut) }
    await talk.react("👍", to: try target(0))
    XCTAssertEqual(talk.rows?[0].reactions, [Reaction(emoji: "👍", count: 1)])
    XCTAssertEqual(talk.error, "Could not update reaction")
    XCTAssertEqual(talk.reacted, 0)
    // The next one that works leaves no old error behind.
    server.answers["threads/react"] = nil
    await talk.react("👍", to: try target(0))
    XCTAssertNil(talk.error)
    XCTAssertEqual(talk.rows?[0].reactions, [Reaction(emoji: "👍", count: 2)])
  }

  func testReactOrder() async throws {
    await talk.load()
    var waiting: [CheckedContinuation<Void, Never>] = []
    server.answers["threads/react"] = {
      if waiting.count < 3 { await withCheckedContinuation { waiting.append($0) } }
      return #"{"json":{"ok":true}}"#
    }
    let goal = try target(0)
    let taps = ["👍", "👍", "❤️", "😂"].map { emoji in Task { await talk.react(emoji, to: goal) } }
    await until("shown") { self.talk.rows?[0].reactions.map(\.emoji) == ["👍", "❤️", "😂"] }
    XCTAssertEqual(sentReactions.count, 1, "One at a time")
    for count in 1...3 {
      await until("sent \(count)") { waiting.count == count }
      waiting[count - 1].resume()
    }
    for tap in taps { await tap.value }
    XCTAssertEqual(sentReactions.map { $0["reaction"] as? String }, ["👍", "❤️", "😂"])
    XCTAssertEqual(Set(sentReactions.map { $0["clientNonce"] as! String }).count, 3)
    XCTAssertEqual(talk.rows?[0].reactions.map(\.count), [1, 1, 1])
  }

  func testReactFound() async throws {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(50, "New")]) }
    start()
    await connected()
    server.answers["threads/messages"] = {
      Sample.snapshot([Sample.user(7, "Found")], group: ["olderCursor": "e7"])
    }
    await talk.locate("e7")
    let goal = try target(0)
    await talk.react("🎉", to: goal)
    XCTAssertEqual(talk.rows?.map(\.text), ["Found"])
    XCTAssertEqual(talk.rows?[0].reactions, [Reaction(emoji: "🎉", count: 1)])
    let nonce = try XCTUnwrap(sentReactions.first?["clientNonce"] as? String)
    // Said back, it stays through what redraws the page: another reaction, then earlier messages.
    server.say(Sample.appended(101, [reaction(51, "🎉", to: "e7", nonce: nonce)], run: nil))
    await until("said back") { self.talk.live?.count == 2 }
    await talk.react("👍", to: goal)
    XCTAssertEqual(talk.rows?[0].reactions.map(\.count), [1, 1])
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(6, "Before")]) }
    await talk.earlier()
    XCTAssertEqual(talk.rows?.map(\.text), ["Before", "Found"])
    XCTAssertEqual(talk.rows?[1].reactions.map(\.emoji), ["🎉", "👍"])
    XCTAssertEqual(talk.focus, "e7")
    server.answers["threads/react"] = { throw URLError(.timedOut) }
    await talk.react("😮", to: goal)
    XCTAssertEqual(talk.rows?[1].reactions.map(\.emoji), ["🎉", "👍"])
  }

  /// The live page and one found by search each hold reactions the other needs, or must not show.
  func testReactAcross() async throws {
    var recent = [Sample.user(10, "New"), reaction(11, "👍", to: "e10")]
    server.answers["threads/get"] = { Sample.snapshot(recent) }
    start()
    await connected()
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(1, "Found")]) }
    await talk.locate("e1")
    XCTAssertEqual(talk.rows?.map(\.id), ["e1"], "A reaction to a message elsewhere is no message")
    XCTAssertFalse(talk.joinsLive)
    let goal = try target(0)
    await talk.react("👍", to: goal)
    let one = [Reaction(emoji: "👍", count: 1)]
    XCTAssertEqual(talk.rows?.map(\.reactions), [one])
    XCTAssertEqual(talk.live?.map(\.id), ["e10"])

    // Opened again, the found page says it back before the live one does.
    let nonce = try XCTUnwrap(sentReactions.first?["clientNonce"] as? String)
    let mine = reaction(12, "👍", to: "e1", nonce: nonce)
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(1, "Found"), mine]) }
    await talk.locate("e1")
    XCTAssertEqual(talk.rows?.map(\.reactions), [one])
    server.say(Sample.appended(101, [mine], run: nil))
    // Another person's shows on the found page as it arrives.
    let theirs = reaction(13, "🎉", to: "e1", nonce: "other")
    server.say(Sample.appended(102, [theirs], run: nil))
    await until("another's") { self.talk.rows?[0].reactions.count == 2 }
    XCTAssertEqual(talk.rows?.map(\.reactions), [one + [Reaction(emoji: "🎉", count: 1)]])

    // So does one read again after a drop.
    recent += [mine, theirs, reaction(14, "❤️", to: "e1")]
    server.answers["threads/get"] = { Sample.snapshot(recent, cursor: 103) }
    await talk.load()
    XCTAssertEqual(talk.rows?[0].reactions.map(\.emoji), ["👍", "🎉", "❤️"])
  }

  /// A reaction to the words of a pile parts it: every image stays on the found page.
  func testReactPile() async throws {
    server.answers["threads/get"] = { Sample.snapshot([Sample.user(10, "New")]) }
    await talk.load()
    let words = ["blocks": [Sample.text("Two of them"), Sample.image("a")]]
    server.answers["threads/messages"] = {
      Sample.snapshot([
        Sample.user(1, "", extra: words), Sample.user(2, "", extra: ["blocks": [Sample.image("b")]]),
      ])
    }
    await talk.locate("e1")
    func piles() -> [[String]] { talk.rows?.compactMap { $0.images?.map(\.id) } ?? [] }
    XCTAssertEqual(piles(), [["a", "b"]])
    server.answers["threads/react"] = {
      XCTAssertEqual(piles(), [["a"], ["b"]])
      throw Failure.rejected("Resource not found")
    }
    await talk.react("👍", to: try target(0))
    XCTAssertEqual(sentReactions.count, 1)
    XCTAssertEqual(piles(), [["a", "b"]], "Taken back")
  }

  /// A message on both pages counts a reaction once on each, whichever the server says it back to.
  func testReactShared() async throws {
    let both = [Sample.user(1, "Go")]
    server.answers["threads/get"] = { Sample.snapshot(both) }
    await talk.load()
    server.answers["threads/messages"] = { Sample.snapshot(both) }
    await talk.locate("e1")
    await talk.react("👍", to: try target(0))
    let nonce = try XCTUnwrap(sentReactions.first?["clientNonce"] as? String)
    server.answers["threads/messages"] = {
      Sample.snapshot(both + [self.reaction(2, "👍", to: "e1", nonce: nonce)])
    }
    await talk.locate("e1")
    let one = [Reaction(emoji: "👍", count: 1)]
    XCTAssertEqual(talk.rows?.map(\.reactions), [one])
    await talk.load()
    XCTAssertEqual(talk.live?.map(\.row.reactions), [one])
    // The search page is gone, the live one has not heard yet.
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(0, "Before")]) }
    await talk.locate("e0")
    await talk.load()
    XCTAssertEqual(talk.live?.map(\.row.reactions), [one])
  }
}
