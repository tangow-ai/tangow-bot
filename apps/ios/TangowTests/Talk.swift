import XCTest

@testable import Tangow

/// A server the tests script: each path answers from a queue, and streams are fed by hand.
@MainActor final class Server {
  var asked: [String] = []
  var bodies: [String: [[String: Any]]] = [:]
  var answers: [String: () async throws -> String] = [:]
  var feeds: [AsyncThrowingStream<Data, Error>.Continuation] = []
  var opened = XCTestExpectation(description: "stream")
  private(set) var closed = 0

  func reply(_ request: URLRequest) async throws -> Data {
    let path = String(request.url!.path.dropFirst("/rpc/".count))
    asked.append(path)
    let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: Any]
    bodies[path, default: []].append(body?["json"] as? [String: Any] ?? [:])
    return Data(try await (answers[path]?() ?? #"{"json":{"ok":true}}"#).utf8)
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
    server.answers["me"] = { #"{"json":{"spaceId":"s"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[]},"spaces":[{"id":"s","botSections":[]}]}}"#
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
    XCTAssertEqual(talk.prompt, "Answer Scout…")
    server.answers["threads/get"] = { [history] in
      Sample.snapshot(
        history + [question, Sample.entry(3, "card.answered", ["target": "e2"])], cursor: 101)
    }
    await talk.load()
    XCTAssertEqual(talk.prompt, "Message Scout")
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
    let request = post(try origin("localhost"), "rpc/threads/subscribe", body: Data())
    let streaming = HTTP.streaming(request)
    XCTAssertEqual(streaming.value(forHTTPHeaderField: "Accept"), "text/event-stream")
    XCTAssertGreaterThan(streaming.timeoutInterval, 8)
  }
}
