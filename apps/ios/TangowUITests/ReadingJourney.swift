import XCTest

@MainActor final class ReadingJourney: XCTestCase {
  let app = XCUIApplication()

  func testRead() {
    continueAfterFailure = false
    app.launch()
    func button(_ prefix: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }
    func resetLanguage() {
      app.buttons["Réglages"].tap()
      button("Apparence").tap()
      app.buttons["Système"].firstMatch.tap()
      button("Langue").tap()
      app.buttons["English"].firstMatch.tap()
      signOut(app)
    }
    if app.buttons["Réglages"].waitForExistence(timeout: 1) { resetLanguage() }
    for mode in ["light", "dark"] {
      signIn(app, password: "sharing")
      let french = mode == "dark"
      func capture(_ name: String) {
        let photo = XCTAttachment(screenshot: app.screenshot())
        photo.name = mode + "-" + name
        photo.lifetime = .keepAlways
        add(photo)
      }
      XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 15))
      app.buttons["Settings"].tap()
      button("Appearance").tap()
      app.buttons[french ? "Dark" : "Light"].firstMatch.tap()
      if french {
        button("Language").tap()
        app.buttons["Français"].firstMatch.tap()
      }
      app.navigationBars.buttons.firstMatch.tap()
      let helper = button("Helper 5")
      for _ in 0..<4 where !helper.isHittable { app.swipeUp() }
      helper.tap()
      let last = app.descendants(matching: .any).matching(
        NSPredicate(format: "label CONTAINS 'Your tickets'")
      ).firstMatch
      XCTAssertTrue(last.waitForExistence(timeout: 6))
      last.press(forDuration: 0.7)
      let select = app.buttons[french ? "Sélectionner le texte" : "Select text"]
      XCTAssertTrue(select.waitForExistence(timeout: 4))
      XCTAssertTrue(app.buttons[french ? "Partager" : "Share"].exists)
      capture("message")
      select.tap()
      let close = app.buttons[french ? "Fermer" : "Close"]
      XCTAssertTrue(close.waitForExistence(timeout: 4))
      XCTAssertTrue(
        app.textViews.matching(NSPredicate(format: "value CONTAINS 'Your tickets'")).firstMatch
          .exists)
      capture("selection")
      close.tap()
      let table = app.descendants(matching: .any).matching(
        NSPredicate(format: "label CONTAINS %@", french ? "Tableau" : "Table")
      ).firstMatch
      capture("bubble")
      table.tap()
      XCTAssertTrue(app.staticTexts["Riverside"].waitForExistence(timeout: 4))
      capture("records")
      close.tap()
      app.navigationBars.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 5'"))
        .firstMatch.press(forDuration: 0.7)
      let clear = app.buttons[french ? "Effacer la conversation" : "Clear conversation"]
      XCTAssertTrue(clear.waitForExistence(timeout: 4))
      capture("title")
      clear.tap()
      let cancel = app.alerts.buttons[french ? "Annuler" : "Cancel"]
      XCTAssertTrue(cancel.waitForExistence(timeout: 4))
      capture("clear")
      cancel.tap()
      XCTAssertTrue(last.exists)
      button("Helper 5").tap()
      button(french ? "Actions pour" : "Actions for").tap()
      app.buttons[french ? "Définir comme bot principal" : "Set as primary bot"].tap()
      XCTAssertTrue(cancel.waitForExistence(timeout: 4))
      capture("consent")
      cancel.tap()
      app.bar.buttons["Main bot"].tap()
      let main = app.navigationBars.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Main bot'")).firstMatch
      main.press(forDuration: 0.7)
      let share = app.buttons[french ? "Partager" : "Share"]
      share.tap()
      let stop = app.buttons[french ? "Arrêter le partage" : "Stop sharing"]
      XCTAssertTrue(stop.waitForExistence(timeout: 5))
      capture("stop")
      stop.tap()
      XCTAssertTrue(main.wait(for: \.isHittable, toEqual: true, timeout: 5))
      main.press(forDuration: 0.7)
      XCTAssertTrue(clear.waitForExistence(timeout: 4))
      XCTAssertFalse(share.exists)
      capture("private")
      clear.tap()
      cancel.tap()
      app.bar.buttons[french ? "Accueil" : "Home"].tap()
      for _ in 0..<2 { app.navigationBars.buttons.firstMatch.tap() }
    }
    resetLanguage()
  }
}
