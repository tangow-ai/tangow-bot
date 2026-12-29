import XCTest

@MainActor final class Organizing: XCTestCase {
  func testOrganizeHome() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    func button(_ name: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }
    func tap(_ name: String) {
      let item = button(name)
      XCTAssertTrue(item.waitForExistence(timeout: 6), name)
      item.tap()
    }
    if button("Réglages").waitForExistence(timeout: 1) {
      tap("Réglages")
      tap("Langue")
      tap("English")
      signOut(app)
    }
    signIn(app, password: "organize")
    for french in [false, true] {
      func shot(_ name: String) {
        let photo = XCTAttachment(screenshot: app.screenshot())
        photo.name = (french ? "dark-" : "light-") + name
        photo.lifetime = .keepAlways
        add(photo)
      }
      tap("Settings")
      tap("Appearance")
      tap(french ? "Dark" : "Light")
      if french {
        tap("Language")
        tap("Français")
      }
      app.navigationBars.buttons.firstMatch.tap()
      let cancel = french ? "Annuler" : "Cancel"
      tap(french ? "Créer" : "Create")
      tap(french ? "Nouvelle section" : "New section")
      XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
      shot("new")
      tap(cancel)
      let projects = button("Projects")
      XCTAssertTrue(projects.waitForExistence(timeout: 5))
      projects.press(forDuration: 1)
      tap(french ? "Organiser" : "Organize")
      let source = app.staticTexts["Writer"]
      XCTAssertTrue(source.waitForExistence(timeout: 5))
      shot("organize")
      tap("Projects")
      XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
      XCTAssertFalse(app.keyboards.firstMatch.exists)
      shot("edit")
      tap(cancel)
      if !french {
        let target = app.staticTexts["Planner"]
        XCTAssertTrue(target.waitForExistence(timeout: 4))
        source.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(
          forDuration: 0.8,
          thenDragTo: target.coordinate(
            withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)), withVelocity: .slow,
          thenHoldForDuration: 0.4)
        XCTAssertTrue(app.staticTexts["Move refused"].waitForExistence(timeout: 5))
        XCTAssertLessThan(source.frame.minY, target.frame.minY)
      }
      app.navigationBars.buttons.firstMatch.tap()
      XCTAssertTrue(app.staticTexts["Move refused"].waitForExistence(timeout: 5))
      shot("error")
      let writer = button("Writer")
      XCTAssertTrue(writer.waitForExistence(timeout: 4))
      writer.press(forDuration: 1)
      tap(french ? "Déplacer vers" : "Move to")
      XCTAssertTrue(
        button(french ? "Nouvelle section" : "New section").waitForExistence(timeout: 4))
      shot("move")
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.09)).tap()
      let all = french ? "Tous les espaces" : "All spaces"
      tap("Personal")
      XCTAssertTrue(button(all).waitForExistence(timeout: 4))
      shot("switcher")
      tap(all)
      XCTAssertTrue(app.navigationBars.buttons[all].waitForExistence(timeout: 5))
      XCTAssertTrue(button("Design").wait(for: \.isHittable, toEqual: true, timeout: 5))
      shot("all")
      if !french {
        tap("Design")
        XCTAssertTrue(app.navigationBars.buttons["Design"].waitForExistence(timeout: 6))
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.navigationBars.buttons[all].waitForExistence(timeout: 5))
        tap("Studio")
        XCTAssertTrue(button("Design").waitForNonExistence(timeout: 4))
        tap("Studio")
        app.swipeUp(velocity: .slow)
        let pinned = button("Personal")
        XCTAssertTrue(pinned.wait(for: \.isHittable, toEqual: true, timeout: 4))
        let top = pinned.frame.minY
        app.bar.buttons["Library"].tap()
        app.bar.buttons["Home"].tap()
        XCTAssertTrue(app.navigationBars.buttons[all].waitForExistence(timeout: 5))
        XCTAssertEqual(pinned.frame.minY, top, accuracy: 10)
        pinned.tap()
        XCTAssertTrue(button("Archive").wait(for: \.isHittable, toEqual: true, timeout: 4))
        XCTAssertTrue(pinned.isHittable)
        XCTAssertEqual(pinned.frame.minY, top, accuracy: 10)
        pinned.tap()
      }
      tap(all)
      tap("Personal")
      XCTAssertTrue(app.navigationBars.buttons["Personal"].waitForExistence(timeout: 5))
    }
    tap("Réglages")
    tap("Apparence")
    tap("Système")
    tap("Langue")
    tap("English")
    signOut(app)
  }
}
