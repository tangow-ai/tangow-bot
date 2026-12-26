import XCTest

@MainActor final class Management: XCTestCase {
  let app = XCUIApplication()
  func button(_ label: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", label)).firstMatch
  }
  func tap(_ label: String) {
    let item = button(label)
    XCTAssertTrue(item.exists || item.waitForExistence(timeout: 6), label)
    if !item.isHittable { app.swipeUp(velocity: .slow) }
    item.tap()
  }
  func back() { app.navigationBars.buttons.firstMatch.tap() }

  func testManage() {
    continueAfterFailure = false
    app.launch()
    signIn(app, password: "manage")
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 14))
    for french in [false, true] {
      func shot(_ name: String) {
        let photo = XCTAttachment(screenshot: app.screenshot())
        photo.name = (french ? "night-" : "day-") + name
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
      tap("Example Workspace Account")
      let change = french ? "Changer le mot de passe" : "Change password"
      XCTAssertTrue(button(change).waitForExistence(timeout: 5))
      shot("profile")
      tap(change)
      XCTAssertTrue(app.secureTextFields.element(boundBy: 2).waitForExistence(timeout: 5))
      shot("password")
      tap(french ? "Annuler" : "Cancel")
      back()
      app.buttons["space.menu"].tap()
      tap(french ? "Renommer l'espace" : "Rename space")
      XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
      shot("rename")
      app.alerts.buttons[french ? "Annuler" : "Cancel"].tap()
      tap(french ? "Compétences" : "Skills")
      XCTAssertTrue(button("draft-reply").waitForExistence(timeout: 6))
      shot("skills")
      if !french {
        tap("New skill")
        XCTAssertTrue(button("Save").wait(for: \.isEnabled, toEqual: true, timeout: 5))
        tap("Save")
        back()
        XCTAssertTrue(button("Discard").waitForExistence(timeout: 6))
        shot("failed")
        tap("Try again.")
        XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5))
        tap("Discard")
        XCTAssertTrue(button("Discard").waitForNonExistence(timeout: 5))
      }
      tap("draft-reply")
      XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 6))
      shot("editor")
      back()
      back()
      tap(french ? "Ordinateur" : "Computer")
      let reset = french ? "Réinitialiser l'ordinateur" : "Reset computer"
      XCTAssertTrue(button(reset).waitForExistence(timeout: 6))
      shot("computer")
      tap(reset)
      XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
      shot("reset")
      app.alerts.buttons[french ? "Annuler" : "Cancel"].tap()
      tap(french ? "Proxy du navigateur" : "Browser proxy")
      XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5))
      shot("proxy")
      tap(french ? "Annuler" : "Cancel")
      tap(french ? "Récupérer l'ordinateur" : "Recover computer")
      let close = french ? "Continuer en arrière-plan" : "Continue in Background"
      XCTAssertTrue(button(close).waitForExistence(timeout: 5))
      shot("progress")
      tap(close)
      XCTAssertTrue(app.navigationBars.buttons.firstMatch.isHittable)
      let pill = button(french ? "Récupération" : "Recovering")
      XCTAssertTrue(pill.waitForExistence(timeout: 5))
      XCTAssertGreaterThan(pill.frame.minY, app.navigationBars.firstMatch.frame.maxY)
      XCTAssertLessThan(pill.frame.midY, app.frame.midY)
      shot("pill")
      back()
      back()
      let row = button("Helper 3")
      XCTAssertTrue(row.waitForExistence(timeout: 6))
      XCTAssertLessThan(pill.frame.maxY, app.bar.frame.minY)
      shot("home")
      row.tap()
      let composer = app.textViews.firstMatch
      XCTAssertTrue(composer.waitForExistence(timeout: 6))
      composer.tap()
      XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 6))
      XCTAssertLessThan(pill.frame.maxY, composer.frame.minY)
      XCTAssertTrue(app.navigationBars.buttons.firstMatch.isHittable)
      shot("conversation")
      back()
      tap(french ? "Réglages" : "Settings")
      if french {
        app.terminate()
        app.launchArguments = [
          "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        tap("Réglages")
        tap("Example Workspace Account")
        XCTAssertTrue(button("Ajouter une photo").waitForExistence(timeout: 6))
        shot("largest-account")
        back()
        for _ in 0..<6 where !button("Compétences").exists { app.swipeUp(velocity: .slow) }
        tap("Compétences")
        XCTAssertTrue(button("Nouvelle compétence").waitForExistence(timeout: 5))
        shot("largest-skills")
        for _ in 0..<4 where !button("draft-reply").exists { app.swipeUp(velocity: .slow) }
        tap("draft-reply")
        XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 6))
        shot("largest-editor")
        back()
        back()
        for _ in 0..<5 where !button("Ordinateur").exists { app.swipeDown(velocity: .slow) }
        tap("Ordinateur")
        XCTAssertTrue(app.navigationBars.buttons.firstMatch.isHittable)
        XCTAssertTrue(button("Récupération").waitForExistence(timeout: 6))
        shot("largest-pill")
        app.terminate()
        app.launchArguments = []
        app.launch()
        tap("Réglages")
        tap("Apparence")
        tap("Système")
        tap("Langue")
        tap("English")
      }
      signOut(app)
      if !french { signIn(app, password: "manage") }
    }
  }
}
