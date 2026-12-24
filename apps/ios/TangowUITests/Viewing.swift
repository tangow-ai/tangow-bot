import XCTest

/// Opens the images, the file and the links of a conversation by touch.
final class Viewing: XCTestCase {
  let app = XCUIApplication()

  func shot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = name
    add(attachment)
  }

  @MainActor func testViewing() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 0'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()

    // One that failed to load asks again on a tap, then opens.
    let failed = app.buttons["Image, from Helper 0"]
    XCTAssertTrue(failed.waitForExistence(timeout: 5))
    // iOS 26 lists a link among the buttons, iOS 27 among the links.
    let card = "You, Tickets for the opening, tickets.example.org"
    XCTAssertTrue(app.buttons[card].exists || app.links[card].exists)
    shot("Media")
    failed.tap()
    let close = app.buttons["Close"]
    XCTAssertFalse(close.waitForExistence(timeout: 1.5))
    failed.tap()
    XCTAssertTrue(close.waitForExistence(timeout: 3))
    XCTAssertFalse(app.buttons["Image 1 of 4, from You"].isHittable)
    close.tap()
    XCTAssertTrue(close.waitForNonExistence(timeout: 3))

    // The system reads the file, under its own name.
    app.swipeDown()
    let file = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Budget notes.txt'"))
      .firstMatch
    XCTAssertTrue(file.waitForExistence(timeout: 3))
    file.tap()
    let reader = app.navigationBars["Budget notes"]
    XCTAssertTrue(reader.waitForExistence(timeout: 8))
    shot("File")
    reader.buttons.matching(NSPredicate(format: "label ==[c] 'close' OR label ==[c] 'done'"))
      .firstMatch.tap()

    // Four images: a swipe, a thumbnail, a double tap, and down to close.
    let pile = app.buttons["Image 1 of 4, from You"]
    XCTAssertTrue(pile.waitForExistence(timeout: 5))
    // A long press offers the words sent with them, and opens nothing.
    pile.press(forDuration: 1)
    let copy = app.buttons["Copy"]
    XCTAssertTrue(copy.waitForExistence(timeout: 3))
    copy.tap()
    XCTAssertTrue(copy.waitForNonExistence(timeout: 3))
    XCTAssertFalse(close.exists)
    pile.tap()
    XCTAssertTrue(close.waitForExistence(timeout: 3))
    // The first shares its name with the pile, still there behind.
    let picked = { (n: Int) in
      self.app.buttons.matching(
        NSPredicate(format: "label == %@ AND selected == true", "Image \(n) of 4, from You")
      ).count == 1
    }
    XCTAssertTrue(picked(1))
    let page = app.images["Image 1 of 4, from You"]
    XCTAssertTrue(page.waitForExistence(timeout: 3))
    shot("Viewer")
    app.swipeLeft()
    XCTAssertTrue(app.images["Image 2 of 4, from You"].waitForExistence(timeout: 3))
    XCTAssertTrue(picked(2) && !picked(1))
    app.buttons["Image 4 of 4, from You"].tap()
    let last = app.images["Image 4 of 4, from You"]
    XCTAssertTrue(last.waitForExistence(timeout: 3))
    let share = app.buttons["Share"]
    XCTAssertTrue(share.isEnabled)
    // Zoomed in, a swipe moves the picture instead of the page.
    let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    middle.doubleTap()
    Thread.sleep(forTimeInterval: 0.6)
    app.swipeRight(velocity: .slow)
    XCTAssertTrue(picked(4))
    middle.doubleTap()
    Thread.sleep(forTimeInterval: 0.6)
    middle.press(
      forDuration: 0.05,
      thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
    XCTAssertTrue(close.waitForNonExistence(timeout: 3))
    XCTAssertTrue(pile.isHittable)

    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
  }
}
