import XCTest

@MainActor final class Connectors: XCTestCase {
  let app = XCUIApplication()

  private func shot(_ name: String) {
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.name = name
    picture.lifetime = .keepAlways
    add(picture)
  }

  private func tap(_ name: String) {
    let button = app.buttons[name].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 6), name)
    button.tap()
  }

  private func choose(_ label: String, _ option: String) {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch.tap()
    tap(option)
  }

  private func back() { app.navigationBars.buttons.firstMatch.tap() }

  func testApps() {
    continueAfterFailure = false
    app.launch()
    signIn(app, password: "apps")
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 14))
    for french in [false, true] {
      let mode = french ? "dark-" : "light-"
      tap("Settings")
      choose("Appearance", french ? "Dark" : "Light")
      if french { choose("Language", "Français") }
      let catalog = french ? "Intégrations" : "Integrations"
      XCTAssertTrue(app.buttons[catalog].waitForExistence(timeout: 5))
      shot(mode + "settings")
      tap(catalog)
      let installed = french ? "Intégrations installées" : "Installed integrations"
      XCTAssertTrue(app.buttons[installed].waitForExistence(timeout: 5))
      shot(mode + "catalog")
      if french {
        let add = app.buttons["Ajouter Slack"]
        add.tap()
        XCTAssertTrue(app.buttons["Annuler"].waitForExistence(timeout: 4))
        XCTAssertFalse(add.isEnabled)
        tap("Annuler")
        XCTAssertTrue(add.waitForNonExistence(timeout: 5))
      }
      tap(french ? "Intégrations du serveur" : "Server integrations")
      XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 4))
      shot(mode + "setup")
      back()
      tap(installed)
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Gmail'")).firstMatch.tap()
      XCTAssertTrue(app.staticTexts["Prepare an email for review."].waitForExistence(timeout: 5))
      shot(mode + "accounts")
      back()
      if !french {
        tap("Add Notion")
        XCTAssertTrue(app.buttons["Cancel"].waitForExistence(timeout: 4))
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Gmail'")).firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Prepare an email for review."].waitForExistence(timeout: 5))
        back()
        let pending = app.buttons.matching(
          NSPredicate(format: "label CONTAINS 'Notion' AND label CONTAINS 'Connection pending'")
        ).firstMatch
        XCTAssertTrue(pending.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Add Notion"].exists)
      }
      back()
      tap(french ? "Apps personnalisées" : "Custom apps")
      XCTAssertTrue(app.switches["Writer"].waitForExistence(timeout: 5))
      shot(mode + "custom")
      back()
      back()
      let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 4,'")).firstMatch
      XCTAssertTrue(row.waitForExistence(timeout: 6))
      for _ in 0..<3 where row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
      row.tap()
      let authorize = french ? "Autoriser Gmail" : "Authorize Gmail"
      XCTAssertTrue(app.buttons[authorize].waitForExistence(timeout: 5))
      shot(mode + "thread")
      if french {
        tap(authorize)
        app.swipeDown(velocity: .fast)
        tap("Aller au plus récent")
        XCTAssertTrue(app.staticTexts["Connecté"].waitForExistence(timeout: 12))
      }
      back()
      app.terminate()
      app.launchArguments = [
        "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
      ]
      app.launch()
      tap(french ? "Réglages" : "Settings")
      for _ in 0..<3 where !app.buttons[catalog].isHittable { app.swipeUp(velocity: .slow) }
      tap(catalog)
      XCTAssertTrue(app.buttons[installed].waitForExistence(timeout: 6))
      if !app.buttons.matching(NSPredicate(format: "label CONTAINS 'Gmail'")).firstMatch.isHittable
      {
        app.swipeUp(velocity: .slow)
      }
      shot(mode + "largest")
      app.terminate()
      app.launchArguments = []
      app.launch()
    }
    tap("Réglages")
    choose("Apparence", "Système")
    choose("Langue", "English")
    signOut(app)
  }
}
