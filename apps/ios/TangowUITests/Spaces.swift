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
    let menu = XCTAttachment(screenshot: app.screenshot())
    menu.name = "Spaces"
    menu.lifetime = .keepAlways
    add(menu)
    app.buttons.matching(NSPredicate(format: "label CONTAINS 'Personal'")).firstMatch.tap()
    XCTAssertTrue(planner.wait(for: \.isHittable, toEqual: true, timeout: 4))
  }
}
