import XCTest

final class Searching: XCTestCase {
  @MainActor func testSearch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    signIn(app)
    XCTAssertTrue(app.buttons["Planner, Weekly planning"].waitForExistence(timeout: 12))
    let tabs = app.bar.buttons
    let turns = tabs["Your turn"]
    XCTAssertLessThan(tabs["Home"].frame.midX, turns.frame.midX)
    XCTAssertLessThan(turns.frame.midX, tabs["Search"].frame.midX)
    turns.tap()
    XCTAssertTrue(app.staticTexts["Nothing on your plate."].waitForExistence(timeout: 4))
    XCTAssertTrue(turns.isSelected)
    tabs["Search"].tap()
    let field = app.searchFields.firstMatch
    func shot(_ name: String) {
      let shot = XCTAttachment(screenshot: app.screenshot())
      shot.name = name
      shot.lifetime = .keepAlways
      add(shot)
    }
    /// Scrolls the page by a row of it: a swipe across the whole app can begin on the keyboard.
    func scroll(from row: XCUIElement, by distance: CGFloat) {
      let start = row.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      start.press(
        forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -distance)),
        withVelocity: .fast, thenHoldForDuration: 0)
    }
    let empty = app.staticTexts["Search conversations, files, and routines"]
    XCTAssertTrue(empty.exists)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
    shot("Prompt")
    field.typeText("x")
    XCTAssertTrue(app.staticTexts["Searching…"].waitForExistence(timeout: 2))
    XCTAssertTrue(app.staticTexts["No results"].waitForExistence(timeout: 4))
    app.buttons["Clear text"].tap()
    field.typeText("notes")
    XCTAssertTrue(app.buttons["Try again."].waitForExistence(timeout: 4))
    XCTAssertTrue(app.staticTexts["Could not search"].exists)
    shot("Failure")
    XCTAssertGreaterThanOrEqual(app.buttons["Try again."].frame.height, 44)
    XCTAssertTrue(tabs["Archivist"].waitForExistence(timeout: 12))
    app.buttons["Try again."].tap()
    let hit = app.buttons["Interview notes, message, Writer, Draft the reply."]
    XCTAssertTrue(hit.waitForExistence(timeout: 4))
    let first = app.buttons["Archive, conversation, Archivist, Saved notes"]
    XCTAssertTrue(first.exists)
    let group = app.buttons[
      "Venue notes, message, Launch crew for the spring release and its partners, The venue is booked."]
    scroll(from: group, by: 200)
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    // A second tap on the tab goes back to the first result.
    XCTAssertTrue(first.waitForNonExistence(timeout: 3))
    tabs["Search"].tap()
    XCTAssertTrue(first.waitForExistence(timeout: 3))
    XCTAssertTrue(first.isHittable)
    shot("Results")
    field.tap()
    hit.tap()
    let match = app.staticTexts["You, Draft the reply."]
    XCTAssertTrue(match.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Stop"].exists)
    app.buttons["Load earlier messages"].tap()
    XCTAssertTrue(app.buttons["Loading…"].waitForExistence(timeout: 2))
    XCTAssertTrue(app.staticTexts["You, Question 1"].waitForExistence(timeout: 5))
    match.press(forDuration: 1)
    let copy = app.buttons["Copy"]
    XCTAssertTrue(copy.waitForExistence(timeout: 3))
    copy.tap()
    app.buttons["Jump to latest"].tap()
    tabs["Home"].tap()
    tabs["Search"].tap()
    XCTAssertTrue(
      app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Latest reply'"))
        .firstMatch.waitForExistence(timeout: 5))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    // The system gives focus back from the second push on, once the pop has ended.
    field.tap()
    app.buttons["Reading, message, Writer, Line 185"].tap()
    let last = app.staticTexts["You, Line 190"]
    XCTAssertTrue(last.waitForExistence(timeout: 5))
    let start = last.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -160)),
                withVelocity: .slow, thenHoldForDuration: 0.5)
    XCTAssertTrue(last.isHittable)
    scroll(from: last, by: 120)
    XCTAssertTrue(app.staticTexts["You, Line 191"].waitForExistence(timeout: 3))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "notes")
    hit.tap()
    XCTAssertTrue(hit.waitForNonExistence(timeout: 3))
    tabs["Search"].tap()
    XCTAssertTrue(hit.waitForExistence(timeout: 3))
    group.tap()
    XCTAssertTrue(app.staticTexts["You, Thank you both."].waitForExistence(timeout: 5))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(hit.waitForExistence(timeout: 3))
    tabs["Home"].tap()
    tabs["Search"].tap()
    XCTAssertEqual(field.value as? String, "notes")
    XCTAssertTrue(hit.exists)
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    // Closing the search leaves its field on the page.
    field.tap()
    app.buttons["Close"].tap()
    tabs["Home"].tap()
    tabs["Search"].tap()
    XCTAssertTrue(field.waitForExistence(timeout: 2))
    tabs["Home"].tap()
    signIn(app)
    tabs["Search"].tap()
    XCTAssertEqual(field.value as? String, "Search")
    XCTAssertFalse(hit.exists)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
    scroll(from: empty, by: 100)
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    tabs["Home"].tap()
    app.buttons["Settings"].tap()
    signOut(app)
  }
}
