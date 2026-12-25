import XCTest

@testable import Tangow

/// The message field in a real window: what is typed, the `@` list over it and dictation in it.
@MainActor final class Composing: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  let voice = Voice()
  var session: Session!
  var talk: Conversation!
  var window: UIWindow!
  var screen: ThreadController!
  var field: UITextView!

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    let bots = (0..<12).map {
      ["id": "b\($0)", "spaceId": "s", "name": $0 == 0 ? "Atlas" : "Ivy \($0)", "preview": ""]
    }
    let list = Sample.json([
      "json": [
        "current": ["id": "s", "bots": bots, "groups": [Sample.group(["spaceId": "s"])]],
        "spaces": [["id": "s", "name": "Studio", "botSections": []]],
      ]
    ])
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { list }
    let words = String(repeating: "A sentence that fills the line and wraps. ", count: 6)
    server.answers["threads/get"] = {
      Sample.snapshot((1...60).map { $0 % 2 == 1 ? Sample.user($0, "Go") : Sample.bot($0, words) })
    }
    session = Session(
      store: store, transport: server.reply, stream: server.stream, speech: voice.speech)
    await session.refresh()
    let all = session.pages.flatMap(\.sections).flatMap(\.rows)
    talk = session.conversation(with: try XCTUnwrap(all.first { $0.id == "g" }))
    screen = ThreadController(talk)
    window = UIWindow(windowScene: UIApplication.shared.connectedScenes.first as! UIWindowScene)
    window.rootViewController = screen
    window.makeKeyAndVisible()
    await talk.load()
    await talk.dictation.check()
    await rest()
    field = try XCTUnwrap(find(screen.view))
  }
  override func tearDown() async throws {
    talk.dictation.cancel()
    window.isHidden = true
    window.rootViewController = nil
    (window, screen, field, talk) = (nil, nil, nil, nil)
    try? await Task.sleep(for: .milliseconds(50))
    session = nil
    try store.clear()
  }
  private func find(_ view: UIView) -> UITextView? {
    view as? UITextView ?? view.subviews.lazy.compactMap(find).first
  }
  func rest(_ milliseconds: Int = 80) async {
    window.layoutIfNeeded()
    try? await Task.sleep(for: .milliseconds(milliseconds))
    window.layoutIfNeeded()
  }
  func until(_ what: String, _ done: @escaping () -> Bool, line: UInt = #line) async {
    for _ in 0..<200 where !done() { await rest(10) }
    XCTAssertTrue(done(), what, line: line)
  }
  func pick(_ name: String) async throws {
    for _ in 0..<100 where talk.mentions.options.isEmpty { await rest(10) }
    await talk.mentions.choose(
      try XCTUnwrap(talk.mentions.options.first { $0.name == name }))
    await rest()
  }
  /// The words drawn heavier than the others.
  var bold: [String] {
    var found: [String] = []
    let text = field.attributedText!
    let plain = UIFont.preferredFont(forTextStyle: .body).fontName
    text.enumerateAttribute(.font, in: NSRange(location: 0, length: text.length)) { font, range, _ in
      if (font as! UIFont).fontName != plain {
        found.append((text.string as NSString).substring(with: range))
      }
    }
    return found
  }
  var caret: Int { field.selectedRange.location }

  func testPick() async throws {
    field.becomeFirstResponder()
    field.insertText("Hi @at")
    XCTAssertEqual(talk.draft, "Hi @at", "Nothing waits for the engine")
    try await pick("Atlas")
    XCTAssertEqual([field.text, talk.draft], ["Hi @Atlas ", "Hi @Atlas "])
    XCTAssertEqual(caret, 10)
    XCTAssertEqual(bold.joined(), "@Atlas")
    field.insertText("and you")
    XCTAssertEqual(bold.joined(), "@Atlas", "What follows is not part of the name")
    await rest()
    XCTAssertEqual(bold.joined(), "@Atlas")
    XCTAssertEqual(caret, 17)
    field.selectedRange = NSRange(location: 6, length: 0)
    field.deleteBackward()
    await rest()
    XCTAssertEqual(field.text, "Hi @Alas and you")
    await until("A name that was changed is only words") { self.bold == [] }
    XCTAssertEqual(caret, 5)
  }

  func testUndo() async throws {
    field.becomeFirstResponder()
    field.insertText("@at")
    try await pick("Atlas")
    XCTAssertEqual(field.text, "@Atlas ")
    let undo = try XCTUnwrap(field.undoManager)
    XCTAssertTrue(undo.canUndo)
    undo.undo()
    await rest()
    XCTAssertTrue(["@at", ""].contains(field.text), field.text)
    XCTAssertEqual(talk.draft, field.text)
    await until("no name") { self.bold == [] }
  }

  /// A Japanese word being composed, or an accent waiting for its letter.
  func testMarkedText() async throws {
    field.becomeFirstResponder()
    field.insertText("@at")
    try await pick("Atlas")
    field.setMarkedText("にほ", selectedRange: NSRange(location: 2, length: 0))
    await rest()
    XCTAssertNotNil(field.markedTextRange)
    XCTAssertEqual(talk.draft, "@Atlas にほ")
    field.setMarkedText("日本", selectedRange: NSRange(location: 2, length: 0))
    await rest()
    XCTAssertNotNil(field.markedTextRange)
    field.unmarkText()
    await rest()
    XCTAssertEqual([field.text, talk.draft], ["@Atlas 日本", "@Atlas 日本"])
    XCTAssertEqual(bold.joined(), "@Atlas")
  }

  func testSelection() async throws {
    field.becomeFirstResponder()
    field.insertText("@at")
    try await pick("Atlas")
    field.insertText("goes")
    field.selectedRange = NSRange(location: 7, length: 4)
    await rest()
    XCTAssertEqual(field.selectedRange, NSRange(location: 7, length: 4))
  }

  func testHeight() async {
    let one = field.frame.height
    XCTAssertEqual(one, 44, accuracy: 1)
    field.insertText("one\ntwo\nthree")
    await rest()
    XCTAssertGreaterThan(field.frame.height, one + 30)
    XCTAssertEqual(field.contentOffset.y, 0)
    field.insertText("\nfour\nfive\nsix\nseven")
    await rest()
    let five = field.frame.height
    field.insertText("\neight")
    await rest()
    XCTAssertEqual(field.frame.height, five, "Five lines, then it scrolls")
    await talk.send()
    await rest()
    XCTAssertEqual(field.text, "")
    XCTAssertEqual(field.frame.height, one)
  }

  /// The rows and where their tops are.
  var tops: [Int: CGFloat] {
    let list = screen.list
    return Dictionary(
      uniqueKeysWithValues: list.visibleCells.map {
        (list.indexPath(for: $0)!.item, $0.frame.minY - list.contentOffset.y)
      })
  }
  var composer: CGRect { field.convert(field.bounds, to: window) }
  /// Opens the keyboard, and waits until it no longer moves the field.
  func openKeyboard() async {
    field.becomeFirstResponder()
    await rest(400)
    var still = 0
    var last = composer
    for _ in 0..<100 where still < 10 {
      await rest(30)
      still = composer == last ? still + 1 : 0
      last = composer
    }
  }

  func testPicker() async throws {
    screen.list.contentOffset.y = 1000
    screen.judge()
    talk.answer(try XCTUnwrap(talk.rows?.last?.target))
    await openKeyboard()
    field.insertText("hello ")
    await rest()
    let before = tops
    let place = composer
    XCTAssertEqual(screen.picker.view.frame.height, 0)
    field.insertText("@")
    await rest()
    let list = screen.picker.view.frame
    XCTAssertEqual(talk.mentions.options.count, 10)
    XCTAssertGreaterThan(list.height, 200)
    XCTAssertEqual(list.maxY, screen.jump.frame.maxY, accuracy: 0.5)
    XCTAssertGreaterThanOrEqual(list.minY, screen.view.safeAreaInsets.top + 8)
    XCTAssertEqual(tops, before)
    XCTAssertEqual(composer, place)
    field.deleteBackward()
    await rest()
    XCTAssertEqual(screen.picker.view.frame.height, 0)
    XCTAssertEqual(tops, before)
    XCTAssertEqual(composer, place)
  }

  func testDictation() async throws {
    screen.list.contentOffset.y = 1000
    screen.judge()
    await openKeyboard()
    field.insertText("Note:")
    await rest()
    let before = tops
    let place = composer
    let foot = screen.jump.frame.maxY
    talk.dictation.start()
    await rest(200)
    XCTAssertTrue(field.isFirstResponder, "The keyboard stays")
    XCTAssertEqual(foot - screen.jump.frame.maxY, 44, accuracy: 1, "Its controls take a line")
    XCTAssertFalse(
      field.delegate!.textView!(
        field, shouldChangeTextIn: NSRange(location: 5, length: 0), replacementText: "x"))
    await voice.say("buy bread")
    await rest()
    for (row, top) in tops { if let old = before[row] { XCTAssertEqual(top, old, accuracy: 1) } }
    talk.dictation.cancel()
    await rest(200)
    XCTAssertEqual(field.text, "Note:")
    XCTAssertEqual(composer, place)
    XCTAssertEqual(tops, before)
    XCTAssertTrue(field.isFirstResponder)

    talk.dictation.start()
    await rest()
    await voice.say("buy bread", final: true)
    talk.dictation.insert()
    await rest(200)
    XCTAssertEqual(field.text, "Note: buy bread")
    XCTAssertEqual(caret, 15)
    XCTAssertTrue(server.asked.allSatisfy { $0 != "threads/send" })
    field.undoManager?.undo()
    await rest()
    XCTAssertEqual(talk.draft, "Note:")
  }

  /// Nobody sees the microphone is on once something covers it.
  func testCovered() async {
    talk.dictation.start()
    await rest()
    XCTAssertTrue(talk.dictation.on)
    screen.present(UIViewController(), animated: false)
    XCTAssertFalse(talk.dictation.on)
    screen.dismiss(animated: false)
    await rest()
    talk.dictation.start()
    await rest()
    window.rootViewController = UIViewController()
    await rest()
    XCTAssertFalse(talk.dictation.on)
    XCTAssertEqual(voice.closed, 2)
  }
}
