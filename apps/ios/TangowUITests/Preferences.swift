import XCTest

@MainActor final class Preferences: XCTestCase {
  let app = XCUIApplication()

  private func shot(_ name: String) {
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.name = name
    picture.lifetime = .keepAlways
    add(picture)
  }

  private func choose(_ label: String, _ option: String) {
    let picker = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    for _ in 0..<3 where !picker.isHittable { app.swipeUp() }
    picker.tap()
    app.buttons[option].firstMatch.tap()
  }

  func testFrench() {
    continueAfterFailure = false
    app.launch()
    if app.buttons["Réglages"].waitForExistence(timeout: 1) {
      app.buttons["Réglages"].tap()
      choose("Langue", "English")
      XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 4))
      signOut(app)
    }
    signIn(app, password: "turns")
    let tabs = app.bar.buttons
    XCTAssertTrue(tabs["Your turn, things are waiting"].waitForExistence(timeout: 12))
    app.buttons["Settings"].tap()
    choose("Language", "Français")
    XCTAssertTrue(app.navigationBars["Réglages"].waitForExistence(timeout: 4))
    choose("Apparence", "Clair")
    for mode in ["light", "dark"] {
      if mode == "dark" {
        app.terminate()
        app.launchArguments += [
          "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        XCTAssertTrue(tabs["À toi, des choses t'attendent"].waitForExistence(timeout: 12))
        app.buttons["Réglages"].tap()
        choose("Apparence", "Sombre")
      }
      let back = app.navigationBars.buttons.firstMatch
      XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
      shot(mode + "-settings")
      back.tap()
      XCTAssertTrue(tabs["Accueil"].waitForExistence(timeout: 4))
      shot(mode + "-home")
      tabs["À toi, des choses t'attendent"].tap()
      let open = app.buttons["Ouvrir la conversation avec Helper 1"]
      XCTAssertTrue(open.waitForExistence(timeout: 4))
      shot(mode + "-turns")
      open.tap()
      XCTAssertTrue(app.buttons["Paris"].waitForExistence(timeout: 6))
      shot(mode + "-cards")
      app.navigationBars.buttons.firstMatch.tap()
      tabs["Rechercher"].tap()
      XCTAssertTrue(
        app.staticTexts["Rechercher conversations, fichiers et routines"].waitForExistence(
          timeout: 4))
      shot(mode + "-search")
    }
    app.terminate()
    app.launchArguments = []
    app.launch()
    XCTAssertTrue(app.buttons["Réglages"].waitForExistence(timeout: 5))
    app.buttons["Réglages"].tap()
    choose("Apparence", "Système")
    choose("Langue", "English")
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 4))
    signOut(app)
  }
}
