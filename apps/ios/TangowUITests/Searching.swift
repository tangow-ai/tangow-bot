import XCTest

final class Searching: XCTestCase {
  @MainActor func testSearch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    signIn(app)
    XCTAssertTrue(app.buttons["Planner, Weekly planning"].waitForExistence(timeout: 12))
    let tabs = app.tabBars.buttons
    tabs["Search"].tap()
    let field = app.textFields["Search"]
    XCTAssertTrue(app.navigationBars["Search"].exists)
    XCTAssertTrue(app.staticTexts["Search conversations, files, and routines"].exists)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
    field.typeText("x")
    XCTAssertTrue(app.staticTexts["Searching…"].waitForExistence(timeout: 2))
    XCTAssertTrue(app.staticTexts["No results"].waitForExistence(timeout: 4))
    app.buttons["Clear"].tap()
    field.typeText("notes")
    XCTAssertTrue(app.buttons["Try again."].waitForExistence(timeout: 4))
    XCTAssertTrue(app.staticTexts["Could not search"].exists)
    app.buttons["Try again."].tap()
    let hit = app.buttons["Interview notes, message, Writer, Draft the reply."]
    XCTAssertTrue(hit.waitForExistence(timeout: 4))
    app.swipeUp()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = "Search"
    shot.lifetime = .keepAlways
    add(shot)
    field.tap()
    hit.tap()
    XCTAssertTrue(
      app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Latest reply'"))
        .firstMatch.waitForExistence(timeout: 5))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertEqual(field.value as? String, "notes")
    app.swipeUp()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    tabs["Home"].tap()
    tabs["Search"].tap()
    XCTAssertEqual(field.value as? String, "notes")
    XCTAssertTrue(hit.exists)
    app.swipeUp()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    tabs["Home"].tap()
    signIn(app)
    tabs["Search"].tap()
    XCTAssertEqual(field.value as? String, "Search")
    XCTAssertFalse(hit.exists)
    app.swipeUp()
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
    tabs["Home"].tap()
    app.buttons["Account"].tap()
    app.buttons["Sign out"].tap()
  }
}
