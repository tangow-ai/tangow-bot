import XCTest

@MainActor final class ModelJourney: XCTestCase {
  let app = XCUIApplication()
  func button(_ name: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
  }
  func tap(_ name: String) {
    let target = button(name)
    XCTAssertTrue(target.waitForExistence(timeout: 8), name)
    if !target.isHittable { app.swipeUp(velocity: .slow) }
    target.tap()
  }
  func back() { app.navigationBars.buttons.firstMatch.tap() }
  func choose(_ label: String, _ option: String) {
    tap(label)
    tap(option)
  }
  func testSettings() {
    continueAfterFailure = false
    app.launch()
    signIn(app, password: "apps")
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 14))
    for french in [false, true] {
      func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: app.screenshot())
        picture.name = (french ? "dark-" : "light-") + name
        picture.lifetime = .keepAlways
        add(picture)
      }
      tap("Settings")
      choose("Appearance", french ? "Dark" : "Light")
      if french { choose("Language", "Français") }
      tap(french ? "Connexions" : "Connections")
      XCTAssertTrue(button("Studio").waitForExistence(timeout: 8))
      shot("connections")
      tap("Example AI")
      XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 4))
      shot("provider")
      back()
      tap("OpenAI compatible")
      tap(french ? "Avancé" : "Advanced")
      XCTAssertTrue(app.switches.firstMatch.waitForExistence(timeout: 4))
      shot("server")
      back()
      tap("Studio")
      XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 4))
      shot("voice-key")
      back()
      back()
      tap(french ? "Modèles" : "Models")
      let auto = french ? "Comment le mode Auto choisit" : "How Auto chooses"
      XCTAssertTrue(button(auto).waitForExistence(timeout: 6))
      shot("models")
      tap(french ? "Votre modèle par défaut" : "Your default")
      XCTAssertTrue(button("Summit").waitForExistence(timeout: 5))
      shot("picker")
      back()
      tap(auto)
      XCTAssertTrue(button(french ? "Rapide" : "Quick").waitForExistence(timeout: 5))
      shot("categories")
      back()
      back()
      tap(french ? "Voix" : "Voice")
      XCTAssertTrue(button("River").waitForExistence(timeout: 6))
      shot("voice")
      back()
      let usage = french ? "Utilisation" : "Usage"
      if !button(usage).isHittable { app.swipeUp(velocity: .slow) }
      tap(usage)
      XCTAssertTrue(button("Writer").waitForExistence(timeout: 6))
      shot("usage")
      tap("Writer")
      XCTAssertTrue(button("Swift").waitForExistence(timeout: 6))
      XCTAssertFalse(button("Summit").exists)
      shot("focus")
      back()
      tap(french ? "Catégories" : "Categories")
      XCTAssertTrue(button(french ? "Révision de la mémoire" : "Memory review").waitForExistence(timeout: 5))
      XCTAssertTrue(button(french ? "Recherche en mémoire" : "Memory search").exists)
      shot("memory-usage")
      tap(french ? "7 j" : "7d")
      XCTAssertTrue(
        app.staticTexts[
          french ? "Aucune utilisation sur cette période." : "No usage in this period."
        ].waitForExistence(timeout: 5))
      shot("empty")
      back()
      app.swipeDown()
      if french {
        app.terminate()
        app.launchArguments = [
          "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        tap("Réglages")
        XCTAssertTrue(app.navigationBars["Réglages"].waitForExistence(timeout: 5))
        for _ in 0..<4 where !button("Connexions").isHittable { app.swipeUp(velocity: .slow) }
        tap("Connexions")
        XCTAssertTrue(button("Abonnement Claude").waitForExistence(timeout: 8))
        for _ in 0..<3 where !button("Example AI").isHittable { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(button("Example AI").waitForExistence(timeout: 8))
        shot("largest-connections")
        tap("Example AI")
        XCTAssertTrue(app.secureTextFields.firstMatch.waitForExistence(timeout: 5))
        shot("largest-provider")
        back()
        back()
        for _ in 0..<4 where !button("Voix").isHittable { app.swipeUp(velocity: .slow) }
        tap("Voix")
        XCTAssertTrue(button("River").waitForExistence(timeout: 6))
        shot("largest-voice")
        app.terminate()
        app.launchArguments = []
        app.launch()
        tap("Réglages")
        choose("Apparence", "Système")
        choose("Langue", "English")
        signOut(app)
      } else {
        back()
      }
    }
  }
}
