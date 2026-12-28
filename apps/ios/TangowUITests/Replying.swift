import XCTest

/// Answers a message and reacts to it by touch, from the system's menu.
final class Replying: XCTestCase {
  let app = XCUIApplication()

  @MainActor func testPaste() {
    _ = open()
    func choose(_ label: String, _ option: String) {
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch.tap()
      app.buttons[option].firstMatch.tap()
    }
    for mode in ["light", "dark"] {
      if mode == "dark" {
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Settings"].tap()
        choose("Appearance", "Dark")
        choose("Language", "Français")
        XCTAssertTrue(app.navigationBars["Réglages"].waitForExistence(timeout: 4))
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 3'")).firstMatch.tap()
      }
      let field = app.textViews.firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      UIPasteboard.general.image = UIImage(systemName: "sun.max.fill")?.withTintColor(.orange)
      field.tap()
      field.press(forDuration: 1)
      let paste = app.descendants(matching: .any).matching(
        NSPredicate(format: "label IN %@", ["Paste", "Coller"])).firstMatch
      XCTAssertTrue(paste.waitForExistence(timeout: 5))
      shot(mode + "-paste")
      paste.tap()
      let remove = app.buttons.matching(
        NSPredicate(format: "label BEGINSWITH 'Remove ' OR label BEGINSWITH 'Retirer '")).firstMatch
      XCTAssertTrue(remove.waitForExistence(timeout: 5))
      shot(mode + "-photo")
      remove.tap()
      XCTAssertTrue(remove.waitForNonExistence(timeout: 3))
    }
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Réglages"].tap()
    choose("Apparence", "Système")
    choose("Langue", "English")
    signOut(app)
  }

  @MainActor func testAttach() {
    _ = open()
    app.buttons["Attach file"].tap()
    XCTAssertTrue(text("Photo library").waitForExistence(timeout: 3))
    XCTAssertTrue(text("Camera").exists)
    XCTAssertTrue(text("File").exists)
    shot("Attach")
  }

  func shot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = name
    add(attachment)
  }
  func text(_ words: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", words))
      .firstMatch
  }

  /// Opens the conversation, and returns its last message.
  @MainActor func open() -> XCUIElement {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 3'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()
    let last = text("Helper 3, " + words)
    XCTAssertTrue(last.waitForExistence(timeout: 5))
    return last
  }
  @MainActor func close() {
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
  }
  let words = "Stop 12 is booked. The guide knows when you arrive."
  var emoji: [XCUIElement] { ["👍", "👎", "❤️", "😂", "🎉", "😮"].map { app.buttons[$0] } }

  @MainActor func testKeyboardReading() {
    _ = open()
    let field = app.composer
    let keyboard = app.keyboards.firstMatch
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
    start.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)), withVelocity: .slow, thenHoldForDuration: 0.4)
    XCTAssertTrue(app.buttons["Jump to latest"].waitForExistence(timeout: 3))
    let label = (1...12).map { "Helper 3, Stop \($0) is booked." }.first {
      let line = text($0)
      return line.exists && line.frame.midY > 475 && line.frame.midY < 720
    }
    guard let label else { return XCTFail("No message in the reading area") }
    let line = text(label)
    let gap = field.frame.minY - line.frame.midY
    for _ in 0..<2 {
      field.tap()
      XCTAssertTrue(keyboard.waitForExistence(timeout: 4))
      XCTAssertEqual(field.frame.maxY, keyboard.frame.minY - 54, accuracy: 4)
      XCTAssertEqual(field.frame.minY - line.frame.midY, gap, accuracy: 3)
      XCUIDevice.shared.press(.home)
      app.activate()
      XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
      XCTAssertEqual(field.frame.minY - line.frame.midY, gap, accuracy: 3)
    }
    close()
  }

  @MainActor func testSlashSettings() {
    _ = open()
    let field = app.composer
    field.tap()
    field.typeText("/general")
    let general = app.buttons["Settings: General"]
    XCTAssertTrue(general.waitForExistence(timeout: 4))
    general.tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    let appearance = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Appearance'")).firstMatch
    appearance.tap()
    app.buttons["Dark"].firstMatch.tap()
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 4))
    XCTAssertFalse(app.buttons["Send"].exists)
    field.tap()
    field.typeText("/")
    XCTAssertTrue(general.waitForExistence(timeout: 4))
    shot("DarkSlash")
    field.typeText("gen")
    XCTAssertTrue(app.buttons["Settings: Usage"].waitForNonExistence(timeout: 4))
    shot("DarkFiltered")
    field.typeText("xyz")
    XCTAssertTrue(general.waitForNonExistence(timeout: 4))
    shot("DarkClosed")
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    appearance.tap()
    app.buttons["System"].firstMatch.tap()
    signOut(app)
  }

  @MainActor func testSwipeReply() {
    let last = open()
    let start = last.coordinate(withNormalizedOffset: CGVector(dx: 0.35, dy: 0.5))
    func drag(_ distance: CGFloat) {
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: distance, dy: 0)),
                  withVelocity: .slow, thenHoldForDuration: 0.1)
    }
    let cancel = app.buttons["Cancel reply"]
    drag(-75)
    XCTAssertFalse(cancel.exists)
    drag(50)
    XCTAssertFalse(cancel.exists)
    drag(100)
    XCTAssertTrue(cancel.waitForExistence(timeout: 3))
    shot("ReplySwipe")
    cancel.tap()
    close()
  }

  @MainActor func testReplying() {
    let last = open()
    let field = app.composer

    // The menu: six reactions on one line, then Reply, then Copy.
    let reply = app.buttons["Reply"]
    last.press(forDuration: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    for (one, next) in zip(emoji, emoji.dropFirst()) {
      XCTAssertLessThan(one.frame.midX, next.frame.midX)
      XCTAssertEqual(one.frame.midY, next.frame.midY, accuracy: 2)
    }
    XCTAssertLessThan(emoji[0].frame.maxY, reply.frame.midY)
    XCTAssertLessThan(reply.frame.midY, app.buttons["Copy"].frame.midY)
    shot("Message menu")
    emoji[2].tap()
    XCTAssertTrue(reply.waitForNonExistence(timeout: 3), "One choice closes the menu")
    XCTAssertTrue(text("Helper 3, \(words), ❤️").waitForExistence(timeout: 3))
    XCTAssertLessThanOrEqual(last.frame.maxY, field.frame.minY, "Still whole above the field")
    shot("Reaction")

    // One the server refuses goes away again.
    last.press(forDuration: 1)
    XCTAssertTrue(emoji[5].waitForExistence(timeout: 3))
    emoji[5].tap()
    XCTAssertTrue(reply.waitForNonExistence(timeout: 3))
    let refused = app.staticTexts["Resource not found"]
    XCTAssertTrue(refused.waitForExistence(timeout: 5))
    XCTAssertFalse(text("Helper 3, \(words), ❤️, 😮").exists)
    app.buttons["Dismiss error"].tap()

    // The banner opens above the field, closes, and changes its message.
    let cancel = app.buttons["Cancel reply"]
    last.press(forDuration: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    reply.tap()
    XCTAssertTrue(cancel.waitForExistence(timeout: 3))
    XCTAssertTrue(text("Replying to").exists)
    XCTAssertLessThan(cancel.frame.midY, field.frame.minY)
    XCTAssertFalse(app.keyboards.firstMatch.exists, "As in Expo, the field waits for a tap")
    cancel.tap()
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 3))
    text("You, Is stop 12 booked?").press(forDuration: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    reply.tap()
    XCTAssertTrue(cancel.waitForExistence(timeout: 3))
    field.tap()
    let keyboard = app.keyboards.firstMatch
    XCTAssertTrue(keyboard.waitForExistence(timeout: 4))
    XCTAssertEqual(field.frame.maxY, keyboard.frame.minY - 54, accuracy: 4)
    XCTAssertLessThan(cancel.frame.midY, field.frame.minY)
    field.typeText("For two people")
    shot("Replying")

    // A failed send gives the words and the quote back. The next one leaves with both.
    app.buttons["Send"].tap()
    XCTAssertTrue(app.staticTexts["Failed to send message"].waitForExistence(timeout: 5))
    XCTAssertTrue(cancel.exists)
    XCTAssertEqual(field.value as? String, "For two people")
    app.buttons["Send"].tap()
    XCTAssertTrue(text("You, Is stop 12 booked?, For two people").waitForExistence(timeout: 5))
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 3))
    shot("Replied")

    close()
  }

  /// At the largest text all six reactions still show, on two lines.
  @MainActor func testLargest() {
    app.launchArguments += [
      "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
    ]
    let last = open()
    last.press(forDuration: 1)
    XCTAssertTrue(emoji[0].waitForExistence(timeout: 3))
    shot("Largest menu")
    for one in emoji { XCTAssertTrue(one.isHittable, one.label) }
    for (one, below) in zip(emoji, emoji[3...]) {
      XCTAssertEqual(one.frame.midX, below.frame.midX, accuracy: 2)
      XCTAssertLessThan(one.frame.maxY, below.frame.midY)
    }
    emoji[5].tap()
    XCTAssertTrue(emoji[0].waitForNonExistence(timeout: 3), "One choice closes the menu")
    XCTAssertTrue(app.staticTexts["Resource not found"].waitForExistence(timeout: 5))
    app.buttons["Dismiss error"].tap()
    close()
  }
}
