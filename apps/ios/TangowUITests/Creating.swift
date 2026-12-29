import XCTest

@MainActor final class Creating: XCTestCase {
  let app = XCUIApplication()
  func button(_ label: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
  }
  func tap(_ label: String) {
    let item = button(label)
    XCTAssertTrue(item.waitForExistence(timeout: 8), label)
    if !item.isHittable { app.swipeUp(velocity: .slow) }
    item.tap()
  }
  func back() { app.navigationBars.buttons.firstMatch.tap() }

  func testCreationAndRoles() {
    continueAfterFailure = false
    app.launch()
    if app.buttons["Réglages"].waitForExistence(timeout: 1) {
      tap("Réglages")
      tap("Langue")
      tap("English")
      signOut(app)
    }
    signIn(app, password: "creation")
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
      back()
      let create = french ? "Créer" : "Create"
      let cancel = french ? "Annuler" : "Cancel"
      tap("Launch crew")
      XCTAssertTrue(
        app.navigationBars.buttons[french ? "Réglages du canal" : "Channel settings"]
          .waitForExistence(timeout: 5))
      XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5))
      shot("thread")
      back()
      tap(create)
      XCTAssertTrue(button(french ? "Nouveau bot" : "New bot").waitForExistence(timeout: 4))
      shot("create")
      tap(french ? "Nouveau canal" : "New channel")
      let writer = app.switches["Writer"].firstMatch
      XCTAssertTrue(writer.waitForExistence(timeout: 5))
      let field = app.textFields.firstMatch
      if !french {
        field.tap()
        field.typeText("Editorial\n")
        writer.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      }
      XCTAssertEqual(field.value as? String, "Editorial")
      XCTAssertTrue(
        button(french ? "Créer le canal" : "Create channel").wait(
          for: \.isEnabled, toEqual: true, timeout: 3))
      shot("group")
      if french {
        tap("Créer le canal")
        let title = app.navigationBars.buttons.matching(
          NSPredicate(format: "label BEGINSWITH 'Editorial'")
        ).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 6))
        tap("Réglages du canal")
        XCTAssertTrue(app.navigationBars["Réglages du canal"].waitForExistence(timeout: 4))
        back()
        back()
      } else {
        tap(cancel)
      }
      tap(create)
      tap(french ? "Nouvel espace" : "New space")
      XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
      shot("space")
      tap(cancel)
      for (label, action, name) in [
        ("Planning", french ? "Bot principal" : "Lead bot", "owner"),
        ("Launch crew", french ? "Quitter le canal" : "Leave channel", "member"),
      ] {
        let row = button(label)
        XCTAssertTrue(row.waitForExistence(timeout: 4))
        row.press(forDuration: 1)
        tap(french ? "Réglages du canal" : "Channel settings")
        let first = name == "member" ? "Launch on Friday." : action
        XCTAssertTrue(button(first).waitForExistence(timeout: 5))
        app.swipeUp(velocity: .slow)
        XCTAssertTrue(button(action).waitForExistence(timeout: 5))
        if name == "member" {
          XCTAssertTrue(button(french ? "Tout afficher (4)" : "Show all 4").waitForExistence(timeout: 5))
          shot(name)
          tap("Launch on Friday.")
          XCTAssertTrue(button(french ? "Supprimer" : "Delete").waitForExistence(timeout: 5))
          shot("editor")
          tap(cancel)
        } else {
          XCTAssertTrue(app.staticTexts[french ? "Rien pour l’instant" : "Nothing yet"].waitForExistence(timeout: 5))
          shot(name)
        }
        back()
      }
    }
    tap("Créer")
    tap("Nouveau bot")
    XCTAssertTrue(app.navigationBars.buttons["New Bot"].waitForExistence(timeout: 8))
    back()
    tap("Réglages")
    tap("Apparence")
    tap("Système")
    tap("Langue")
    tap("English")
    signOut(app)
  }
}
