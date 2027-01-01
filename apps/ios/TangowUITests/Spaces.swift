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
    XCTAssertTrue(app.navigationBars.buttons["Lab"].waitForExistence(timeout: 4))
    // Other empty spaces say the same, off screen.
    XCTAssertTrue(
      app.staticTexts.matching(identifier: "Tap + to create a bot").allElementsBoundByIndex
        .contains(where: \.isHittable))
    app.navigationBars.buttons["Lab"].tap()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label == 'Lab'")).firstMatch.isSelected)
    let personal = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Personal'")).firstMatch
    XCTAssertTrue(personal.label.contains("●") || personal.label.contains("unread"))
    let menu = XCTAttachment(screenshot: app.screenshot())
    menu.name = "Spaces"
    menu.lifetime = .keepAlways
    add(menu)
    app.buttons.matching(NSPredicate(format: "label CONTAINS 'All spaces'")).firstMatch.tap()
    let writer = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Writer'")).firstMatch
    XCTAssertTrue(writer.wait(for: \.isHittable, toEqual: true, timeout: 5))
    // Folded, the empty space also trapped larger screens in an endless layout.
    app.scrollViews.buttons["Lab"].tap()
    app.swipeUp()
    XCTAssertFalse(writer.isHittable)
    app.bar.buttons["Home"].tap()
    XCTAssertTrue(writer.wait(for: \.isHittable, toEqual: true, timeout: 5))
    app.navigationBars.buttons["All spaces"].tap()
    personal.tap()
    XCTAssertTrue(planner.wait(for: \.isHittable, toEqual: true, timeout: 4))

    // A visit to a distant space keeps this one where it was.
    // Held at the end, so that the list neither runs on nor bounces.
    planner.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(
      forDuration: 0.05,
      thenDragTo: app.navigationBars.firstMatch.coordinate(
        withNormalizedOffset: CGVector(dx: 0.5, dy: 2)),
      withVelocity: .default, thenHoldForDuration: 0.3)
    let low = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 9'")).firstMatch
    XCTAssertTrue(low.wait(for: \.isHittable, toEqual: true, timeout: 4))
    let y = low.frame.minY
    app.navigationBars.buttons["Personal"].tap()
    app.buttons["Studio 4"].tap()
    XCTAssertTrue(app.navigationBars.buttons["Studio 4"].waitForExistence(timeout: 4))
    app.navigationBars.buttons["Studio 4"].tap()
    personal.tap()
    XCTAssertTrue(low.wait(for: \.isHittable, toEqual: true, timeout: 4))
    XCTAssertEqual(low.frame.minY, y, accuracy: 2)
  }
}
