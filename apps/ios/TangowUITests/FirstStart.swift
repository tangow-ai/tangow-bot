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
    chooseFixture(app)
    tap("Sign up")
    XCTAssertTrue(app.textFields["Name"].waitForExistence(timeout: 5))
    shot("signup")
    let email = app.textFields["Email"]
    email.tap()
    email.typeText("clay" + "@" + "example.invalid")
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
    tap("Example AI")
    let key = app.secureTextFields.firstMatch
    XCTAssertTrue(key.waitForExistence(timeout: 6))
    shot("key")
    key.tap()
    key.typeText("synthetic")
    tap("Continue")
    let name = app.textFields["Bot name"]
    XCTAssertTrue(name.waitForExistence(timeout: 10))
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
