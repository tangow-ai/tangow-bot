import XCTest

@MainActor final class FirstStart: XCTestCase {
  func testMailbox() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    if app.buttons["Settings"].exists {
      app.buttons["Settings"].tap()
      signOut(app)
      app.terminate()
      app.launch()
    }
    func tap(_ title: String) {
      let button = app.buttons[title]
      XCTAssertTrue(button.waitForExistence(timeout: 5), title)
      button.tap()
    }
    func shot(_ title: String) {
      let attachment = XCTAttachment(screenshot: app.screenshot())
      attachment.name = title
      attachment.lifetime = .keepAlways
      add(attachment)
    }
    XCTAssertTrue(app.buttons["Sign up"].waitForExistence(timeout: 5))
    shot("welcome")
    tap("Sign up")
    XCTAssertTrue(app.textFields["Name"].waitForExistence(timeout: 5))
    shot("signup")
    let email = app.textFields["Email"]
    email.tap()
    let address = "clay" + "@" + "example.invalid"
    email.typeText(address)
    chooseFixture(app, reopen: true)
    XCTAssertEqual(email.value as? String, address)
    XCTAssertTrue(app.textFields["Name"].exists)
    let password = app.secureTextFields.firstMatch
    password.tap()
    password.typeText("synthetic\n")
    XCTAssertTrue(app.buttons["Send again"].waitForExistence(timeout: 5))
    shot("verify")
    tap("Send again")
    XCTAssertTrue(app.buttons["Sent"].waitForExistence(timeout: 3))
    tap("Use another email")
    XCTAssertTrue(password.waitForExistence(timeout: 4))
    XCTAssertEqual(password.value as? String, "Password")
    tap("Sign in")
    XCTAssertTrue(app.buttons["Forgot password?"].waitForExistence(timeout: 5))
    shot("login")
    tap("Forgot password?")
    shot("forgot")
    tap("Send reset link")
    XCTAssertTrue(app.staticTexts["A new key is on its way."].waitForExistence(timeout: 5))
    shot("sent")
    tap("Back to sign in")
    XCTAssertTrue(password.waitForExistence(timeout: 4))
    password.tap()
    password.typeText("unverified\n")
    XCTAssertTrue(app.buttons["Send again"].waitForExistence(timeout: 5))
  }
}

extension FirstStart {
  func testFirstConversation() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    signIn(app, password: "onboard")
    func tap(_ title: String) {
      let button = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title))
        .firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 10), title)
      button.tap()
    }
    func shot(_ title: String) {
      let attachment = XCTAttachment(screenshot: app.screenshot())
      attachment.name = title
      attachment.lifetime = .keepAlways
      add(attachment)
    }
    XCTAssertTrue(app.staticTexts["Plug in a brain."].waitForExistence(timeout: 10))
    shot("model")
    tap("Provider")
    tap("OpenAI compatible")
    let url = app.textFields["Server URL"]
    XCTAssertTrue(url.waitForExistence(timeout: 5))
    url.tap()
    url.typeText("https://example.invalid")
    tap("Find models")
    XCTAssertTrue(app.buttons["Use a found model"].waitForExistence(timeout: 5))
    shot("custom")
    tap("Provider")
    tap("Anthropic API key")
    tap("Provider")
    tap("Example AI")
    let key = app.secureTextFields.firstMatch
    XCTAssertTrue(key.waitForExistence(timeout: 6))
    shot("key")
    key.tap()
    key.typeText("synthetic")
    tap("Continue")
    XCTAssertTrue(app.buttons["Connecting…"].waitForExistence(timeout: 5))
    shot("connecting")
    let name = app.textFields["Bot name"]
    XCTAssertTrue(name.waitForExistence(timeout: 10))
    for _ in 0..<6 {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.24)).press(
        forDuration: 0.1,
        thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.24)))
    }
    XCTAssertTrue(app.buttons["Floppy"].wait(for: \.isSelected, toEqual: true, timeout: 4))
    XCTAssertEqual(name.value as? String, "Floppy")
    shot("family")
    app.terminate()
    app.launch()
    XCTAssertTrue(name.waitForExistence(timeout: 10))
    shot("picker")
    tap("Windsor")
    tap("Continue")
    XCTAssertTrue(app.textViews["Message Windsor"].waitForExistence(timeout: 12))
    XCTAssertTrue(app.bar.buttons["Home"].wait(for: \.isHittable, toEqual: true, timeout: 5))
    shot("chat")
    app.bar.buttons["Home"].tap()
    tap("Settings")
    signOut(app)
  }
}

extension FirstStart {
  func testExecutorReturnsHome() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    if app.buttons["Settings"].waitForExistence(timeout: 1) {
      app.buttons["Settings"].tap()
      signOut(app)
    }
    chooseFixture(app)
    app.buttons["Sign up"].tap()
    let email = app.textFields["Email"]
    email.tap()
    email.typeText("executor" + "@" + "example.invalid")
    let password = app.secureTextFields.firstMatch
    password.tap()
    password.typeText("synthetic\n")
    let executor = app.descendants(matching: .any)["Executor"].firstMatch
    XCTAssertTrue(executor.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Settings"].exists)
    executor.tap()
    app.buttons["Continue"].tap()
    XCTAssertTrue(app.buttons["Settings"].wait(for: \.isHittable, toEqual: true, timeout: 8))
    app.buttons["Settings"].tap()
    signOut(app)
  }
}
