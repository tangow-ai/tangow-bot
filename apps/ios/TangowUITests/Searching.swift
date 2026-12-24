import XCTest

final class Searching: XCTestCase {
  @MainActor func testSearch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    signIn(app)
    XCTAssertTrue(app.buttons["Planner, Weekly planning"].waitForExistence(timeout: 12))
    let tabs = app.bar.buttons
    tabs["Search"].tap()
    let field = app.searchFields.firstMatch
    func shot(_ name: String) {
      let shot = XCTAttachment(screenshot: app.screenshot())
      shot.name = name
      shot.lifetime = .keepAlways
      add(shot)
    }
    XCTAssertTrue(app.staticTexts["Search conversations and files"].exists)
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
    app.swipeUp()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    // A second tap on the tab goes back to the first result.
    XCTAssertTrue(first.waitForNonExistence(timeout: 3))
    tabs["Search"].tap()
    XCTAssertTrue(first.waitForExistence(timeout: 3))
    XCTAssertTrue(first.isHittable)
    shot("Results")
    field.tap()
    hit.tap()
    XCTAssertTrue(
      app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Latest reply'"))
        .firstMatch.waitForExistence(timeout: 5))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    // The system gives focus back from the second push on, once the pop has ended.
    field.tap()
    hit.tap()
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertFalse(app.keyboards.firstMatch.waitForExistence(timeout: 2))
    XCTAssertEqual(field.value as? String, "notes")
    hit.tap()
    XCTAssertTrue(hit.waitForNonExistence(timeout: 3))
    tabs["Search"].tap()
    XCTAssertTrue(hit.waitForExistence(timeout: 3))
    let group = app.buttons[
      "Venue notes, message, Launch crew for the spring release and its partners, The venue is booked."]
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
    app.swipeUp()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    tabs["Home"].tap()
    app.buttons["Settings"].tap()
    signOut(app)
  }
}
