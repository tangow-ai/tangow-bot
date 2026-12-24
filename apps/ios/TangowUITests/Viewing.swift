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
    XCTAssertTrue(app.descendants(matching: .any)["Tickets for the opening, tickets.example.org"].exists
      || app.links.matching(NSPredicate(format: "label CONTAINS 'Tickets for the opening'")).count > 0)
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
    let file = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Budget notes.txt'")).firstMatch
    XCTAssertTrue(file.waitForExistence(timeout: 3))
    file.tap()
    let title = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Budget notes'"))
    XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 8) || app.buttons["Close"].exists)
    XCTAssertTrue(title.firstMatch.exists)
    shot("File")
    (app.buttons["Done"].exists ? app.buttons["Done"] : app.buttons["Close"]).tap()

    // Four images: a swipe, a thumbnail, a double tap, and down to close.
    let pile = app.buttons["Image 1 of 4, from You"]
    XCTAssertTrue(pile.waitForExistence(timeout: 5))
    pile.tap()
    XCTAssertTrue(close.waitForExistence(timeout: 3))
    let thumb = { (n: Int) in self.app.buttons["Image \(n) of 4, from You"] }
    XCTAssertTrue(thumb(1).isSelected)
    let page = app.images["Image 1 of 4, from You"]
    XCTAssertTrue(page.waitForExistence(timeout: 3))
    shot("Viewer")
    app.swipeLeft()
    XCTAssertTrue(app.images["Image 2 of 4, from You"].waitForExistence(timeout: 3))
    XCTAssertTrue(thumb(2).isSelected && !thumb(1).isSelected)
    thumb(4).tap()
    let last = app.images["Image 4 of 4, from You"]
    XCTAssertTrue(last.waitForExistence(timeout: 3))
    let share = app.buttons["Share"]
    XCTAssertTrue(share.isEnabled)
    // Zoomed in, a swipe moves the picture instead of the page.
    let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    middle.doubleTap()
    Thread.sleep(forTimeInterval: 0.6)
    app.swipeRight(velocity: .slow)
    XCTAssertTrue(thumb(4).isSelected)
    middle.doubleTap()
    Thread.sleep(forTimeInterval: 0.6)
    middle.press(
      forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
    XCTAssertTrue(close.waitForNonExistence(timeout: 3))
    XCTAssertTrue(pile.isHittable)

    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
  }
}
