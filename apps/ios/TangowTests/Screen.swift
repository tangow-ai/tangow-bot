import SwiftUI
import QuickLook
import XCTest

@testable import Tangow

/// The conversation list in a real window, fed by a scripted server.
@MainActor final class Screen: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  var session: Session!
  var talk: Conversation!
  var window: UIWindow!
  var screen: ThreadController!
  var cursor = 100
  static let long = String(repeating: "A sentence that fills the line and wraps. ", count: 6)
  let history = (1...200).map { seq in
    seq % 2 == 1
      ? Sample.user(seq, "Question \(seq)")
      : Sample.bot(seq, String(repeating: long, count: 1 + seq % 4))
  }

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    server.answers["me"] = { #"{"json":{"name":"Sam Lee","spaceId":"s"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"Personal","botSections":[]}]}}"#
    }
    session = Session(
      store: store, transport: server.reply, stream: server.stream, download: server.download)
    talk = session.conversation(with: Sample.chat("b", "Scout"))
    screen = ThreadController(talk)
    let scene = UIApplication.shared.connectedScenes.first as! UIWindowScene
    window = UIWindow(windowScene: scene)
    window.rootViewController = screen
    window.makeKeyAndVisible()
  }
  override func tearDown() async throws {
    try? FileManager.default.removeItem(at: session.cabinet)
    window.isHidden = true
    // The system keeps the window, and draws once more: the session goes last.
    window.rootViewController = nil
    window = nil
    screen = nil
    talk = nil
    try? await Task.sleep(for: .milliseconds(50))
    session = nil
    try store.clear()
  }

  func show(_ entries: [[String: Any]], run: [String: Any]? = nil, writing: String? = nil) async {
    cursor += 1
    let progress =
      writing.map { [Sample.event(cursor, "thread.progress", ["text": $0])] } ?? []
    server.answers["threads/get"] = { [cursor] in
      Sample.snapshot(entries, cursor: cursor, run: run, progress: progress)
    }
    let loaded = await talk.load()
    XCTAssertTrue(loaded)
    await rest()
  }
  func rest(_ milliseconds: Int = 60) async {
    window.layoutIfNeeded()
    try? await Task.sleep(for: .milliseconds(milliseconds))
    window.layoutIfNeeded()
  }
  /// How far the page is from its end.
  var left: CGFloat { screen.layout.end - screen.list.contentOffset.y }
  /// The rows on screen and where their tops are.
  var tops: [Int: CGFloat] {
    let list = screen.list
    return Dictionary(
      uniqueKeysWithValues: list.visibleCells.map {
        (list.indexPath(for: $0)!.item, $0.frame.minY - list.contentOffset.y)
      })
  }
  func scroll(to y: CGFloat) async {
    screen.list.contentOffset.y = y
    screen.judge()
    await rest()
  }

  func testReadingScroll() async throws {
    let entries = (1...500).map {
      Sample.bot($0, [Sample.text("Note \($0)"), ["kind": "steps", "steps": [["label": "Read", "count": 2]]]])
    }
    let tasks = (1...10).map {
      ["runId": "task\($0)", "parentRunId": "r\($0 * 50)", "label": "Review", "createdAt": Sample.at(1)]
    }
    server.answers["threads/get"] = {
      Sample.snapshot(entries, cursor: 501, group: ["backgroundTasks": tasks])
    }
    await talk.load()
    await rest()
    XCTAssertEqual(talk.live?.count, 500)
    let start = ContinuousClock.now
    for step in 0..<100 {
      screen.list.contentOffset.y = screen.layout.end * CGFloat(99 - step) / 100
      screen.judge()
      window.layoutIfNeeded()
      await Task.yield()
    }
    print("Reading scroll", start.duration(to: .now))
    XCTAssertNotNil(tops[0])
  }

  func testTallDecision() async throws {
    let block: [String: Any] = [
      "kind": "ask", "text": "Publish?", "detail": String(repeating: Self.long, count: 12),
      "approvalEffectId": "f", "actions": ["allow", "deny"].map { ["id": $0, "label": $0] },
    ]
    let approval = Sample.entry(
      201, "effect.requested",
      ["effectId": "f", "effectKind": "post", "proposal": ["channel": "Travel"], "card": block],
      run: "r")
    await show(history + [approval], run: Sample.run("waiting_input"))
    await rest(200)
    XCTAssertEqual(try XCTUnwrap(tops[200]), screen.list.adjustedContentInset.top, accuracy: 2)
    XCTAssertGreaterThan(left, 100)
    await scroll(to:screen.layout.end)
    screen.view.setNeedsLayout()
    await rest()
    XCTAssertEqual(left,0,accuracy:2)
  }

  func testTallQuestionRefusal() async throws {
    let block: [String: Any] = ["kind": "ask", "text": String(repeating: Self.long, count: 12)]
    let ask = Sample.entry(201, "assistant.ask", ["block": block], run: "r")
    await show(history + [ask], run: Sample.run("waiting_input"))
    let card = try XCTUnwrap(talk.live?.last?.decision)
    await card.intent("view")
    await rest(200)
    XCTAssertGreaterThan(left, 100)
    await card.intent("typeOther", "Paris")
    server.answers["threads/answer"] = { throw Failure.rejected("Try another city") }
    await card.intent("confirm")
    await rest(300)
    XCTAssertEqual(card.question?.error, "Try another city")
    XCTAssertEqual(left, 0, accuracy: 2)
  }

  /// Dragging the keyboard down hands its room over to the tab bar's, with no jump between.
  func testKeyboardHandsOver() async {
    let safe = window.bounds.maxY - window.safeAreaInsets.bottom
    screen.bar = 50
    for (above, inset) in [(300, 0), (50, 0), (20, 30), (0, 50)] as [(CGFloat, CGFloat)] {
      screen.view.frame.size.height = safe - above
      screen.view.setNeedsLayout()
      screen.view.layoutIfNeeded()
      XCTAssertEqual(screen.additionalSafeAreaInsets.bottom, inset, accuracy: 0.5)
    }
  }

  func testLatest() async {
    await show(history)
    XCTAssertEqual(left, 0, accuracy: 1)
    XCTAssertGreaterThan(screen.list.contentOffset.y, 5000)
    XCTAssertTrue(tops.keys.contains(talk.rows!.count - 1))
    let before = tops
    await rest(300)
    XCTAssertEqual(tops, before)
  }

  func testFollow() async {
    await show(history, run: Sample.run("running"), writing: "Hello")
    await show(history, run: Sample.run("running"), writing: "Hello " + Self.long + Self.long)
    XCTAssertEqual(left, 0, accuracy: 1, "New text is followed at the end")
    XCTAssertTrue(screen.jump.isHidden)

    await scroll(to: screen.layout.end - 60)
    await show(history, run: Sample.run("running"), writing: String(repeating: Self.long, count: 3))
    XCTAssertEqual(left, 0, accuracy: 1, "Nearly at the end counts as the end")

    await scroll(to: screen.layout.end - 700)
    XCTAssertFalse(screen.jump.isHidden)
    XCTAssertEqual(screen.jump.accessibilityLabel, "Jump to latest")
    let before = tops
    await show(history, run: Sample.run("running"), writing: String(repeating: Self.long, count: 8))
    await show(history + [Sample.bot(201, Self.long, run: "r"), Sample.user(202, "More")])
    XCTAssertGreaterThan(Set(tops.keys).intersection(before.keys).count, 1)
    for (row, top) in tops where before[row] != nil {
      XCTAssertEqual(top, before[row]!, accuracy: 1, "Row \(row) moved while being read")
    }
    XCTAssertEqual(screen.jump.accessibilityLabel, "Jump to latest, new messages")

    screen.jump.sendActions(for: .primaryActionTriggered)
    await rest(900)
    XCTAssertEqual(left, 0, accuracy: 1, "The button returns to the newest message")
    XCTAssertTrue(screen.jump.isHidden)
  }

  func testHold() async {
    await show(history)
    for _ in 0..<40 {
      let before = tops
      await scroll(to: screen.list.contentOffset.y - 400)
      let shared = tops.filter { before[$0.key] != nil }
      XCTAssertFalse(shared.isEmpty)
      for (row, top) in shared {
        XCTAssertEqual(top - before[row]!, 400, accuracy: 1.5, "Row \(row) jumped")
      }
    }
  }

  func testAbove() async {
    await show(history)
    await scroll(to: 3000)
    let first = tops.keys.min()!
    let before = tops
    // A reaction makes the row just above the page taller.
    let seq = first % 2 == 1 ? first : first - 1
    let reaction = Sample.user(201, "👍", extra: ["replyTo": ["entryId": "e\(seq)"]])
    await show(history + [reaction])
    for (row, top) in tops where before[row] != nil {
      XCTAssertEqual(top, before[row]!, accuracy: 1, "Row \(row) moved while being read")
    }
    for _ in 0..<4 {
      let before = tops
      await scroll(to: screen.list.contentOffset.y - 200)
      for (row, top) in tops where before[row] != nil {
        XCTAssertEqual(top - before[row]!, 200, accuracy: 1.5, "Row \(row) jumped")
      }
    }
    // One on screen grows downward.
    let still = tops
    let tall = still.keys.sorted()[1]
    let another = Sample.user(202, "👍", extra: ["replyTo": ["entryId": "e\(tall + 1)"]])
    await show(history + [reaction, another])
    XCTAssertEqual(talk.rows![tall].reactions.count, 1)
    for row in still.keys where row <= tall {
      XCTAssertEqual(tops[row]!, still[row]!, accuracy: 1, "Row \(row) moved while being read")
    }
    XCTAssertGreaterThan(tops[tall + 1]!, still[tall + 1]! + 10)
  }

  func testSendReturns() async {
    await show(history)
    await scroll(to: 3000)
    XCTAssertGreaterThan(left, 1000)
    talk.draft = "Hello"
    server.answers["threads/get"] = { [history] in
      Sample.snapshot(history + [Sample.user(201, "Hello")], cursor: 500)
    }
    await talk.send()
    await rest(900)
    XCTAssertEqual(left, 0, accuracy: 1)
  }

  /// Shows the group in place of the bot's conversation.
  func enter() async {
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { Sample.list(groups: [Sample.group()]) }
    await session.refresh()
    talk = session.conversation(with: session.sections!.flatMap(\.rows).first { $0.isGroup }!)
    screen = ThreadController(talk)
    window.rootViewController = screen
  }
  func page(_ entries: [[String: Any]], atlas: String?, ivy: String?) -> String {
    cursor += 1
    let live = [("x", "b", atlas), ("y", "c", ivy)].filter { $0.2 != nil }
    return Sample.page(
      entries, cursor: cursor, runs: live.map { Sample.run("running", id: $0.0, from: $0.1) },
      progress: live.map {
        Sample.event(cursor, "thread.progress", ["text": $0.2!], run: $0.0, from: $0.1)
      })
  }

  /// The pictures on screen, from the top, and where they are.
  var pictures: [(view: PictureView, frame: CGRect)] {
    func all(_ view: UIView) -> [PictureView] {
      (view as? PictureView).map { [$0] } ?? view.subviews.flatMap(all)
    }
    return screen.list.visibleCells.flatMap(all).map { ($0, $0.convert($0.bounds, to: screen.view)) }
      .sorted { $0.1.maxY < $1.1.maxY }
  }

  func testPictures() async throws {
    await session.refresh()
    server.held = true
    for id in ["a", "b", "c", "d"] {
      server.artifacts[id] = Pictures.striped(CGSize(width: 90, height: 160))
    }
    let photo = ["artifactId": "d", "width": 90, "height": 160] as [String: Any]
    await show(
      history + [
        Sample.user(201, "", extra: ["blocks": [Sample.image("a")]]),
        Sample.bot(202, [Sample.image("b"), Sample.image("c")]),
        Sample.bot(
          203, [Sample.text("https://a.example"), Sample.link("https://a.example", "photo", ["image": photo])],
          minute: 260),
      ])
    let before = tops
    let empty = pictures
    XCTAssertEqual(empty.count, 4)
    XCTAssertTrue(empty.allSatisfy { $0.view.image == nil })
    let column = screen.view.bounds.width - 28
    let (mine, theirs) = ((column * 0.78).rounded(.down), (column * 0.82).rounded(.down))
    XCTAssertEqual(empty[0].frame.width, mine, accuracy: 0.5)
    XCTAssertEqual(empty[0].frame.height, (mine * 0.75).rounded(), accuracy: 0.5)
    XCTAssertEqual(empty[0].frame.maxX, column + 14, accuracy: 0.5, "The person’s sits right")
    let pile = empty[1...2].sorted { $0.frame.width > $1.frame.width }.map(\.frame)
    XCTAssertEqual(pile[0].minX, 14, accuracy: 0.5, "The bot’s sits left")
    XCTAssertEqual(pile[0].width, theirs, accuracy: 0.5)
    XCTAssertEqual(pile[1].maxX, pile[0].maxX + 8, accuracy: 0.5, "The one behind shows by 8 points")
    XCTAssertEqual(empty[3].frame.height, 320, accuracy: 0.5, "A tall photo stops there")
    server.held = false
    for _ in 0..<100 where pictures.contains(where: { $0.view.image == nil }) { await rest(20) }
    XCTAssertTrue(pictures.allSatisfy { $0.view.image != nil })
    XCTAssertEqual(tops, before, "A picture moved the page as it came")
  }

  /// The pictures above the line being read come after it is in place, and leave it there.
  func testPicturesAbove() async throws {
    await session.refresh()
    server.held = true
    let entries = (1...60).map { n in
      n % 2 == 0 ? Sample.user(n, "Line \(n)") : Sample.bot(n, [Sample.image("p\(n)")])
    }
    for n in 1...60 { server.artifacts["p\(n)"] = Pictures.striped(CGSize(width: 90, height: 160)) }
    await show([Sample.user(201, "Live")])
    server.answers["threads/messages"] = {
      Sample.snapshot(Array(entries[20...]), group: ["olderCursor": "e21"])
    }
    await talk.locate("e40")
    await rest(300)
    XCTAssertEqual(try XCTUnwrap(tops[20]), screen.list.adjustedContentInset.top, accuracy: 2)
    server.answers["threads/messages"] = { Sample.snapshot(Array(entries[..<20])) }
    await scroll(to: 0)
    let first = try XCTUnwrap(tops[2])
    await talk.earlier()
    await rest(300)
    XCTAssertEqual(try XCTUnwrap(tops[21]), first, accuracy: 1.5)
    await scroll(to: screen.list.contentOffset.y - 200)
    let before = tops
    XCTAssertFalse(pictures.isEmpty)
    XCTAssertTrue(pictures.allSatisfy { $0.view.image == nil })
    server.held = false
    for _ in 0..<100 where pictures.contains(where: { $0.view.image == nil }) { await rest(20) }
    XCTAssertTrue(pictures.allSatisfy { $0.view.image != nil })
    XCTAssertEqual(tops, before)
  }

  func testUndoWhileCovered() async throws {
    let draft: [String: Any] = [
      "app": ["name": "Mail", "logo": NSNull()], "body": "Meet at noon",
      "recipients": [["role": "to", "address": "team@example.invalid"]],
    ]
    let card: [String: Any] = [
      "kind": "ask", "text": "Send?", "draft": draft, "approvalEffectId": "f",
      "actions": [["id": "allow", "label": "Send"], ["id": "deny", "label": "Discard"]],
    ]
    let entry = Sample.entry(
      201, "effect.requested",
      [
        "effectId": "f", "effectKind": "send_mail", "proposal": ["body": "Meet at noon"],
        "card": card,
      ], run: "r")
    await show(history + [entry], run: Sample.run("waiting_input"))
    let decision = try XCTUnwrap(talk.live?.last?.decision)
    XCTAssertNotNil(tops[200])
    decision.discard()
    await rest()
    let cover = UIViewController()
    cover.modalPresentationStyle = .fullScreen
    screen.present(cover, animated: false)
    await rest(300)
    await withCheckedContinuation { done in cover.dismiss(animated: false) { done.resume() } }
    await scroll(to: 0)
    await rest(300)
    XCTAssertNil(tops[200])
    XCTAssertTrue(decision.discarding)
    decision.undo()
    XCTAssertNil(server.bodies["threads/answer"])
    server.answers["threads/answer"] = { throw Failure.rejected("Already changed") }
    await decision.send("deny")
    await rest(300)
    XCTAssertNil(tops[200], "A late discard refusal must not pull the reader to the end")
  }

  /// Images of rows left behind stop coming, and come after all to whoever scrolls back.
  func testScrolledAway() async throws {
    await session.refresh()
    server.held = true
    server.artifacts["a"] = Pictures.striped(CGSize(width: 90, height: 160))
    await show([Sample.bot(0, [Sample.image("a")])] + history)
    await scroll(to: 0)
    XCTAssertEqual(pictures.count, 1)
    server.dropped = []
    await scroll(to: 3000)
    await rest(100)
    XCTAssertEqual(server.dropped, ["a"])
    await scroll(to: 0)
    // So do those covered for a while.
    let cover = UIViewController()
    cover.modalPresentationStyle = .fullScreen
    screen.present(cover, animated: false)
    await rest(300)
    await withCheckedContinuation { done in cover.dismiss(animated: false) { done.resume() } }
    XCTAssertNil(pictures.first?.view.image)
    server.held = false
    for _ in 0..<100 where pictures.first?.view.image == nil { await rest(20) }
    XCTAssertNotNil(pictures.first?.view.image)
  }

  func testCount() async throws {
    await session.refresh()
    // Light on its own, dark under the count.
    let gray = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 30)).pngData {
      UIColor(white: 0.6, alpha: 1).setFill()
      $0.fill(CGRect(x: 0, y: 0, width: 40, height: 30))
    }
    for id in ["a", "b", "c", "d"] { server.artifacts[id] = gray }
    func pile(_ n: Int, _ ids: [String]) -> [String: Any] {
      Sample.user(n, "", extra: ["blocks": ids.map { Sample.image($0) }])
    }
    await show([pile(1, ["a", "b", "c"]), Sample.user(2, "Words"), pile(3, ["a", "b", "c", "d"])])
    for _ in 0..<100 where pictures.contains(where: { $0.view.image == nil }) { await rest(20) }
    await rest(300)
    let drawn = UIGraphicsImageRenderer(bounds: screen.view.bounds).image { _ in
      screen.view.drawHierarchy(in: screen.view.bounds, afterScreenUpdates: true)
    }
    // The one in front is the widest.
    let wide = try XCTUnwrap(pictures.map(\.frame.width).max())
    let corners = pictures.map(\.frame).filter { $0.width > wide - 1 }.map {
      Pictures.color(
        drawn, ($0.maxX - 28) / drawn.size.width, ($0.maxY - 13) / drawn.size.height)
    }
    XCTAssertEqual(corners, [[1, 1, 1], [0, 0, 0]], "Three go without a count, four do not")
  }

  func testNewest() async throws {
    await session.refresh()
    await show([Sample.user(1, "Hello")])
    let size = CGSize(width: 90, height: 160)
    server.artifacts = [
      "old": Pictures.striped(size, top: 0), "new": Pictures.striped(size, top: 1),
    ]
    let images = ["old", "new"].map {
      Artifact(id: $0, name: "", file: $0 + "/a.png", size: nil, when: nil)
    }
    screen.shelf.view(images, from: "Scout", out: nil)
    let viewer = try await opened()
    func shown(_ view: UIView) -> [PictureView] {
      (view as? PictureView).map { [$0] } ?? view.subviews.flatMap(shown)
    }
    /// The large one in the middle of the screen.
    func large() -> UIImage? {
      shown(viewer.view).first {
        let frame = $0.convert($0.bounds, to: nil)
        return frame.height > 200 && frame.contains(CGPoint(x: frame.midX, y: 400))
          && abs(frame.midX - viewer.view.bounds.midX) < 2
      }?.image
    }
    for _ in 0..<100 where large() == nil { await rest(20) }
    let image = try XCTUnwrap(large())
    XCTAssertEqual(Pictures.color(image, 0.5, 0.5), [1, 0, 0], "It opened on the older one")
    await withCheckedContinuation { done in viewer.dismiss(animated: false) { done.resume() } }
  }

  /// What opened over the page, once the system is done showing it.
  func opened<T: UIViewController>() async throws -> T {
    for _ in 0..<500 where screen.presentedViewController?.isBeingPresented != false {
      await rest(20)
    }
    return try XCTUnwrap(screen.presentedViewController as? T)
  }

  func testOpening() async throws {
    await session.refresh()
    await show([Sample.user(1, "Hello")])
    let missing = Artifact(id: "no", name: "no.txt", file: "no.txt/no.txt", size: 5, when: nil)
    await screen.shelf.open(missing)
    let alert: UIAlertController = try await opened()
    XCTAssertEqual([alert.title, alert.message], ["Could not open file", "Try again."])
    await withCheckedContinuation { done in alert.dismiss(animated: false) { done.resume() } }

    server.artifacts = ["a": Data("words".utf8)]
    let file = Artifact(id: "a", name: "../plan", file: "a.txt/-plan.txt", size: 5, when: nil)
    await screen.shelf.open(file)
    let reader: QLPreviewController = try await opened()
    let item = try XCTUnwrap(reader.dataSource?.previewController(reader, previewItemAt: 0) as? URL)
    XCTAssertEqual(item.lastPathComponent, "-plan.txt")
    XCTAssertEqual(try String(contentsOf: item, encoding: .utf8), "words")
    XCTAssertTrue(item.path.hasPrefix(session.cabinet.path))

    // Signing out leaves nothing of the conversation on screen.
    await session.logout(revoke: false)
    for _ in 0..<50 where screen.presentedViewController != nil { await rest(20) }
    XCTAssertNil(screen.presentedViewController)
  }

  func testHandover() async {
    await enter()
    let tall = String(repeating: Self.long, count: 4)
    let longer = String(repeating: Self.long, count: 12)
    let ask = Sample.user(1, "Go", extra: ["authorId": "me"])
    server.answers["threads/get"] = { [page = page([ask], atlas: tall, ivy: "Hi")] in page }
    await talk.load()
    await rest()
    server.answers["threads/get"] = { [page = page([ask], atlas: tall, ivy: longer)] in page }
    await talk.load()
    await rest()
    await scroll(to: screen.layout.end - 400)
    let before = tops
    XCTAssertEqual(before.keys.min(), 2, "Only the second bot’s words are on screen")
    let done = Sample.bot(2, tall, run: "x")
    server.answers["threads/get"] = { [page = page([ask, done], atlas: nil, ivy: longer)] in page }
    await talk.load()
    await rest()
    XCTAssertEqual(talk.lines?.map(\.id), ["e1", "e2", "progress:y"])
    XCTAssertEqual(tops[2]!, before[2]!, accuracy: 1, "What is being read moved")
  }

  func testCrowd() async {
    await enter()
    let crowd = (1...200).map { seq in
      switch seq % 4 {
      case 0: Sample.user(seq, "Mine \(seq)", extra: ["authorId": "me"])
      case 1: Sample.user(seq, "Theirs \(seq)", extra: ["authorId": "you"])
      default: Sample.bot(seq, Self.long, from: seq % 4 == 2 ? "b" : "c")
      }
    }
    func show(_ atlas: String?, _ ivy: String?) async {
      server.answers["threads/get"] = { [page = page(crowd, atlas: atlas, ivy: ivy)] in page }
      await talk.load()
      await rest()
    }
    await show(nil, nil)
    XCTAssertEqual(left, 0, accuracy: 1)
    XCTAssertTrue(tops.keys.contains(199))
    await show("Hello", "Hi")
    XCTAssertEqual(screen.list.numberOfItems(inSection: 0), 203)
    XCTAssertEqual(left, 0, accuracy: 1)
    await scroll(to: screen.layout.end - 900)
    let before = tops
    await show(Self.long + Self.long, Self.long)
    XCTAssertGreaterThan(Set(tops.keys).intersection(before.keys).count, 1)
    for (row, top) in tops where before[row] != nil {
      XCTAssertEqual(top, before[row]!, accuracy: 1, "Row \(row) moved while being read")
    }
  }

  func testTyping() async {
    await show(history)
    let rows = screen.list.numberOfItems(inSection: 0)
    await show(history, run: Sample.run("running"))
    XCTAssertEqual(screen.list.numberOfItems(inSection: 0), rows + 1)
    XCTAssertEqual(left, 0, accuracy: 1)
    XCTAssertTrue(talk.typing)
    await show(history, run: Sample.run("running"), writing: "Hi")
    XCTAssertEqual(screen.list.numberOfItems(inSection: 0), rows + 1)
    XCTAssertEqual(talk.rows?.last?.text, "Hi")
    await show(history)
    XCTAssertEqual(screen.list.numberOfItems(inSection: 0), rows)
  }

  func testPrimary() async throws {
    var first = "p"
    server.answers["me"] = { #"{"json":{"name":"Sam Lee","spaceId":"s","primaryBotId":"\#(first)"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[{"id":"p","name":"Atlas","preview":"","avatarCharacter":"atlas","status":"running"},{"id":"q","name":"Ivy","preview":""}]},"spaces":[{"id":"s","name":"Personal","botSections":[]}]}}"#
    }
    await session.refresh()
    XCTAssertEqual(session.primary?.name, "Atlas")
    XCTAssertEqual(session.primary?.working, true)
    XCTAssertEqual(session.sections?.flatMap(\.rows).map(\.id), ["q"])
    first = "q"
    await session.refresh()
    XCTAssertEqual(session.primary?.name, "Ivy")
    first = ""
    await session.refresh()
    XCTAssertNil(session.primary)
    XCTAssertEqual(session.sections?.flatMap(\.rows).count, 2)
    first = "p"
    await session.refresh()
    await session.logout(revoke: false)
    XCTAssertNil(session.primary)
  }

  func testHeader() async {
    var status = "running"
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[{"id":"b","name":"Renamed","preview":"","status":"\#(status)","isOwner":true,"notifyOnFinish":false}]},"spaces":[{"id":"s","name":"Personal","botSections":[]}]}}"#
    }
    await session.refresh()
    XCTAssertEqual(talk.name, "Renamed")
    XCTAssertTrue(talk.chat.muted && talk.chat.working)
    status = "completed"
    await session.refresh()
    XCTAssertFalse(talk.chat.working)
  }

  func testUnreadable() async throws {
    struct Broken: Error {}
    let service = UUID().uuidString
    let item: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: "session", kSecValueData as String: Data("not a session".utf8),
    ]
    XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
    let vault = Vault(service: service)
    defer { try? vault.clear() }
    var refuses = true
    let stuck = Session(store: vault, commit: { _ in if refuses { throw Broken() } else { try vault.clear() } })
    XCTAssertTrue(stuck.unreadable)
    await stuck.logout()
    XCTAssertFalse(stuck.unreadable)
    XCTAssertTrue(stuck.needsRemoval)
    refuses = false
    await stuck.logout()
    XCTAssertFalse(stuck.unreadable || stuck.needsRemoval || stuck.signedIn)
    XCTAssertNil(try vault.load())
  }

  func testAppIcon() throws {
    let icons = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "CFBundleIcons") as? [String: Any])
    let primary = try XCTUnwrap(icons["CFBundlePrimaryIcon"] as? [String: Any])
    XCTAssertEqual(primary["CFBundleIconName"] as? String, "Tangow")
  }

  func testBackgroundPortrait() async throws {
    let engine = Engine()
    func portrait(_ phase: ScenePhase) -> some View {
      Portrait(character: "atlas", status: "running", working: true)
        .environment(\.faces, engine).environment(\.scenePhase, phase)
    }
    let host = UIHostingController(rootView: portrait(.active))
    window.rootViewController = host
    for _ in 0..<100 where !moving(host.view.layer).contains("blink") {
      try await Task.sleep(for: .milliseconds(20))
    }
    XCTAssertTrue(moving(host.view.layer).contains("blink"))
    host.rootView = portrait(.background)
    for _ in 0..<100 where moving(host.view.layer).contains("blink") {
      try await Task.sleep(for: .milliseconds(20))
    }
    XCTAssertFalse(moving(host.view.layer).contains("blink"))
  }

  func testProfiles() async throws {
    let media = Media(folder: session.cabinet) { _, _, _ in XCTFail() }
    func photo(_ color: UIColor, padding: Int = 0) -> String {
      let data = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).pngData {
        color.setFill()
        $0.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
      }
      return "data:image/png;base64," + (data + Data(count: padding)).base64EncodedString()
    }
    let red = photo(.red), blue = photo(.blue)
    let first = await media.profile(red, edge: 8)
    let second = await media.profile(blue, edge: 8)
    XCTAssertNotEqual(try XCTUnwrap(first).pngData(), try XCTUnwrap(second).pngData())
    XCTAssertTrue(media.heldProfile(red, edge: 8) === first)
    let oversized = await media.profile(photo(.red, padding: 32768), edge: 8)
    XCTAssertNil(oversized)
    await media.close()
    XCTAssertNil(media.heldProfile(red, edge: 8))
    let closed = await media.profile(red, edge: 8)
    XCTAssertNil(closed)
  }

  func testFace() async throws {
    let engine = Engine()
    func face(_ status: String, before: String = "", reduced: Bool = false) async throws -> Face {
      let face = await engine.face("atlas", status: status, before: before, reduced: reduced)
      return try XCTUnwrap(face)
    }
    let working = try await face("running")
    XCTAssertEqual(working.character, "atlas")
    XCTAssertEqual(working.sweep?.period, 2600)
    XCTAssertGreaterThan(working.sweep!.x.max()! - working.sweep!.x.min()!, 0.5)
    XCTAssertNotNil(working.blink)
    let rest = try await face("completed")
    XCTAssertNil(rest.sweep)
    XCTAssertNotNil(rest.blink)
    XCTAssertFalse(rest.reaction)
    let pleased = try await face("completed", before: "running")
    let down = try await face("failed", before: "running")
    XCTAssertTrue(pleased.reaction && down.reaction)
    XCTAssertNotEqual(pleased.mouth.first?.path, down.mouth.first?.path)
    let stopped = try await face("cancelled", before: "running")
    XCTAssertFalse(stopped.reaction)
    let still = try await face("running", reduced: true)
    XCTAssertTrue(still.sweep == nil && still.blink == nil)

    let view = FaceView()
    view.show(Likeness(working, size: 40, scale: 3), key: "working")
    XCTAssertEqual(moving(view.layer).sorted(), Array(repeating: "blink", count: 2)
      + Array(repeating: "transform.translation.x", count: 2)
      + Array(repeating: "transform.translation.y", count: 2))
    view.show(Likeness(rest, size: 40, scale: 3), key: "rest")
    window.addSubview(view)
    let keys = moving(view.layer).sorted()
    XCTAssertTrue(keys.contains("glance"))
    view.removeFromSuperview()
    XCTAssertEqual(view.layer.speed, 0)
    CATransaction.flush()
    await Task.yield()
    window.addSubview(view)
    XCTAssertEqual(view.layer.speed, 1)
    XCTAssertEqual(moving(view.layer).sorted(), keys)
    view.removeFromSuperview()
    view.show(Likeness(still, size: 40, scale: 3), key: "still")
    XCTAssertEqual(moving(view.layer), [])
  }
  private func moving(_ layer: CALayer) -> [String] {
    (layer.animationKeys() ?? []) + (layer.sublayers ?? []).flatMap(moving)
  }
}

extension Screen {
  func testPrepend() async throws {
    let entries = (1...1050).map { Sample.user($0, "Question \($0)") }
    server.answers["threads/get"] = {
      Sample.snapshot(Array(entries.suffix(50)), group: ["olderCursor": "e1001"])
    }
    await talk.load()
    await rest()
    await scroll(to: 0)
    let top = try XCTUnwrap(tops[2])
    server.answers["threads/messages"] = { Sample.snapshot(Array(entries.prefix(1000))) }
    await talk.earlier()
    await rest(300)
    XCTAssertEqual(talk.lines?.count, 1050)
    XCTAssertEqual(try XCTUnwrap(tops[1001]), top, accuracy: 1.5)
    for _ in 0..<20 {
      await scroll(to: screen.list.contentOffset.y - 400)
      XCTAssertFalse(tops.isEmpty)
    }
  }
}

extension Screen {
  func testHomeWhileSearching() async {
    screen = ThreadController(talk, search: false)
    window.rootViewController = screen
    await show(history)
    await scroll(to: 3000)
    let before = tops
    server.answers["threads/messages"] = { Sample.snapshot([Sample.user(301, "Found")]) }
    await talk.locate("e301")
    XCTAssertEqual(talk.rows?.first?.text, "Found")
    XCTAssertNil(talk.rows?.first?.edit)
    await rest()
    XCTAssertEqual(tops, before)
  }

  func testMatch() async throws {
    func reachEnd() async {
      for _ in 0..<12 {
        await scroll(to: screen.layout.end)
        if abs(left) < 1 { return }
      }
      XCTFail("Did not reach the last row")
    }
    screen.additionalSafeAreaInsets.top = 60
    await show([Sample.user(201, "Live")])
    for page in [(1...200).map { Sample.user($0, "Hi") }, history] {
      server.answers["threads/messages"] = { Sample.snapshot(page) }
      await talk.locate("e101")
      await rest(300)
      XCTAssertEqual(try XCTUnwrap(tops[100]), screen.list.adjustedContentInset.top, accuracy: 2)
      XCTAssertEqual(screen.jump.accessibilityLabel, "Jump to latest")
      await reachEnd()
      screen.scrollViewDidEndDecelerating(screen.list)
      XCTAssertEqual(talk.focus, "e101")
      screen.jump.sendActions(for: .primaryActionTriggered)
      await rest()
      XCTAssertNil(talk.focus)
      XCTAssertLessThanOrEqual(left, 1)
    }
    let live = (401...600).map { Sample.user($0, "Message \($0)") }
    await show(live)
    let page = (385...584).map { Sample.user($0, "Message \($0)") }
    server.answers["threads/messages"] = { Sample.snapshot(page) }
    await talk.locate("e485")
    await rest()
    await reachEnd()
    let last = try XCTUnwrap(tops[199])
    screen.scrollViewDidEndDecelerating(screen.list)
    await rest(300)
    XCTAssertNil(talk.focus)
    XCTAssertEqual(try XCTUnwrap(tops[183]), last, accuracy: 2)
    XCTAssertFalse(screen.jump.isHidden)
    await scroll(to: screen.list.contentOffset.y + 120)
    XCTAssertNotNil(tops[184])
    server.answers["threads/messages"] = { Sample.snapshot(live) }
    await talk.locate("e585")
    await rest()
    await reachEnd()
    screen.scrollViewDidEndDragging(screen.list, willDecelerate: false)
    XCTAssertNil(talk.focus)
  }
}

extension Screen {
  func testBanner() async throws {
    await show(history)
    XCTAssertEqual(left, 0, accuracy: 1)
    let goal = try XCTUnwrap(talk.rows?.last?.target)
    // At the end the last message stays above the banner, and above a reaction.
    let last = { self.tops.keys.max()! }
    let gap = {
      self.screen.jump.frame.maxY - self.tops[last()]!
        - self.screen.list.cellForItem(at: [0, last()])!.frame.height
    }
    let rest = gap()
    let field = screen.jump.frame.maxY
    talk.answer(goal)
    await self.rest(200)
    XCTAssertLessThan(screen.jump.frame.maxY, field - 40, "The banner takes room above the field")
    XCTAssertEqual(left, 0, accuracy: 1)
    XCTAssertEqual(gap(), rest, accuracy: 1)
    await talk.react("👍", to: goal)
    await self.rest(200)
    XCTAssertEqual(talk.rows?.last?.reactions.count, 1)
    XCTAssertEqual(left, 0, accuracy: 1)
    XCTAssertEqual(gap(), rest, accuracy: 1)
    talk.answer(nil)
    await self.rest(200)
    XCTAssertEqual(screen.jump.frame.maxY, field, accuracy: 1)
    XCTAssertEqual(left, 0, accuracy: 1)

    // Elsewhere nothing moves.
    await scroll(to: 3000)
    for target in [goal, nil] {
      let before = tops
      talk.answer(target)
      await self.rest(200)
      XCTAssertGreaterThan(before.count, 1)
      for (row, top) in tops where before[row] != nil {
        XCTAssertEqual(top, before[row]!, accuracy: 1, "Row \(row) moved while being read")
      }
    }

    // On a page opened at a match, its last message is not covered either.
    server.answers["threads/messages"] = { [history] in Sample.snapshot(Array(history[..<60])) }
    await talk.locate("e30")
    await self.rest(300)
    let before = tops
    talk.answer(goal)
    await self.rest(200)
    XCTAssertEqual(try XCTUnwrap(tops[29]), try XCTUnwrap(before[29]), accuracy: 1)
    talk.answer(nil)
    await self.rest(200)
    for _ in 0..<12 where abs(left) > 1 || tops[59] == nil { await scroll(to: screen.layout.end) }
    talk.answer(goal)
    await self.rest(200)
    XCTAssertEqual(left, 0, accuracy: 1)
  }

  /// Reactions take Expo's room under a message, on one line until they no longer fit.
  func testPills() async throws {
    func reaction(_ seq: Int, _ emoji: String, to entry: Int) -> [String: Any] {
      Sample.user(seq, emoji, extra: ["replyTo": ["entryId": "e\(entry)"]])
    }
    let widget: [String: Any] = ["kind": "widget", "artifactId": "w", "title": "Sales"]
    let words = [
      Sample.user(1, "One"), Sample.bot(2, "Two"), Sample.bot(3, [widget]),
    ]
    func heights() -> [CGFloat] {
      (0..<3).map { screen.list.layoutAttributesForItem(at: [0, $0])!.frame.height }
    }
    await show(words)
    let bare = heights()
    await show(words + (1...3).map { reaction(3 + $0, "👍", to: $0) })
    // 18 of text, 2 above and below it, 6 from the bubble.
    for (tall, plain) in zip(heights(), bare) { XCTAssertEqual(tall - plain, 28, accuracy: 1.5) }
    let all = ["👍", "👎", "❤️", "😂", "🎉", "😮"].enumerated()
    await show(words + all.map { reaction(10 + $0.offset, $0.element, to: 1) })
    XCTAssertEqual(heights()[0] - bare[0], 28, accuracy: 1.5, "Six fit on one line")
    window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
    await show(words)
    await rest(200)
    let large = heights()
    await show(words + [reaction(4, "👍", to: 1)])
    let line = heights()[0] - large[0]
    XCTAssertGreaterThan(line, 40)
    await show(words + all.map { reaction(10 + $0.offset, $0.element, to: 1) })
    XCTAssertGreaterThan(heights()[0] - large[0], line * 1.6, "The rest goes to a second line")
  }

  func testQuote() async throws {
    func heights(_ extra: [String: Any]) async -> [CGFloat] {
      let image: [String: Any] = ["blocks": [Sample.image("a")]]
      await show([
        Sample.bot(1, "One"), Sample.user(2, "Two", extra: extra), Sample.bot(3, "Three"),
        Sample.user(4, "", extra: image.merging(extra) { $1 }),
      ])
      await rest(200)
      return [1, 3].map { screen.list.layoutAttributesForItem(at: [0, $0])!.frame.height }
    }
    let bare = await heights([:])
    let quoted = await heights(["replyTo": ["entryId": "e1"]])
    let line = UIFont.preferredFont(forTextStyle: .footnote).lineHeight
    for (tall, plain) in zip(quoted, bare) {
      XCTAssertEqual(tall - plain, line + 6, accuracy: 0.8)
    }
  }
}
