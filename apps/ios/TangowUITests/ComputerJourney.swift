import XCTest

@MainActor final class ComputerJourney: XCTestCase {
  func testDesktop() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    func button(_ word: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label CONTAINS %@", word)).firstMatch
    }
    func reset() {
      app.buttons["Réglages"].tap()
      button("Apparence").tap()
      app.buttons["Système"].firstMatch.tap()
      button("Langue").tap()
      app.buttons["English"].firstMatch.tap()
      signOut(app)
    }
    if app.buttons["Réglages"].waitForExistence(timeout: 1) { reset() }
    for french in [false, true] {
      signIn(app, password: "desktop")
      func capture(_ name: String) {
        let photo = XCTAttachment(screenshot: app.screenshot())
        photo.name = (french ? "dark-" : "light-") + name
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
      let helper = button("Helper 6")
      for _ in 0..<4 where !helper.isHittable { app.swipeUp() }
      helper.tap()
      let open = french ? "Ouvrir l'ordinateur" : "Open computer"
      let card = app.buttons.matching(identifier: open).element(boundBy: 1)
      XCTAssertTrue(card.waitForExistence(timeout: 8))
      capture("request")
      card.tap()
      let take = app.buttons[french ? "Prendre la main" : "Take control"].firstMatch
      XCTAssertTrue(take.waitForExistence(timeout: 8))
      let connecting = app.staticTexts[french ? "Connexion…" : "Connecting…"]
      XCTAssertTrue(connecting.waitForNonExistence(timeout: 8))
      capture("preview")
      if !french {
        app.buttons["Update available"].tap()
        XCTAssertTrue(app.staticTexts["No computers"].waitForExistence(timeout: 6))
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(take.waitForExistence(timeout: 6))
        app.bar.buttons["Library"].tap()
        app.bar.buttons["Home"].tap()
        XCTAssertTrue(take.waitForExistence(timeout: 6))
      }
      app.buttons[open].firstMatch.tap()
      let close = app.buttons[french ? "Fermer l'ordinateur" : "Close computer"]
      XCTAssertTrue(close.waitForExistence(timeout: 8))
      XCTAssertTrue(connecting.waitForNonExistence(timeout: 8))
      let previewSave = app.webViews.buttons["Save"]
      XCTAssertFalse(previewSave.exists && previewSave.isHittable)
      capture("watch")
      take.tap()
      let done = app.buttons[french ? "J'ai terminé" : "I’m done"]
      XCTAssertTrue(done.waitForExistence(timeout: 8))
      let save = app.webViews.buttons["Save"]
      XCTAssertTrue(save.waitForExistence(timeout: 8))
      capture("control")
      let field = app.webViews.textFields.firstMatch
      field.tap()
      field.typeText("Peas")
      XCTAssertEqual(field.value as? String, "Peas")
      save.tap()
      XCTAssertTrue(app.webViews.buttons["Saved"].waitForExistence(timeout: 5))
      done.tap()
      XCTAssertTrue(close.waitForNonExistence(timeout: 8))
      XCTAssertTrue(take.waitForExistence(timeout: 8))
      app.navigationBars.buttons.firstMatch.tap()
      app.navigationBars.buttons.firstMatch.tap()
      if french { reset() }
    }
  }
}
