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
    chooseFixture(app)
    if !app.textFields["Email"].exists { app.buttons["Sign in"].tap() }
    XCTAssertFalse(submit.isEnabled)
    let email = app.textFields["Email"]
    email.tap()
    email.typeText("test" + "@" + "example.invalid")
    let password = app.secureTextFields["Password"]
    password.tap()
    password.typeText("wrong\n")
    XCTAssertTrue(app.staticTexts["Wrong email or password."].waitForExistence(timeout: 5))
    password.tap()
    password.typeText("redirect\n")
    XCTAssertTrue(app.staticTexts["Could not continue"].waitForExistence(timeout: 5))
    password.tap()
    password.typeText("again\n")
    let first = app.buttons.matching(
      NSPredicate(
        format: "label CONTAINS %@", "Researcher for product launches and customer interviews")
    ).firstMatch
    XCTAssertTrue(app.staticTexts["Tap + to create a bot"].waitForExistence(timeout: 5))
    XCTAssertTrue(first.waitForExistence(timeout: 9))
    XCTAssertTrue(app.navigationBars["Personal"].exists)
    XCTAssertFalse(app.navigationBars.buttons["Personal"].exists)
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
    app.swipeUp(velocity: .fast)
    XCTAssertTrue(last.waitForExistence(timeout: 3))
    XCTAssertLessThan(last.frame.maxY, app.bar.frame.minY)
    app.bar.buttons["Home"].tap()
    let back = XCTNSPredicateExpectation(
      predicate: NSPredicate { _, _ in abs(first.frame.minY - top) < 1 }, object: nil)
    wait(for: [back], timeout: 3)

    // A fold outlives the app.
    let projects = app.buttons["Projects"]
    XCTAssertEqual(projects.value as? String, "Expanded")
    projects.tap()
    XCTAssertTrue(first.waitForNonExistence(timeout: 2))
    app.terminate()
    app.launch()
    XCTAssertTrue(projects.waitForExistence(timeout: 5))
    XCTAssertEqual(projects.value as? String, "Collapsed, unread")
    XCTAssertFalse(first.exists)
    projects.tap()
    XCTAssertTrue(first.waitForExistence(timeout: 2))
    app.buttons["Settings"].tap()
    let delete = app.buttons["Delete Draft helper"]
    if !delete.isHittable { app.swipeUp() }
    XCTAssertTrue(delete.waitForExistence(timeout: 5))
    if !app.buttons["Leave Notes"].isHittable { app.swipeUp() }
    XCTAssertTrue(app.buttons["Leave Notes"].exists)
    XCTAssertFalse(app.buttons["Restore Notes"].exists)
    XCTAssertFalse(app.bar.buttons["Home"].isHittable, "Settings covers the bar")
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
  for _ in 0..<8 {
    if button.exists && button.isHittable { break }
    app.swipeUp()
  }
  button.tap()
}

@MainActor func chooseFixture(_ app: XCUIApplication, reopen: Bool = false) {
  let button = app.buttons["Server"]
  XCTAssertTrue(button.waitForExistence(timeout: 5))
  let address = "http://" + "127.0.0.1:" + String(port)
  if !reopen, button.value as? String == address { return }
  button.tap()
  let field = app.textFields["Server URL"]
  XCTAssertTrue(field.waitForExistence(timeout: 4))
  if app.buttons["Use default server"].exists {
    app.buttons["Use default server"].tap()
    XCTAssertTrue(field.waitForNonExistence(timeout: 4))
    button.tap()
  }
  field.tap()
  field.typeText(address)
  app.buttons["Save"].tap()
  XCTAssertTrue(field.waitForNonExistence(timeout: 8))
}
