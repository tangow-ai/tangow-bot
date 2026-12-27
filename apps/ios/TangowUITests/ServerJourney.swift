import XCTest

@MainActor final class ServerJourney: XCTestCase {
  func testServerSheet() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    signIn(app)
    func tap(_ name: String) {
      let button = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 10), name)
      button.tap()
    }
    func shot(_ name: String) {
      let image = XCTAttachment(screenshot: app.screenshot())
      image.name = name
      image.lifetime = .keepAlways
      add(image)
    }
    tap("Settings")
    for french in [false, true] {
      tap("Appearance")
      tap(french ? "Dark" : "Light")
      if french { tap("Language"); tap("Français") }
      let prefix = french ? "dark-" : "light-"
      let name = french ? "Serveur" : "Server"
      XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 5))
      shot(prefix + "settings")
      tap(name)
      let toggle = app.switches[french ? "Protégé par Cloudflare Access" : "Cloudflare Access protected"]
      XCTAssertTrue(toggle.waitForExistence(timeout: 4))
      XCTAssertFalse(app.buttons[french ? "Utiliser le serveur par défaut" : "Use default server"].exists)
      shot(prefix + "server")
      toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 4))
      shot(prefix + "access")
      tap(french ? "Annuler" : "Cancel")
      let exit = app.buttons[french ? "Se déconnecter" : "Sign out"]
      for _ in 0..<8 where !exit.isHittable { app.swipeUp() }
      exit.tap()
      let email = app.textFields[french ? "E-mail" : "Email"]
      XCTAssertTrue(email.waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons[name].value as? String == "http://" + "127.0.0.1:" + String(port))
      shot(prefix + "sign-in")
      email.tap()
      email.typeText("test" + "@" + "example.invalid")
      let password = app.secureTextFields.firstMatch
      password.tap()
      password.typeText("again\n")
      tap(french ? "Réglages" : "Settings")
    }
    tap("Apparence")
    tap("Système")
    tap("Langue")
    tap("English")
    signOut(app)
    XCTAssertTrue(app.buttons["Server"].waitForExistence(timeout: 5))
    app.buttons["Server"].tap()
    tap("Use default server")
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Sign in"].isEnabled)
  }
}
