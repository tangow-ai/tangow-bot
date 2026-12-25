import XCTest

/// Reads and answers a conversation by touch. Runs after `Journey` signed out.
final class Talking: XCTestCase {
  let app = XCUIApplication()

  func shot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = name
    add(attachment)
  }
  func text(_ words: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words))
      .firstMatch
  }

  @MainActor func testTalking() throws {
    continueAfterFailure = false
    app.launch()
    signIn(app)

    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Researcher'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    XCTAssertTrue(row.label.contains("unread"))
    // Anywhere on the row opens it, not only its words.
    row.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.85)).tap()
    XCTAssertTrue(app.staticTexts["Could not load this chat"].waitForExistence(timeout: 5))
    let last = text("Answer 200")
    Thread.sleep(forTimeInterval: 4)
    XCTAssertFalse(last.exists)
    app.buttons["Try again."].tap()
    XCTAssertTrue(last.waitForExistence(timeout: 2.5))
    let field = app.composer
    XCTAssertTrue(field.isHittable)
    XCTAssertLessThanOrEqual(last.frame.maxY, field.frame.minY)
    let bar = app.bar.frame
    XCTAssertLessThan(field.frame.maxY, bar.minY)
    XCTAssertTrue(last.label.hasPrefix("Researcher"), "Each message says who wrote it")
    XCTAssertTrue(text("You").exists)
    XCTAssertFalse(app.buttons["Send"].exists)
    shot("Conversation")

    // Away from the end the round button shows, and brings the page back.
    let jump = app.buttons["Jump to latest"]
    XCTAssertFalse(jump.exists)
    app.swipeDown(velocity: .fast)
    XCTAssertTrue(jump.waitForExistence(timeout: 3))
    XCTAssertFalse(last.isHittable)
    jump.tap()
    XCTAssertTrue(jump.waitForNonExistence(timeout: 3))
    XCTAssertTrue(last.isHittable)

    // The field and the newest message ride above the keyboard, and go down with the finger.
    let rest = field.frame
    let bottom = last.frame.maxY
    field.tap()
    let keyboard = app.keyboards.firstMatch
    XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(field.frame.maxY, keyboard.frame.minY)
    // XCTest excludes the suggestion strip and reports the text inside its padded field.
    XCTAssertEqual(keyboard.frame.minY - field.frame.maxY, 65, accuracy: 4)
    XCTAssertLessThan(keyboard.frame.minY, bar.minY)
    XCTAssertEqual(app.bar.frame, bar, "The keyboard slides over the bar")
    XCTAssertLessThanOrEqual(last.frame.maxY, field.frame.minY)
    XCTAssertEqual(bottom - last.frame.maxY, rest.minY - field.frame.minY, accuracy: 2)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
      .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)))
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 3))
    XCTAssertEqual(field.frame.minY, rest.minY, accuracy: 2)
    XCTAssertEqual(app.bar.frame, bar)

    // Lines grow the field up to five.
    field.tap()
    field.typeText("one")
    let single = field.frame.height
    field.typeText("\ntwo\nthree\nfour\nfive")
    let five = field.frame.height
    XCTAssertGreaterThan(five, single * 3)
    field.typeText("\nsix\nseven")
    XCTAssertEqual(field.frame.height, five, accuracy: 4)
    let typed = field.value as? String
    XCTAssertEqual(typed?.components(separatedBy: "\n").count, 7)

    // A failed send gives the words back; the retry delivers them once.
    let send = app.buttons["Send"]
    send.tap()
    let failure = app.staticTexts["Failed to send message"]
    XCTAssertTrue(failure.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, typed)
    shot("Failed send")
    app.buttons["Dismiss error"].tap()
    XCTAssertTrue(failure.waitForNonExistence(timeout: 2))
    send.tap()
    XCTAssertTrue(send.waitForNonExistence(timeout: 3))
    let sent = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'You' AND label CONTAINS 'seven'"))
    XCTAssertTrue(sent.firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(text("Working").waitForExistence(timeout: 3))

    // The reply loses its connection halfway and still arrives whole, once.
    let words = (1...30).map { "word\($0)" }.joined(separator: " ")
    let reply = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@", words))
    XCTAssertTrue(reply.firstMatch.waitForExistence(timeout: 20))
    XCTAssertEqual(
      reply.firstMatch.label.components(separatedBy: "word17 ").count, 2, "Nothing twice")
    XCTAssertTrue(reply.firstMatch.isHittable)
    XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'word30'")).count, 1)
    XCTAssertFalse(text("Working").exists)
    shot("Reply")

    // An edge swipe goes back; the chat is read; unsent words wait.
    field.tap()
    field.typeText("later")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.35))
      .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.35)))
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    XCTAssertFalse(row.label.contains("unread"))

    // The primary bot has its own tab, and each tab keeps its place.
    row.tap()
    XCTAssertTrue(reply.firstMatch.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "later")
    let tabs = app.bar.buttons
    if keyboard.exists { app.swipeDown() }
    XCTAssertEqual(tabs.element(boundBy: 0).label, "Main bot")
    XCTAssertTrue(tabs["Home"].isSelected)
    tabs["Main bot"].tap()
    XCTAssertTrue(app.textViews["Message Main bot"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["BackButton"].exists)
    XCTAssertTrue(tabs["Main bot"].isSelected)
    XCTAssertFalse(tabs["Home"].isSelected)
    shot("Primary")
    tabs["Home"].tap()
    XCTAssertTrue(reply.firstMatch.waitForExistence(timeout: 3))
    // A second tap goes back to the list.
    tabs["Home"].tap()
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 5))
    app.buttons["Settings"].tap()
    signOut(app)
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
  }
}

extension XCUIApplication {
  /// The app draws its own tab bar, and `tabBars` only finds the system's.
  var bar: XCUIElement { otherElements["tabs"].firstMatch }
  /// The message field, told from those of a card by what it asks for.
  var composer: XCUIElement {
    textViews.matching(NSPredicate(format: "label BEGINSWITH 'Message ' OR label BEGINSWITH 'Answer '"))
      .firstMatch
  }
}

@MainActor func signIn(_ app: XCUIApplication, password value: String = "again") {
  if app.buttons["Settings"].waitForExistence(timeout: 1) {
    app.buttons["Settings"].tap()
    signOut(app)
  }
  let server = app.textFields["Server"]
  _ = server.waitForExistence(timeout: 5)
  server.tap()
  server.typeText("http://" + "127.0.0.1:" + String(port))
  let email = app.textFields["Email"]
  email.tap()
  email.typeText("test" + "@" + "example.invalid")
  let password = app.secureTextFields["Password"]
  password.tap()
  password.typeText(value + "\n")
}
