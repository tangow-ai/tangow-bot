import XCTest

final class Journey: XCTestCase {
  @MainActor func testJourney() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    if app.buttons["Account"].exists {
      app.buttons["Account"].tap()
      app.buttons["Sign out"].tap()
    }
    let submit = app.buttons["Sign in"]
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
    XCTAssertFalse(submit.isEnabled)
    let server = app.textFields["Server"]
    XCTAssertEqual(server.value as? String, "Server")
    server.tap()
    server.typeText("http://" + "127.0.0.1:" + String(port))
    let email = app.textFields["Email"]
    email.tap()
    email.typeText("test" + "@" + "example.invalid")
    let password = app.secureTextFields["Password"]
    password.tap()
    password.typeText("wrong\n")
    XCTAssertTrue(app.staticTexts["Incorrect password."].waitForExistence(timeout: 5))
    password.tap()
    password.typeText("redirect\n")
    XCTAssertTrue(app.staticTexts["Could not continue"].waitForExistence(timeout: 5))
    password.tap()
    password.typeText("again\n")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let dismiss = springboard.buttons["Not Now"]
    if dismiss.waitForExistence(timeout: 2) { dismiss.tap() }
    let first = app.staticTexts.matching(
      NSPredicate(
        format: "label CONTAINS %@", "Researcher for product launches and customer interviews")
    ).firstMatch
    XCTAssertTrue(app.staticTexts["No conversations yet"].waitForExistence(timeout: 5))
    XCTAssertTrue(first.waitForExistence(timeout: 9))
    XCTAssertTrue(first.label.contains("unread"))
    XCTAssertTrue(first.label.contains("The interview notes are ready."))
    XCTAssertTrue(first.label.contains("2025"))
    let writer = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Writer"))
      .firstMatch
    XCTAssertTrue(writer.label.contains("notifications silenced"))
    XCTAssertTrue(writer.label.contains("unread"))
    XCTAssertTrue(app.staticTexts["Planner, Weekly planning"].exists)
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = "Inbox"
    add(attachment)
    let top = first.frame.minY
    let retry = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Try again."))
      .firstMatch
    XCTAssertTrue(retry.waitForExistence(timeout: 8))
    XCTAssertEqual(first.frame.minY, top, accuracy: 1)
    retry.tap()
    XCTAssertTrue(retry.waitForNonExistence(timeout: 4))
    let last = app.staticTexts["Release notes, notifications silenced, No messages yet"]
    if !last.exists { app.swipeUp() }
    XCTAssertTrue(last.waitForExistence(timeout: 3))
    app.terminate()
    app.launch()
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    app.buttons["Account"].tap()
    app.buttons["Sign out"].tap()
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
  }
}
