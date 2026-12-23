import XCTest

final class Journey: XCTestCase {
  @MainActor func testJourney() throws {
    let app = XCUIApplication()
    app.launch()
    let submit = app.buttons["Sign in"]
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
    XCTAssertFalse(submit.isEnabled)
    let server = app.textFields["Server"]
    server.tap()
    server.typeText("http://" + "127.0.0.1:" + String(port))
    let email = app.textFields["Email"]
    email.tap()
    email.typeText("test" + "@" + "example.invalid")
    let password = app.secureTextFields["Password"]
    password.tap()
    password.typeText("wrong\n")
    XCTAssertTrue(app.staticTexts["Could not continue"].waitForExistence(timeout: 5))
    password.tap()
    password.typeText("again\n")
    let empty = app.staticTexts["No conversations yet"]
    XCTAssertTrue(empty.waitForExistence(timeout: 5))
    app.terminate()
    app.launch()
    XCTAssertTrue(empty.waitForExistence(timeout: 5))
    app.buttons["Account"].tap()
    app.buttons["Sign out"].tap()
    XCTAssertTrue(submit.waitForExistence(timeout: 5))
  }
}
