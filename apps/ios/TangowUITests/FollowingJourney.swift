import XCTest

@MainActor final class FollowingJourney: XCTestCase {
  let app = XCUIApplication()

  func button(_ word: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", word)).firstMatch
  }

  func back() { app.navigationBars.buttons.firstMatch.tap() }

  func testFollowWork() {
    continueAfterFailure = false
    app.launch()
    func reset() {
      app.buttons["Réglages"].tap()
      button("Apparence").tap()
      app.buttons["Système"].firstMatch.tap()
      button("Langue").tap()
      app.buttons["English"].firstMatch.tap()
      signOut(app)
    }
    if app.buttons["Réglages"].waitForExistence(timeout: 1) { reset() }
    // Leave the first empty inbox for the sign-in journey.
    signIn(app, password: "apps")
    for french in [false, true] {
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
      button("Example Workspace Account").tap()
      let toggle = app.switches.matching(
        NSPredicate(format: "label CONTAINS %@", french ? "Mode débogage" : "Debug mode")
      ).firstMatch
      XCTAssertTrue(toggle.waitForExistence(timeout: 5))
      if toggle.value as? String != "1" {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      }
      capture("profile")
      back()
      back()
      let helper = button("Helper 6")
      for _ in 0..<4 where !helper.isHittable { app.swipeUp() }
      helper.tap()
      let steps = button(french ? "étape" : "step")
      XCTAssertTrue(steps.waitForExistence(timeout: 8))
      if !french {
        app.bar.buttons["Search"].tap()
        app.searchFields.firstMatch.typeText("platform")
        let hit = button("Platform change")
        XCTAssertTrue(hit.waitForExistence(timeout: 5))
        hit.tap()
        XCTAssertTrue(app.staticTexts["You, Platform seven."].waitForExistence(timeout: 5))
        app.bar.buttons["Home"].tap()
        XCTAssertEqual(steps.value as? String, "Collapsed")
      }
      steps.tap()
      if !french { XCTAssertEqual(steps.value as? String, "Expanded") }
      let read = app.buttons["Read"]
      XCTAssertTrue(read.waitForExistence(timeout: 5))
      capture("conversation")
      read.tap()
      XCTAssertTrue(app.staticTexts["Return at 18:30"].waitForExistence(timeout: 6))
      capture("call")
      let close = app.buttons[french ? "Fermer" : "Close"]
      close.tap()
      let table = app.descendants(matching: .any).matching(
        NSPredicate(format: "label CONTAINS %@", french ? "Tableau" : "Table")
      ).firstMatch
      XCTAssertTrue(table.waitForExistence(timeout: 4))
      button("Weekly digest").tap()
      XCTAssertTrue(close.waitForExistence(timeout: 5))
      XCTAssertTrue(
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Schedule two interviews'"))
          .firstMatch.waitForExistence(timeout: 6))
      capture("report")
      close.tap()
      let guide = app.buttons["Guide"]
      XCTAssertTrue(guide.waitForExistence(timeout: 6))
      guide.tap()
      let nested = button(french ? "1 étape" : "1 step")
      XCTAssertTrue(nested.waitForExistence(timeout: 6))
      nested.tap()
      XCTAssertTrue(app.buttons["Plan"].waitForExistence(timeout: 5))
      capture("helper")
      close.tap()
      let peer = button(french ? "Message de Helper 7" : "Message from Helper 7")
      if !peer.isHittable { app.swipeDown() }
      peer.tap()
      let latest = app.staticTexts.matching(
        NSPredicate(format: "label CONTAINS 'The first train leaves'")
      ).firstMatch
      XCTAssertTrue(latest.waitForExistence(timeout: 6))
      XCTAssertTrue(latest.isHittable)
      capture("exchange")
      func returnToExchange() {
        app.bar.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Your turn'")).firstMatch
          .tap()
        app.bar.buttons["Home"].tap()
      }
      if !french {
        returnToExchange()
        XCTAssertTrue(latest.waitForExistence(timeout: 5))
        XCTAssertTrue(latest.isHittable)
        XCTAssertFalse(button("Try again.").exists)
      }
      let earlier = button(french ? "Réessayez." : "Try again.")
      for _ in 0..<6 where !earlier.isHittable { app.swipeDown() }
      XCTAssertTrue(earlier.waitForExistence(timeout: 5))
      if !french {
        returnToExchange()
        XCTAssertTrue(earlier.waitForExistence(timeout: 5))
      }
      let anchor = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Route 32 via'"))
        .firstMatch
      let y = anchor.frame.minY
      earlier.tap()
      XCTAssertTrue(earlier.waitForNonExistence(timeout: 5))
      XCTAssertEqual(anchor.frame.minY, y, accuracy: 4)
      if !french {
        returnToExchange()
        XCTAssertTrue(anchor.waitForExistence(timeout: 5))
        XCTAssertEqual(anchor.frame.minY, y, accuracy: 4)
        XCTAssertTrue(latest.exists)
      }
      back()
      let child = button("Checks the timetable")
      if !child.isHittable { app.swipeDown() }
      child.tap()
      let link = button("Return to the plan")
      XCTAssertTrue(link.waitForExistence(timeout: 5))
      link.tap()
      XCTAssertTrue(steps.waitForExistence(timeout: 5))
      back()
      XCTAssertTrue(link.waitForExistence(timeout: 5))
      back()
      back()
      app.buttons[french ? "Réglages" : "Settings"].tap()
      button("Example Workspace Account").tap()
      XCTAssertTrue(toggle.waitForExistence(timeout: 5))
      toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      back()
      back()
    }
    reset()
  }
}
