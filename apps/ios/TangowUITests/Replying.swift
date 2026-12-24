import XCTest

/// Answers a message and reacts to it by touch, from the system's menu.
final class Replying: XCTestCase {
  let app = XCUIApplication()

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

  @MainActor func testReplying() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 1'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()
    let words = "Stop 12 is booked. The guide knows when you arrive."
    let last = text("Helper 1, " + words)
    XCTAssertTrue(last.waitForExistence(timeout: 5))
    let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch

    // The menu: six reactions on one line, then Reply, then Copy.
    let reply = app.buttons["Reply"]
    last.press(forDuration: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    let emoji = ["👍", "👎", "❤️", "😂", "🎉", "😮"].map { app.buttons[$0] }
    for (one, next) in zip(emoji, emoji.dropFirst()) {
      XCTAssertLessThan(one.frame.midX, next.frame.midX)
      XCTAssertEqual(one.frame.midY, next.frame.midY, accuracy: 2)
    }
    XCTAssertLessThan(emoji[0].frame.maxY, reply.frame.midY)
    XCTAssertLessThan(reply.frame.midY, app.buttons["Copy"].frame.midY)
    shot("Message menu")
    emoji[2].tap()
    XCTAssertTrue(reply.waitForNonExistence(timeout: 3), "One choice closes the menu")
    XCTAssertTrue(text("Helper 1, \(words), ❤️").waitForExistence(timeout: 3))
    XCTAssertLessThanOrEqual(last.frame.maxY, field.frame.minY, "Still whole above the field")
    shot("Reaction")

    // One the server refuses goes away again.
    last.press(forDuration: 1)
    XCTAssertTrue(emoji[5].waitForExistence(timeout: 3))
    emoji[5].tap()
    XCTAssertTrue(reply.waitForNonExistence(timeout: 3))
    let refused = app.staticTexts["Resource not found"]
    XCTAssertTrue(refused.waitForExistence(timeout: 5))
    XCTAssertFalse(text("Helper 1, \(words), ❤️, 😮").exists)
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

    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
  }
}
