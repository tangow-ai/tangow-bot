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
    let tabs = app.bar.buttons
    XCTAssertTrue(tabs["Your turn, things are waiting"].waitForExistence(timeout: 14))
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
      tap(french ? "Intégrations du serveur" : "Server integrations")
      XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 4))
      shot(mode + "setup")
      back()
      tap(installed)
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Gmail'")).firstMatch.tap()
      XCTAssertTrue(app.staticTexts["Prepare an email for review."].waitForExistence(timeout: 5))
      shot(mode + "accounts")
      back()
      back()
      tap(french ? "Apps personnalisées" : "Custom apps")
      XCTAssertTrue(app.switches["Writer"].waitForExistence(timeout: 5))
      shot(mode + "custom")
      tap("Notebook")
      tap(french ? "Modifier" : "Edit")
      XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 4))
      shot(mode + "edit")
      tap(french ? "Annuler" : "Cancel")
      back()
      back()
      let turn = french ? "À toi, des choses t'attendent" : "Your turn, things are waiting"
      tabs[turn].tap()
      let authorize = french ? "Autoriser Gmail" : "Authorize Gmail"
      XCTAssertTrue(app.buttons[authorize].waitForExistence(timeout: 5))
      shot(mode + "turn")
      tap(french ? "Ouvrir la conversation avec Helper 4" : "Open the conversation with Helper 4")
      XCTAssertTrue(app.buttons[authorize].waitForExistence(timeout: 5))
      shot(mode + "thread")
      if french {
        tap(authorize)
        XCTAssertTrue(app.staticTexts["Connecté"].waitForExistence(timeout: 6))
      }
      back()
      tabs[french ? "Accueil" : "Home"].tap()
    }
    tap("Réglages")
    choose("Apparence", "Système")
    choose("Langue", "English")
    signOut(app)
  }
}
