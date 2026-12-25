import XCTest

@testable import Tangow

/// Speaks for the microphone.
@MainActor final class Voice {
  var available = true
  var access: () async -> Speech.Access = { .granted }
  private(set) var asked: [[String]] = []
  private(set) var closed = 0
  private(set) var waits: [Duration] = []
  /// A wait of this length ends at once.
  var due: Duration?
  private var feed: AsyncThrowingStream<Speech.Heard, Error>.Continuation?

  var speech: Speech {
    Speech(
      available: { self.available }, locales: { ["en-US", "fr-FR", "fr-CA"] },
      access: { await self.access() },
      listen: { locales in
        self.asked.append(locales)
        return AsyncThrowingStream { feed in
          self.feed = feed
          feed.onTermination = { _ in Task { @MainActor in self.closed += 1 } }
        }
      },
      wait: { duration in
        self.waits.append(duration)
        if duration != self.due { try await Task.sleep(for: .seconds(100)) }
      })
  }
  /// Until somebody listens: the engine first chooses the language.
  func listened(_ times: Int) async {
    for _ in 0..<400 where asked.count < times || waits.count < 2 { try? await Task.sleep(for: .milliseconds(5)) }
  }
  func say(_ words: String, final: Bool = false) async {
    feed?.yield(.words(words, final: final))
    await rest()
  }
  func loud(_ level: Float) async {
    feed?.yield(.level(level))
    await rest()
  }
  func fail() async {
    feed?.finish(throwing: CancellationError())
    await rest()
  }
  func rest() async { try? await Task.sleep(for: .milliseconds(40)) }
}

@MainActor final class Dictating: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  let voice = Voice()
  var session: Session!
  var talk: Conversation!
  var dictation: Dictation { talk.dictation }

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    session = Session(
      store: store, transport: server.reply, stream: server.stream, speech: voice.speech)
    talk = session.conversation(with: Sample.chat("b", "Scout"))
    await dictation.check()
  }
  override func tearDown() async throws {
    dictation.cancel()
    session = nil
    talk = nil
    try store.clear()
  }
  /// Starts, and waits for the microphone unless it will not open.
  func start(refused: Bool = false) async {
    let times = voice.asked.count + (refused ? 0 : 1)
    dictation.start()
    if !refused { await voice.listened(times) }
    await voice.rest()
  }

  func testInsert() async {
    talk.draft = "Note:"
    await start()
    XCTAssertTrue(dictation.on)
    XCTAssertNil(dictation.level)
    await voice.loud(0.4)
    XCTAssertEqual(dictation.level, 0.4)
    await voice.say("buy")
    await voice.say("buy bread")
    XCTAssertEqual([dictation.settled, dictation.guess], ["", "buy bread"])
    await voice.say("Buy bread", final: true)
    XCTAssertEqual([dictation.settled, dictation.guess], ["Buy bread", ""])
    await voice.say(" and milk")
    XCTAssertEqual([dictation.settled, dictation.guess], ["Buy bread", "and milk"])
    XCTAssertEqual(dictation.prefix, "Note: ")
    dictation.insert()
    XCTAssertFalse(dictation.on)
    XCTAssertEqual(talk.draft, "Note: Buy bread and milk")
    XCTAssertEqual(talk.landing?.caret, 24)
    XCTAssertTrue(server.asked.isEmpty, "Nothing is sent")
    await voice.say("and milk please", final: true)
    XCTAssertEqual(talk.draft, "Note: Buy bread and milk", "Too late")
    XCTAssertEqual(voice.closed, 1)
  }

  /// The recognizer ends a segment after a pause, and may say so again when it closes.
  func testSaidTwice() async {
    await start()
    await voice.say("yes")
    await voice.say("yes", final: true)
    await voice.say("yes", final: true)
    XCTAssertEqual(dictation.settled, "yes")
    await voice.say("yes")
    await voice.say("yes", final: true)
    XCTAssertEqual(dictation.settled, "yes yes", "The person said it again")
  }

  func testCancel() async {
    talk.draft = "Note:  "
    await start()
    await voice.say("never mind", final: true)
    dictation.cancel()
    await voice.say("really")
    XCTAssertFalse(dictation.on)
    XCTAssertEqual(talk.draft, "Note:  ")
    XCTAssertNil(talk.landing)
    XCTAssertEqual(voice.closed, 1)
    await start()
    XCTAssertEqual([dictation.settled, dictation.guess, dictation.prefix], ["", "", "Note:  "])
    XCTAssertNil(dictation.level)
  }

  func testLeavingTheApp() async {
    var answer: CheckedContinuation<Speech.Access, Never>?
    voice.access = { await withCheckedContinuation { answer = $0 } }
    await start(refused: true)
    dictation.away(.inactive)
    XCTAssertTrue(dictation.on, "The permission prompt does that")
    answer?.resume(returning: .granted)
    await voice.listened(1)
    dictation.away(.active)
    XCTAssertTrue(dictation.on)
    dictation.away(.inactive)
    XCTAssertFalse(dictation.on)
    await voice.rest()
    XCTAssertEqual(voice.closed, 1)

    await start(refused: true)
    dictation.away(.background)
    XCTAssertFalse(dictation.on)
    answer?.resume(returning: .granted)
    await voice.rest()
    XCTAssertEqual(voice.asked.count, 1, "Allowed too late, nobody listens")
  }

  func testRefusal() async {
    talk.draft = "Note"
    voice.access = { .refused }
    await start(refused: true)
    XCTAssertFalse(dictation.on)
    XCTAssertFalse(dictation.refused, "The person just said no")
    voice.access = { .refusedBefore }
    await start(refused: true)
    XCTAssertFalse(dictation.on)
    XCTAssertTrue(dictation.refused)
    XCTAssertEqual(talk.draft, "Note")
    XCTAssertTrue(voice.asked.isEmpty)
  }

  func testInterrupted() async {
    talk.draft = "Note:"
    await start()
    await voice.fail()
    XCTAssertFalse(dictation.on)
    XCTAssertEqual(talk.draft, "Note:")
    await start()
    await voice.say("Buy bread", final: true)
    await voice.say("and")
    await voice.fail()
    XCTAssertFalse(dictation.on)
    XCTAssertEqual(talk.draft, "Note: Buy bread and")
    XCTAssertNil(talk.landing, "The keyboard stays as it was")
  }

  func testLimits() async {
    await start()
    XCTAssertEqual(Set(voice.waits), [.seconds(60), .seconds(300)])
    await voice.say("one")
    XCTAssertEqual(voice.waits.filter { $0 == .seconds(60) }.count, 2, "Words start the minute again")
    voice.due = .seconds(60)
    await voice.say("one two")
    XCTAssertFalse(dictation.on)
    XCTAssertEqual(talk.draft, "one two")
    voice.due = .seconds(300)
    await start()
    await voice.rest()
    XCTAssertFalse(dictation.on)
    XCTAssertEqual(talk.draft, "one two")
  }

  func testLanguage() async {
    await start()
    XCTAssertEqual(voice.asked, [["en-US"]])
    dictation.cancel()
    server.answers["threads/get"] = {
      Sample.snapshot([
        Sample.user(1, "Est-ce que tu peux regarder les vols pour Lyon ?"), Sample.bot(2, "The one"),
      ])
    }
    await talk.load()
    await start()
    XCTAssertEqual(voice.asked.last, ["fr-FR", "en-US"])
    dictation.cancel()
    talk.draft = "What is the best way to do this for you and the team?"
    await start()
    XCTAssertEqual(voice.asked.last, ["en-US"])
  }

  func testUnavailable() async {
    XCTAssertTrue(dictation.available)
    voice.available = false
    await dictation.check()
    XCTAssertFalse(dictation.available)
    await start(refused: true)
    XCTAssertFalse(dictation.on)
  }

  func testSignOut() async {
    await start()
    await session.logout(revoke: false)
    XCTAssertFalse(dictation.on)
    await voice.rest()
    XCTAssertEqual(voice.closed, 1)
  }
}
