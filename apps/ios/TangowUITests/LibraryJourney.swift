import XCTest

@MainActor final class LibraryJourney: XCTestCase {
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

  func testLibrary() {
    continueAfterFailure = false
    app.launch()
    if app.buttons["Réglages"].waitForExistence(timeout: 1) {
      app.buttons["Réglages"].tap()
      choose("Apparence", "Système")
      choose("Langue", "English")
      signOut(app)
    }
    signIn(app, password: "spaces")
    let tabs = app.bar.buttons
    let schedule = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Schedule.md'"))
      .firstMatch
    XCTAssertTrue(
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 0,'")).firstMatch
        .waitForExistence(timeout: 16))
    for mode in ["light", "dark"] {
      let french = mode == "dark"
      app.buttons["Settings"].tap()
      choose("Appearance", french ? "Dark" : "Light")
      if french { choose("Language", "Français") }
      app.navigationBars.buttons.firstMatch.tap()
      tabs[french ? "Bibliothèque" : "Library"].tap()
      XCTAssertTrue(schedule.waitForExistence(timeout: 8))
      shot(mode + "-library")
      schedule.tap()
      XCTAssertTrue(app.staticTexts["Spring exhibition"].waitForExistence(timeout: 5))
      shot(mode + "-markdown")
      let close = app.buttons[french ? "Fermer" : "Close"]
      let versions = app.buttons[french ? "Version 2 sur 2" : "Version 2 of 2"]
      versions.tap()
      shot(mode + "-versions")
      app.buttons["Versions"].firstMatch.tap()
      let first = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'v1'")).firstMatch
      XCTAssertTrue(first.waitForExistence(timeout: 4))
      shot(mode + "-choices")
      first.tap()
      XCTAssertTrue(app.staticTexts["Winter exhibition"].waitForExistence(timeout: 5))
      close.tap()
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Budget.csv'")).firstMatch.tap()
      XCTAssertTrue(app.staticTexts["Frames"].waitForExistence(timeout: 5))
      shot(mode + "-csv")
      close.tap()
      schedule.swipeLeft()
      let chart = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Attendance'"))
        .firstMatch
      chart.tap()
      XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 8))
      shot(mode + "-chart")
      close.tap()
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Venue.png'")).firstMatch.tap()
      XCTAssertTrue(app.images["Venue.png"].waitForExistence(timeout: 6))
      shot(mode + "-image")
      close.tap()
      chart.swipeRight()
      schedule.press(forDuration: 1)
      app.buttons[french ? "Voir dans la conversation" : "Show in conversation"].firstMatch.tap()
      XCTAssertTrue(app.navigationBars["Helper 0"].waitForExistence(timeout: 6))
      let expand = app.buttons[french ? "Ouvrir en plein écran" : "Open in full screen"]
      XCTAssertTrue(expand.waitForExistence(timeout: 8))
      XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 8))
      shot(mode + "-thread")
      expand.tap()
      XCTAssertTrue(app.navigationBars["Attendance"].waitForExistence(timeout: 5))
      if french {
        let link = app.webViews.links["Details"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 8))
        link.tap()
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 8))
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 8))
        XCTAssertTrue(link.waitForExistence(timeout: 8))
      }
      close.tap()
      XCTAssertTrue(app.navigationBars["Attendance"].waitForNonExistence(timeout: 5))
      app.navigationBars["Helper 0"].buttons.firstMatch.tap()
      XCTAssertTrue(schedule.waitForExistence(timeout: 5))
      tabs[french ? "Accueil" : "Home"].tap()
    }
    app.buttons["Réglages"].tap()
    choose("Apparence", "Système")
    choose("Langue", "English")
    signOut(app)
  }
}
