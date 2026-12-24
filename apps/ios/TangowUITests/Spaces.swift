import XCTest

final class Spaces: XCTestCase {
  @MainActor func testSwitch() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    signIn(app, password: "spaces")
    let planner = app.buttons["Planner, Weekly planning"]
    XCTAssertTrue(planner.waitForExistence(timeout: 14))
    XCTAssertTrue(planner.wait(for: \.isHittable, toEqual: true, timeout: 4))
    app.swipeRight()
    let empty = app.staticTexts["No conversations yet"]
    XCTAssertTrue(empty.waitForExistence(timeout: 4))
    XCTAssertTrue(empty.isHittable)
    app.navigationBars.buttons["Lab"].tap()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == 'Lab'")).firstMatch.isSelected)
    let personal = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Personal'")).firstMatch
    XCTAssertTrue(personal.label.contains("●") || personal.label.contains("unread"))
    let menu = XCTAttachment(screenshot: app.screenshot())
    menu.name = "Spaces"
    menu.lifetime = .keepAlways
    add(menu)
    personal.tap()
    XCTAssertTrue(planner.wait(for: \.isHittable, toEqual: true, timeout: 4))
  }
}
