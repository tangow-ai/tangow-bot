import XCTest

final class Journey: XCTestCase {
  @MainActor func testJourney() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    if app.buttons["Settings"].exists {
      app.buttons["Settings"].tap()
      signOut(app)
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
    let first = app.buttons.matching(
      NSPredicate(
        format: "label CONTAINS %@", "Researcher for product launches and customer interviews")
    ).firstMatch
    XCTAssertTrue(app.staticTexts["No conversations yet"].waitForExistence(timeout: 5))
    XCTAssertTrue(first.waitForExistence(timeout: 9))
    XCTAssertTrue(first.label.contains("unread"))
    XCTAssertTrue(first.label.contains("The interview notes are ready."))
    XCTAssertTrue(first.label.contains("2025"))
    let writer = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Writer"))
      .firstMatch
    XCTAssertTrue(writer.label.contains("notifications silenced"))
    XCTAssertTrue(writer.label.contains("unread"))
    XCTAssertTrue(app.buttons["Planner, Weekly planning"].exists)
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = "Inbox"
    add(attachment)
    let top = first.frame.minY
    let retry = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Try again."))
      .firstMatch
    XCTAssertTrue(retry.waitForExistence(timeout: 8))
    XCTAssertEqual(first.frame.minY, top, accuracy: 1)
    XCTAssertTrue(retry.isHittable)
    // Shorter than the poll interval, so only the tap can clear the error.
    retry.tap()
    XCTAssertTrue(retry.waitForNonExistence(timeout: 2))
    let last = app.buttons["Release notes, notifications silenced, No messages yet"]
    if !last.exists { app.swipeUp() }
    XCTAssertTrue(last.waitForExistence(timeout: 3))
    app.terminate()
    app.launch()
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    app.buttons["Settings"].tap()
    let delete = app.buttons["Delete Draft helper"]
    XCTAssertTrue(delete.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Leave Notes"].exists)
    XCTAssertFalse(app.buttons["Restore Notes"].exists)
    let settings = XCTAttachment(screenshot: app.screenshot())
    settings.lifetime = .keepAlways
    settings.name = "Settings"
    add(settings)
    delete.tap()
    app.buttons["Cancel"].tap()
    delete.tap()
    app.buttons["Delete memories too"].tap()
    XCTAssertTrue(delete.waitForNonExistence(timeout: 5))
    signOut(app)
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
  }
}

@MainActor func signOut(_ app: XCUIApplication) {
  let button = app.buttons["Sign out"]
  if !button.isHittable { app.swipeUp() }
  button.tap()
}
