import SwiftUI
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
  func pick(_ name: String, id: String? = nil) async throws {
    for _ in 0..<100 where talk.mentions.options.isEmpty { await rest(10) }
    await talk.mentions.choose(
      try XCTUnwrap(talk.mentions.options.first { $0.name == name && (id == nil || $0.id == id) }))
    await rest()
  }
  /// The words drawn heavier than the others.
  var bold: [String] {
    var found: [String] = []
    let text = field.attributedText!
    text.enumerateAttribute(.font, in: NSRange(location: 0, length: text.length)) { font, range, _ in
      // UIKit can substitute a different family for Japanese or emoji at the same weight.
      let traits = (font as? UIFont)?.fontDescriptor.object(forKey: .traits) as? [UIFontDescriptor.TraitKey: Any]
      if let weight = traits?[.weight] as? CGFloat, weight > UIFont.Weight.regular.rawValue {
        found.append((text.string as NSString).substring(with: range))
      }
    }
    return found
  }
  var caret: Int { field.selectedRange.location }

  func testLongDraft() async throws {
    field.becomeFirstResponder()
    field.insertText("@at")
    try await pick("Atlas")
    field.insertText(String(repeating: "abcé ", count: 4000))
    await rest()
    field.insertText("é")
    window.layoutIfNeeded()
    XCTAssertEqual(bold.joined(), "@Atlas")
    XCTAssertEqual(caret, 20008)
    field.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0))
    field.insertText("你")
    XCTAssertTrue(talk.draft.hasSuffix("é你"))
    field.undoManager?.undo()
    XCTAssertFalse(talk.draft.hasSuffix("你"))
    field.selectedRange = NSRange(location: 7, length: 4)
    field.insertText("été")
    XCTAssertTrue(talk.draft.hasPrefix("@Atlas été "))
    XCTAssertEqual(caret, 10)
    XCTAssertEqual(bold.joined(), "@Atlas")
  }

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

  /// The name that stays is the one that runs, whatever another one is called.
  func testNamesakes() async throws {
    server.answers["routines/list"] = { [server] in
      let bot = server.bodies["routines/list"]!.last!["botId"] as! String
      return Sample.json([
        "json": [["id": "d-\(bot)", "botId": bot, "name": "Digest", "crons": ["0 9 * * 1"]]]
      ])
    }
    for path in ["connections/list", "connections/catalog"] {
      server.answers[path] = { #"{"json":[]}"# }
    }
    await talk.mentions.stock()
    field.becomeFirstResponder()
    for id in ["d-b0", "d-b1"] {
      field.insertText("@dig")
      try await pick("Digest", id: id)
    }
    XCTAssertEqual(field.text, "@Digest @Digest ")
    field.selectedRange = NSRange(location: 0, length: 8)
    field.deleteBackward()
    await rest()
    XCTAssertEqual(field.text, "@Digest ")
    XCTAssertEqual(bold.joined(), "@Digest")
    await talk.send()
    XCTAssertEqual(
      server.bodies["routines/testRun"]?.map { $0["routineId"] as? String }, ["d-b1"])
  }

  func testPastePhoto() async throws {
    field.becomeFirstResponder()
    UIPasteboard.general.image = UIImage(systemName: "sun.max.fill")
    XCTAssertTrue(field.canPerformAction(#selector(UIResponderStandardEditActions.paste(_:)), withSender: nil))
    field.paste(nil)
    await until("photo") { !self.talk.pending.isEmpty }
    XCTAssertNotNil(talk.pending.first?.preview)
    XCTAssertEqual(talk.draft, "")
  }

  func testPasteWords() async throws {
    field.becomeFirstResponder()
    field.insertText("one two")
    field.selectedRange = NSRange(location: 4, length: 3)
    let png = try XCTUnwrap(UIImage(systemName: "sun.max.fill")?.pngData())
    let words = "public.utf8-plain-text"
    UIPasteboard.general.items = [[words: "three", "public.png": png]]
    field.paste(nil)
    await until("words and image") { self.talk.draft == "one three" && self.talk.pending.count == 1 }
    XCTAssertEqual(field.selectedRange, NSRange(location: 9, length: 0))
    UIPasteboard.general.items = [[words: " page", "public.html": Data("<p> page<img></p>".utf8)]]
    field.paste(nil)
    await until("page") { self.talk.draft == "one three page" }
    XCTAssertEqual(talk.pending.count, 1)
  }

  func testPasteWebImage() async throws {
    field.becomeFirstResponder()
    let png = try XCTUnwrap(UIImage(systemName: "sun.max.fill")?.pngData())
    let board = UIPasteboard.general
    board.items = [["public.png": png, "public.url": URL(string: "https://example.invalid/photo")!]]
    field.paste(nil)
    await until("web image") { !self.talk.picking }
    XCTAssertEqual(talk.pending.first?.name, "image.png")
    XCTAssertEqual(talk.draft, "")
    board.items = [["public.png": png], ["public.utf8-plain-text": "caption"]]
    field.paste(nil)
    await until("caption") { self.talk.draft == "caption" && self.talk.pending.count == 2 }
    board.items = [["public.svg-image": Data(#"<svg xmlns="http://www.w3.org/2000/svg"/>"#.utf8)]]
    field.paste(nil)
    await until("unsupported") { !self.talk.picking }
    XCTAssertEqual(talk.draft, "caption")
    XCTAssertEqual(talk.skips, ["image.svg (unsupported type)"])
    let logo = try XCTUnwrap(board.itemProviders.first)
    logo.suggestedName = "logo"
    talk.pickPhotos([logo])
    await until("named SVG") { !self.talk.picking }
    XCTAssertEqual(talk.skips, ["logo.svg (unsupported type)"])
  }

  func testPastePreferredImage() async throws {
    let image = try XCTUnwrap(UIImage(systemName: "sun.max.fill"))
    let jpeg = try XCTUnwrap(image.jpegData(compressionQuality: 0.6))
    let provider = NSItemProvider()
    provider.registerDataRepresentation(forTypeIdentifier: "public.heic", visibility: .all) { done in
      done(Data([0]), nil)
      return nil
    }
    provider.registerDataRepresentation(forTypeIdentifier: "public.jpeg", visibility: .all) { done in
      done(jpeg, nil)
      return nil
    }
    provider.suggestedName = "photo.heic"
    talk.pickPhotos([provider])
    await until("ready JPEG") { !self.talk.picking }
    XCTAssertEqual(talk.pending.first?.bytes, jpeg)
    XCTAssertEqual(talk.pending.first?.name, "photo.jpg")
  }

  func testWideGIFPreferredOverPNG() async throws {
    let image = try photo(2049)
    let gif = NSMutableData()
    let destination = try XCTUnwrap(
      CGImageDestinationCreateWithData(gif, "com.compuserve.gif" as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try XCTUnwrap(image.cgImage), nil)
    XCTAssertTrue(CGImageDestinationFinalize(destination))
    let provider = NSItemProvider()
    for (type, bytes) in [("public.png", try XCTUnwrap(image.pngData())), ("com.compuserve.gif", gif as Data)] {
      provider.registerDataRepresentation(forTypeIdentifier: type, visibility: .all) { done in
        done(bytes, nil)
        return nil
      }
    }
    talk.pickPhotos([provider])
    await until("wide GIF") { !self.talk.picking }
    XCTAssertEqual(talk.pending.first?.bytes, gif as Data)
  }

  func testPasteBatch() async throws {
    field.becomeFirstResponder()
    let image = try XCTUnwrap(UIImage(systemName: "sun.max.fill"))
    let png = try XCTUnwrap(image.pngData())
    let gif = try XCTUnwrap(Data(base64Encoded: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="))
    UIPasteboard.general.items = [
      ["public.png": png + Data(count: 10 * 1024 * 1024)],
      ["com.compuserve.gif": gif],
      ["public.jpeg": try XCTUnwrap(image.jpegData(compressionQuality: 1))],
      ["public.png": png], ["public.png": png], ["public.png": png],
    ]
    field.paste(nil)
    field.paste(nil)
    await until("batch") { !self.talk.picking }
    XCTAssertEqual(talk.pending.map(\.type), ["image/gif", "image/jpeg", "image/png", "image/png"])
    XCTAssertEqual(talk.pending.first?.bytes, gif)
    XCTAssertEqual(talk.pending.last?.bytes, png)
    XCTAssertEqual(talk.skips.count, 2)
  }

  private func photo(_ width: Int, rotated: Bool = false, opaque: Bool = false) throws -> UIImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = opaque
    let image = UIGraphicsImageRenderer(size: CGSize(width: width, height: 128), format: format)
      .image { context in
        if opaque {
          UIColor.white.setFill()
          context.fill(context.format.bounds)
        }
        UIColor.black.setFill()
        context.fill(CGRect(x: width / 2, y: 0, width: width / 2, height: 128))
      }
    guard rotated else { return image }
    return UIImage(cgImage: try XCTUnwrap(image.cgImage), scale: 1, orientation: .right)
  }

  func testCameraPhotos() throws {
    let scaled = UIImage(cgImage: try XCTUnwrap(photo(512).cgImage), scale: 3, orientation: .up)
    for (image, size) in [
      (scaled, CGSize(width: 512, height: 128)),
      (try photo(64), CGSize(width: 64, height: 128)),
      (try photo(4096), CGSize(width: 2048, height: 64)),
      (try photo(4096, rotated: true), CGSize(width: 64, height: 2048)),
    ] {
      let camera = try Selection.camera(image)
      let result = try XCTUnwrap(UIImage(data: camera.bytes))
      XCTAssertEqual(result.imageOrientation, .up)
      XCTAssertEqual(result.size, size)
    }
  }

  func testPhotoBatch() async throws {
    func provider(_ data: Data, _ type: String, _ name: String) -> NSItemProvider {
      let provider = NSItemProvider(item: data as NSData, typeIdentifier: type)
      provider.suggestedName = name
      return provider
    }
    let png = try XCTUnwrap(photo(2048).pngData())
    let heic = try XCTUnwrap(photo(512, opaque: true).heicData())
    let screenshot = "Screenshot 2026-12-28 at 20.09.41"
    talk.pickPhotos([
      provider(png, "public.png", screenshot),
      provider(Data(heic.dropLast(10)), "public.heic", "broken.heic"),
      provider(heic, "public.heic", "Plan v2.1"),
      provider(try XCTUnwrap(photo(4096).pngData()), "public.png", "wide.png"),
      provider(try XCTUnwrap(photo(4096, rotated: true).jpegData(compressionQuality: 1)), "public.jpeg", "tall.jpg"),
    ])
    await until("photos") { !self.talk.picking }
    XCTAssertEqual(talk.skips, ["broken.heic"])
    XCTAssertEqual(talk.pending.map(\.name), [screenshot + ".png", "Plan v2.1.jpg", "wide.jpg", "tall.jpg"])
    XCTAssertEqual(talk.pending.first?.bytes, png)
    let plan = try XCTUnwrap(talk.pending.first { $0.name == "Plan v2.1.jpg" })
    let picture = try XCTUnwrap(UIImage(data: plan.bytes)?.cgImage)
    let content = try XCTUnwrap(picture.dataProvider?.data)
    XCTAssertGreaterThan(CFDataGetBytePtr(content)[0], 240)
    XCTAssertLessThan(CFDataGetBytePtr(content)[400 * picture.bitsPerPixel / 8], 15)
    let result = try XCTUnwrap(talk.pending.first { $0.name == "wide.jpg" })
    let wide = try XCTUnwrap(UIImage(data: result.bytes)?.cgImage)
    XCTAssertEqual(wide.width, 2048)
    let pixels = try XCTUnwrap(wide.dataProvider?.data)
    XCTAssertGreaterThan(CFDataGetBytePtr(pixels)[0], 240)
    let tall = try XCTUnwrap(talk.pending.last.flatMap { UIImage(data: $0.bytes) })
    XCTAssertEqual(tall.imageOrientation, .up)
    XCTAssertEqual(tall.size, CGSize(width: 64, height: 2048))
  }

  func testPasteDuringEdit() async throws {
    let edit = try XCTUnwrap(talk.rows?.compactMap(\.edit).last)
    talk.beginEdit(edit)
    await rest()
    field.becomeFirstResponder()
    let image = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).image { context in
      UIColor.orange.setFill()
      context.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
    }
    UIPasteboard.general.items = [["public.heic": try XCTUnwrap(image.heicData())]]
    XCTAssertTrue(field.canPerformAction(#selector(UIResponderStandardEditActions.paste(_:)), withSender: nil))
    field.paste(nil)
    XCTAssertTrue(talk.picking)
    await until("converted") { !self.talk.picking }
    let file = try XCTUnwrap(talk.pending.first, talk.skips.description)
    XCTAssertEqual(file.type, "image/jpeg")
    XCTAssertEqual(file.bytes.prefix(2), Data([0xff, 0xd8]))
    XCTAssertEqual(talk.editing?.id, edit.id)
    XCTAssertEqual(talk.draft, edit.text)
  }

  func testPasteUnavailable() async {
    field.becomeFirstResponder()
    UIPasteboard.general.image = UIImage(systemName: "sun.max.fill")
    @MainActor @Sendable func blocked() {
      XCTAssertFalse(field.canPerformAction(#selector(UIResponderStandardEditActions.paste(_:)), withSender: nil))
      field.paste(nil)
      XCTAssertFalse(talk.picking)
    }
    talk.dictation.start()
    await rest()
    XCTAssertTrue(talk.dictation.on)
    blocked()
    UIPasteboard.general.string = "covered"
    blocked()
    UIPasteboard.general.image = UIImage(systemName: "sun.max.fill")
    talk.dictation.cancel()
    await rest()
    server.answers["threads/get"] = { Sample.snapshot([], run: Sample.run("running")) }
    await talk.load()
    server.answers["threads/stop"] = {
      await MainActor.run { blocked() }
      return #"{"json":{}}"#
    }
    await talk.stop()
    XCTAssertEqual(server.bodies["threads/stop"]?.count, 1)
  }

  func testPasteAway() async throws {
    field.becomeFirstResponder()
    talk.pickCamera(try photo(512))
    XCTAssertTrue(talk.picking)
    var chat = talk.chat
    chat.spaceId = "second"
    talk.meet(chat)
    await until("old photo") { !self.talk.picking }
    XCTAssertTrue(talk.pending.isEmpty)
    UIPasteboard.general.items = [["public.heic": Data([0])]]
    field.paste(nil)
    XCTAssertTrue(talk.picking)
    chat.spaceId = "elsewhere"
    talk.meet(chat)
    await until("old space") { !self.talk.picking }
    XCTAssertTrue(talk.pending.isEmpty)
    XCTAssertTrue(talk.skips.isEmpty)
    UIPasteboard.general.image = UIImage(systemName: "sun.max.fill")
    field.paste(nil)
    XCTAssertTrue(talk.picking)
    talk.leave()
    await until("left") { !self.talk.picking }
    XCTAssertTrue(talk.pending.isEmpty)
  }

  /// Whatever changes the words around it, a name stays the one that was picked.
  func testFollow() async throws {
    field.becomeFirstResponder()
    field.insertText("ask @at")
    try await pick("Atlas")
    let start = try XCTUnwrap(
      field.textRange(from: field.beginningOfDocument, to: field.position(from: field.beginningOfDocument, offset: 3)!))
    field.replace(start, withText: "Please ask")
    XCTAssertEqual(bold.joined(), "@Atlas", "Corrected")
    field.selectedRange = NSRange(location: 0, length: 0)
    UIPasteboard.general.string = "Hey"
    field.paste(nil)
    await until("pasted") { self.field.text.hasPrefix("Hey") }
    XCTAssertEqual(bold.joined(), "@Atlas", "Pasted")
    field.setMarkedText("に", selectedRange: NSRange(location: 1, length: 0))
    field.setMarkedText("日本", selectedRange: NSRange(location: 2, length: 0))
    field.unmarkText()
    await rest()
    talk.dictation.start()
    await voice.listened(1)
    await voice.say("today", final: true)
    talk.dictation.insert()
    await rest()
    XCTAssertTrue(field.text.hasSuffix("日本Please ask @Atlas today"), field.text)
    XCTAssertEqual(talk.draft, field.text)
    XCTAssertEqual(bold.joined(), "@Atlas")
    field.selectedRange = NSRange(location: 0, length: 3)
    field.deleteBackward()
    XCTAssertEqual(bold.joined(), "@Atlas")
    await talk.send()
    XCTAssertEqual(
      server.bodies["threads/send"]?.last?["mentions"] as? [[String: String]],
      [["kind": "bot", "id": "b0"]])
    field.insertText("@at")
    try await pick("Atlas")
    field.deleteBackward()
    XCTAssertEqual(bold.joined(), "@Atlas")
    field.insertText("e")
    XCTAssertEqual(bold, [], "Another word")
  }

  /// Letters and signs that take two units are read whole, on either side.
  func testJoined() async throws {
    field.becomeFirstResponder()
    for (place, sign, stays) in [(6, "🎉", true), (0, "🎉", true), (6, "𐐀", false), (0, "𐐀", false)] {
      field.insertText("@at")
      try await pick("Atlas")
      field.selectedRange = NSRange(location: place, length: 0)
      field.insertText(sign)
      XCTAssertEqual(bold.joined(), stays ? "@Atlas" : "", "\(sign) at \(place)")
      field.selectAll(nil)
      field.deleteBackward()
      await rest()
    }
  }

  /// However fast the letter is typed back.
  func testRetyped() async throws {
    field.becomeFirstResponder()
    field.insertText("@at")
    try await pick("Atlas")
    field.selectedRange = NSRange(location: 6, length: 0)
    field.deleteBackward()
    field.insertText("s")
    XCTAssertEqual(field.text, "@Atlas ")
    await rest()
    XCTAssertEqual(bold, [])
    await talk.send()
    XCTAssertNil(server.bodies["threads/send"]?.last?["mentions"])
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

  /// Five lines of any script show whole, then it scrolls.
  func testHeight() async {
    let one = field.frame.height
    XCTAssertEqual(one, 44, accuracy: 1)
    var last: CGFloat = 0
    for line in ["one", "\n日本語", "\nภาษาไทยที่นี่", "\nहिन्दी", "\nاللغة"] {
      field.insertText(line)
      await rest()
      XCTAssertGreaterThan(field.frame.height, last + 10, line)
      XCTAssertEqual(field.contentSize.height, field.frame.height, accuracy: 1, line)
      XCTAssertEqual(field.contentOffset.y, 0, line)
      last = field.frame.height
    }
    field.insertText("\nsix")
    await rest()
    XCTAssertEqual(field.frame.height, last, accuracy: 1)
    XCTAssertGreaterThan(field.contentSize.height, last + 10)
    field.insertText(String(repeating: "abc ", count: 300))
    field.insertText("tail")
    await until("capped height") { self.field.frame.height == last }
    field.selectAll(nil)
    field.insertText("short")
    await until("height after replacing long draft") { self.field.frame.height == one }
    await talk.send()
    await rest()
    XCTAssertEqual(field.text, "")
    XCTAssertEqual(field.frame.height, one)
  }

  func testLabel() async {
    XCTAssertEqual(field.accessibilityLabel, "Message Launch")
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

  /// The files stand over the words, inside the field, whatever else opens.
  func testAttached() async throws {
    screen.list.contentOffset.y = 1000
    screen.judge()
    talk.answer(try XCTUnwrap(talk.rows?.last?.target))
    await openKeyboard()
    field.insertText("@")
    await until("options") { self.talk.mentions.options.count == 10 }
    let place = composer
    let foot = screen.jump.frame.maxY
    talk.skips = ["old.exe (unsupported type)"]
    await talk.attach(Selection(name: "b.txt", type: "text/plain", bytes: Data([2])))
    await rest(200)
    XCTAssertEqual(composer, place)
    XCTAssertLessThan(screen.jump.frame.maxY, foot - 80)
    let list = screen.picker.view.frame
    XCTAssertGreaterThan(list.height, 100)
    XCTAssertEqual(list.maxY, screen.jump.frame.maxY, accuracy: 0.5, "Over the files")
    XCTAssertGreaterThanOrEqual(list.minY, screen.view.safeAreaInsets.top + 8)
    XCTAssertTrue(field.isFirstResponder)

    try await pick("Atlas")
    let before = tops
    let top = screen.jump.frame.maxY
    talk.dictation.start()
    await rest(200)
    XCTAssertEqual(talk.pending.count, 1)
    XCTAssertEqual(top - screen.jump.frame.maxY, 44, accuracy: 1)
    talk.dictation.cancel()
    await rest(200)
    XCTAssertEqual(composer, place)
    XCTAssertEqual(tops, before)
    XCTAssertEqual(bold.joined(), "@Atlas")
    XCTAssertEqual(talk.pending.count, 1)
  }

  /// At the largest text, a file, a quote and many words leave the controls over the keyboard and
  /// all of it under the header.
  func testLargest() async throws {
    window.traitOverrides.preferredContentSizeCategory = .accessibilityExtraExtraExtraLarge
    screen.additionalSafeAreaInsets.top = 54  // The bar.
    talk.answer(try XCTUnwrap(talk.rows?.last?.target))
    await talk.attach(Selection(name: "b.txt", type: "text/plain", bytes: Data([2])))
    await openKeyboard()
    let keyboard = screen.view.keyboardLayoutGuide.layoutFrame.minY
    field.insertText("Book the venue for Friday and tell everyone in the crew about it")
    await rest(200)
    func fits(_ line: UInt = #line) {
      let frame = screen.composer.view.frame
      XCTAssertGreaterThanOrEqual(frame.minY, screen.view.safeAreaInsets.top, line: line)
      XCTAssertEqual(frame.maxY, keyboard, accuracy: 1, line: line)
    }
    XCTAssertGreaterThan(field.contentSize.height, 300, "The words are large")
    fits()
    talk.dictation.start()
    await voice.listened(1)
    await voice.say("and book the venue for the week after that one too", final: true)
    await rest(200)
    fits()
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

  func testSlash() async throws {
    let skills = (0..<200).map { ["name": "tool\($0)", "description": "Choice \($0)", "source": "user", "id": "\($0)"] }
    server.answers["agentSkills/list"] = { Sample.json(["json": skills]) }
    await talk.writing.stock()
    talk.write("/choice 199", caret: 11)
    await until("filtered skill") { self.talk.writing.options.count == 1 }
    let stale = try XCTUnwrap(talk.writing.options.first)
    talk.write("/tool199", caret: 8)
    XCTAssertFalse(talk.writing.options.isEmpty)
    talk.writing.choose(stale)
    XCTAssertEqual(talk.draft, "/tool199")
    talk.write("/choice 19", caret: 10)
    await until("updated list") { self.talk.writing.options.count > 1 }
    talk.write("/choice 199", caret: 11)
    await until("filtered again") { self.talk.writing.options.count == 1 }
    talk.writing.choose(try XCTUnwrap(talk.writing.options.first))
    XCTAssertEqual(talk.draft, "/tool199 ")
    talk.write("/tool199 go", caret: 11)
    await talk.send()
    XCTAssertEqual(server.bodies["threads/send"]?.last?["text"] as? String, "/tool199\ngo")
    XCTAssertEqual(server.bodies["threads/send"]?.last?["groupId"] as? String, "g")
  }

  func testEditing() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(1, "", extra: ["blocks": [Sample.text("Go"), Sample.file("paper", "plan.pdf")]])],
                      run: Sample.run("running"))
    }
    await talk.load()
    let row = try XCTUnwrap(talk.rows?.first { $0.kind == .user })
    talk.draft = "Unsent"
    talk.beginEdit(try XCTUnwrap(row.edit))
    XCTAssertEqual(talk.draft, "Go")
    talk.draft = "Updated"
    server.answers["threads/rewind"] = { throw Failure.server }
    await talk.send()
    XCTAssertEqual(talk.draft, "Updated")
    XCTAssertNotNil(talk.editing)
    XCTAssertNil(server.bodies["threads/send"])
    server.answers["threads/rewind"] = nil
    server.answers["threads/send"] = { throw Failure.server }
    await talk.send()
    XCTAssertEqual(server.bodies["threads/send"]?.last?["artifactIds"] as? [String], ["paper"])
    XCTAssertNil(server.bodies["artifacts/create"])
    XCTAssertNil(talk.editing)
    XCTAssertEqual(talk.draft, "Updated")
    server.answers["threads/send"] = nil
    await talk.send()
    XCTAssertEqual(server.bodies["threads/rewind"]?.count, 2)
    let sends = try XCTUnwrap(server.bodies["threads/send"])
    XCTAssertEqual(sends.last?["artifactIds"] as? [String], ["paper"])
    XCTAssertEqual(sends.first?["clientNonce"] as? String, sends.last?["clientNonce"] as? String)
  }

  func testRemovedPreview() async throws {
    server.answers["links/preview"] = { #"{"json":{"title":"First","thumbnail":"https://example.org/photo"}}"# }
    talk.draft = "https://example.org/one https://example.org/two"
    await until("first preview") { self.talk.writing.card != nil }
    XCTAssertNil(talk.writing.card?.thumbnail)
    XCTAssertEqual(server.bodies["links/preview"]?.first?["url"] as? String, "https://example.org/one")
    talk.writing.remove()
    talk.draft += " more"
    server.answers["threads/send"] = { throw Failure.server }
    await talk.send()
    XCTAssertTrue(talk.writing.removed)
    server.answers["threads/send"] = nil
    await talk.send()
    XCTAssertEqual(server.bodies["threads/send"]?.last?["linkPreview"] as? Bool, false)
    talk.draft = "next"
    await talk.send()
    XCTAssertNil(server.bodies["threads/send"]?.last?["linkPreview"])
  }

  func testKeyboardContext() async throws {
    let long = String(repeating: "Question ", count: 60) + "Why?"
    server.answers["threads/get"] = {
      Sample.snapshot((1...8).map { $0 == 8 ? Sample.bot($0, long) : Sample.user($0, "Earlier") })
    }
    await talk.load()
    XCTAssertNil(field.conversationContext)
    await openKeyboard()
    let context = try XCTUnwrap(field.conversationContext as? UIMessageConversationContext)
    XCTAssertEqual(context.entries.count, 6)
    XCTAssertEqual(context.entries.last?.text.count, 300)
    XCTAssertTrue(context.entries.last?.text.hasSuffix("Why?") == true)
    XCTAssertEqual((context.entries.last as? UIMessageConversationContext.MessageEntry)?.wasSentBySelf, false)
    field.resignFirstResponder()
    await until("context released") { self.field.conversationContext == nil }
  }

  func testWritingTools() async throws {
    let original = Language.shared.code
    defer { Language.shared.activate(original) }
    for dark in [false, true] {
      Language.shared.activate(dark ? "fr" : "en")
      window.overrideUserInterfaceStyle = dark ? .dark : .light
      screen.view.backgroundColor = UIColor(Tokens.background)
      let question = dark ? "Prépare le compte rendu de la réunion." : "Draft the meeting notes."
      let answer = dark ? "Quel document dois-je utiliser ?" : "Which document should I use?"
      let title = dark ? "Ordre du jour" : "Meeting agenda"
      let skill = dark ? "Résumer" : "Summarize"
      server.answers["threads/get"] = { Sample.snapshot([Sample.user(1, question), Sample.bot(2, answer)]) }
      server.answers["agentSkills/list"] = {
        Sample.json(["json": [["name": skill, "id": "summary", "source": "user", "description": title]]])
      }
      server.answers["links/preview"] = { Sample.json(["json": ["title": title]]) }
      await talk.load()
      await talk.writing.stock()
      func picture(_ name: String) async {
        field.resignFirstResponder()
        await until("keyboard down") { self.composer.maxY > self.window.bounds.height - 100 }
        window.layoutIfNeeded()
        let render = UIGraphicsImageRenderer(bounds: window.bounds)
        let image = render.image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: image)
        attachment.name = (dark ? "dark-" : "light-") + name
        attachment.lifetime = .keepAlways
        add(attachment)
      }
      talk.write("/", caret: 1)
      await until("skill list") { self.talk.writing.options.first?.name == skill && self.screen.picker.view.frame.height > 44 }
      await picture("slash")
      talk.writing.choose(try XCTUnwrap(talk.writing.options.first))
      await until("skill inserted") { self.field.text == "/\(skill) " }
      talk.draft += "https://example.org/agenda"
      await until("preview") { self.talk.writing.card?.title == title }
      await picture("preview")
      let edit = try XCTUnwrap(talk.rows?.first?.edit)
      talk.beginEdit(edit)
      await until("original text") { self.field.text == question }
      await picture("editing")
      talk.editing = nil
      await until("edit dismissed") { self.screen.composer.view.frame.height < 100 }
      talk.answer(try XCTUnwrap(talk.rows?.last?.target))
      await until("reply shown") { self.screen.composer.view.frame.height > 100 }
      await openKeyboard()
      XCTAssertEqual(field.text, question)
      await picture("reply")
      talk.answer(nil)
      XCTAssertEqual(talk.draft, question)
      XCTAssertNil(server.bodies["threads/rewind"])
      talk.draft = ""
    }
  }

  func testSlashBoundaries() async throws {
    let engine = try XCTUnwrap(session.engine)
    let catalog = #"{"json":[{"name":"Notes","id":"n","source":"user","description":"Draft @team"}]}"#
    for draft in ["hi /", "/\n", "/Draft @team"] {
      let result = try await engine.slash(catalog, draft, false, draft.utf16.count)
      XCTAssertTrue(result.isEmpty, draft)
    }
    let shared = try await engine.slash(catalog, "/", true, 1)
    XCTAssertEqual(shared.map(\.id), ["skill:n", "settings-general", "settings-usage"])
    server.answers["agentSkills/list"] = { catalog }
    await talk.writing.stock()
    talk.write("/Not", caret: 4)
    await until("notes") { self.talk.writing.options.first?.name == "Notes" }
    talk.writing.choose(try XCTUnwrap(talk.writing.options.first))
    talk.write("/NotesX", caret: 7)
    talk.write("/Notes hello", caret: 12)
    await talk.send()
    XCTAssertEqual(server.bodies["threads/send"]?.last?["text"] as? String, "/Notes hello")
  }

  func testPreviewDuringLogout() async throws {
    var release: CheckedContinuation<String, Never>?
    var cancelled = false
    server.answers["links/preview"] = {
      let result = await withCheckedContinuation { release = $0 }
      cancelled = Task.isCancelled
      return result
    }
    talk.draft = "https://example.org/first"
    await until("request") { release != nil }
    talk.draft = "https://example.org/second"
    await talk.send()
    XCTAssertNil(server.bodies["threads/send"]?.last?["linkPreview"])
    XCTAssertEqual(server.bodies["threads/send"]?.last?["text"] as? String, "https://example.org/second")
    talk.draft = "Unsent"
    XCTAssertTrue(session.conversation(with: talk.chat) === talk)
    await session.logout(revoke: false)
    release?.resume(returning: #"{"json":{"title":"First"}}"#)
    await until("old request cancelled") { cancelled }
    XCTAssertTrue(talk.draft.isEmpty)
    XCTAssertNil(talk.writing.card)
    XCTAssertNil(talk.context)
  }

  func testRemoveSentCard() async throws {
    let url = "https://example.org/plan"
    let page = Sample.snapshot([Sample.bot(1, [Sample.text(url), Sample.link(url, "compact")])])
    server.answers["threads/get"] = { page }
    await talk.load()
    let message = try XCTUnwrap(talk.rows?.first?.previewID)
    server.answers["threads/get"] = { Sample.snapshot([Sample.bot(1, url)]) }
    await talk.removePreview(message)
    XCTAssertEqual(server.bodies["messages/removeLinkPreview"]?.first?["messageId"] as? String, "e1")
    XCTAssertEqual(talk.rows?.first?.text, url)
    XCTAssertNil(talk.rows?.first?.card)
  }
}

extension Composing {
  func testLostRewind() async throws {
    let edit = try XCTUnwrap(talk.rows?.first?.edit)
    talk.beginEdit(edit)
    talk.answer(talk.rows?.last?.target)
    XCTAssertNil(talk.reply)
    server.answers["threads/rewind"] = {
      self.server.answers["threads/get"] = { Sample.snapshot([]) }
      throw URLError(.timedOut)
    }
    await talk.send()
    XCTAssertEqual(server.bodies["threads/send"]?.count, 1)
    XCTAssertNil(talk.editing)
  }

  func testFileOnlyRetry() async throws {
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.user(1, "", extra: ["blocks": [Sample.file("paper", "plan.pdf")]])])
    }
    await talk.load()
    let edit = try XCTUnwrap(talk.rows?.first?.edit)
    talk.beginEdit(edit)
    XCTAssertTrue(talk.canSend)
    talk.cancelEdit()
    XCTAssertFalse(talk.canSend)
    talk.beginEdit(edit)
    server.answers["threads/send"] = { throw URLError(.timedOut) }
    await talk.send()
    XCTAssertEqual(talk.pending.map(\.name), ["plan.pdf"])
    XCTAssertTrue(talk.canSend)
    talk.pending.removeAll()
    XCTAssertFalse(talk.canSend)
  }

  func testSwipeExclusions() async throws {
    final class Pan: UIPanGestureRecognizer {
      var x = 120.0
      override func velocity(in view: UIView?) -> CGPoint { CGPoint(x: 120, y: 1) }
      override func location(in view: UIView?) -> CGPoint { CGPoint(x: x, y: 0) }
    }
    let cell = UICollectionViewCell(frame: CGRect(x: 0, y: 0, width: 390, height: 80))
    let swipe = ReplySwipe(cell)
    swipe.talk = talk
    let pan = Pan()
    swipe.line = talk.lines?.last
    XCTAssertTrue(swipe.gestureRecognizerShouldBegin(pan))
    pan.x = 8
    XCTAssertFalse(swipe.gestureRecognizerShouldBegin(pan))
    pan.x = 120
    let table = "| A | B |\n| --- | --- |\n| a | b |"
    server.answers["threads/get"] = {
      Sample.snapshot([Sample.bot(1, "Before\n\n```\ncode\n```"), Sample.bot(2, table),
        Sample.bot(3, [Sample.image("a")]), Sample.bot(4, [Sample.file("b", "plan.pdf")])])
    }
    await talk.load()
    let rows = try XCTUnwrap(talk.lines)
    XCTAssertEqual(rows.count, 4)
    for line in rows {
      swipe.line = line
      XCTAssertFalse(swipe.gestureRecognizerShouldBegin(pan))
    }
  }
}
