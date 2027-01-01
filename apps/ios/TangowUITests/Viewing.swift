import XCTest

/// Opens the images, the file and the links of a conversation by touch.
final class Viewing: XCTestCase {
  let app = XCUIApplication()

  func shot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = name
    add(attachment)
  }

  @MainActor func testSecondChoice() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 4,'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()
    let second = app.buttons["Plan my week"]
    XCTAssertTrue(second.waitForExistence(timeout: 5))
    app.staticTexts["What first?"].press(forDuration: 1)
    XCTAssertTrue(app.buttons["👍"].waitForExistence(timeout: 4))
    app.buttons["👍"].tap()
    XCTAssertTrue(app.staticTexts["👍"].waitForExistence(timeout: 4))
    second.tap()
    XCTAssertTrue(app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'Week selected'")).firstMatch.waitForExistence(timeout: 6))
  }

  @MainActor func testAnswers() {
    continueAfterFailure = false
    app.launch()
    signIn(app, password: "turns")
    let tabs = app.bar.buttons
    let waiting = tabs["Your turn, things are waiting"]
    XCTAssertTrue(waiting.waitForExistence(timeout: 12))
    waiting.tap()
    let context = app.buttons["Open the conversation with Helper 1"]
    XCTAssertTrue(context.waitForExistence(timeout: 4))
    context.tap()
    XCTAssertTrue(app.buttons["Paris"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts["Could not open message"].exists)
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(context.waitForExistence(timeout: 4))
    tabs["Home"].tap()
    XCTAssertTrue(app.navigationBars.buttons["Lab"].waitForExistence(timeout: 5))
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 1,'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()
    XCTAssertTrue(app.buttons["Paris"].waitForExistence(timeout: 5))
    shot("Question")
    let question = app.staticTexts["Which city?"].firstMatch
    question.press(forDuration: 1)
    XCTAssertTrue(app.buttons["Copy"].waitForExistence(timeout: 4))
    app.buttons["Reply"].tap()
    let cancel = app.buttons["Cancel reply"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 4))
    XCTAssertTrue(app.buttons["Paris"].exists)
    cancel.tap()
    app.buttons["Paris"].tap()
    let allow = app.buttons["Allow once"]
    XCTAssertTrue(allow.waitForExistence(timeout: 5))
    XCTAssertTrue(tabs["Your turn"].waitForExistence(timeout: 6))
    XCTAssertTrue(app.buttons["Always allow this tool"].exists)
    shot("Approval")
    question.press(forDuration: 1)
    XCTAssertTrue(app.buttons["Reply"].waitForExistence(timeout: 4))
    app.buttons["Copy"].tap()
    app.buttons["Always allow this tool"].tap()
    XCTAssertTrue(app.staticTexts["Always allowed"].waitForExistence(timeout: 5))
    XCTAssertFalse(allow.exists)
    let key = app.secureTextFields["API key"]
    XCTAssertTrue(key.waitForExistence(timeout: 6))
    let empty = key.value as? String
    key.tap()
    key.typeText("sample")
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(key.waitForExistence(timeout: 6))
    key.tap()
    let keyboard = app.keyboards.firstMatch
    XCTAssertTrue(keyboard.waitForExistence(timeout: 4))
    XCTAssertLessThanOrEqual(key.frame.maxY, keyboard.frame.minY)
    let composer = app.composer
    XCTAssertTrue(composer.exists)
    XCTAssertLessThanOrEqual(composer.frame.maxY, keyboard.frame.minY)
    // The protected keyboard has a shorter accessory strip.
    XCTAssertEqual(keyboard.frame.minY - composer.frame.maxY, 27, accuracy: 4)
    XCTAssertLessThanOrEqual(key.frame.maxY, composer.frame.minY)
    app.buttons["Save"].tap()
    XCTAssertTrue(app.staticTexts["Could not send answer"].waitForExistence(timeout: 6))
    XCTAssertFalse(app.staticTexts["sample"].exists)
    XCTAssertFalse((key.value as? String ?? "").isEmpty)
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(row.waitForExistence(timeout: 6))
    row.tap()
    XCTAssertTrue(key.waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons["Save"].isEnabled)
    XCTAssertEqual(key.value as? String, empty)
    key.tap()
    key.typeText("example")
    app.buttons["Save"].tap()
    // The first refresh still shows the waiting card. The receipt alone clears the field.
    let cleared = NSPredicate { _, _ in (key.value as? String) == empty }
    expectation(for: cleared, evaluatedWith: key)
    waitForExpectations(timeout: 5)
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(row.waitForExistence(timeout: 6))
    row.tap()
    XCTAssertTrue(app.staticTexts["Saved"].waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["Summarize upcoming trips."].exists)
    app.buttons["Not now"].tap()
    XCTAssertTrue(app.staticTexts["Not now"].waitForExistence(timeout: 6))
    app.buttons["Edit"].tap()
    let name = app.textFields["Name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
    name.typeText(" Pro")
    app.buttons["Done"].tap()
    XCTAssertTrue(app.staticTexts["Create bot “Scout Pro”?"].waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(app.buttons["Create bot"].frame.maxY, composer.frame.minY)
    app.buttons["Create bot"].tap()
    let created = app.staticTexts["Created"].waitForExistence(timeout: 6)
    if !created { shot("After creation") }
    XCTAssertTrue(created)
  }

  @MainActor func testStackAndDraft() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 2,'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()
    func tap(_ name: String) {
      let button = app.buttons[name].firstMatch
      XCTAssertTrue(button.waitForExistence(timeout: 5), name)
      button.tap()
    }
    func awayAndBack() {
      app.swipeDown(velocity: .fast)
      tap("Jump to latest")
    }
    tap("Rome")
    shot("Stack")
    tap("Other…")
    let field = app.textFields["Other answer"]
    XCTAssertTrue(field.waitForExistence(timeout: 4))
    field.tap()
    field.typeText("Lyon")
    XCTAssertLessThanOrEqual(field.frame.maxY, app.composer.frame.minY)
    awayAndBack()
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Lyon")
    tap("Next")
    tap("Skip")
    tap("Send")
    tap("Edit")
    let to = app.textFields["To"]
    to.tap()
    to.typeText(" broken")
    tap("Done")
    XCTAssertTrue(app.staticTexts["Not an email address"].waitForExistence(timeout: 5))
    tap("Cancel")
    tap("Edit")
    let message = app.descendants(matching: .any).matching(
      NSPredicate(
        format: "label == 'Message' AND (elementType == %d OR elementType == %d)",
        XCUIElement.ElementType.textView.rawValue, XCUIElement.ElementType.textField.rawValue)
    ).firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 5))
    message.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
    message.typeText(" Enjoy!")
    tap("Done")
    awayAndBack()
    XCTAssertTrue(app.buttons["Edit"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.buttons["Edit"].value as? String, "Here is the route. Enjoy!")
    shot("Edited draft")
    tap("Discard")
    XCTAssertFalse(app.buttons["Edit"].exists)
    app.buttons["Undo"].tap()
    tap("Discard")
    XCTAssertTrue(app.buttons["Undo"].waitForNonExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["Discarded"].exists)
    XCTAssertFalse(app.buttons["Sending…"].exists)
    XCTAssertFalse(app.buttons["Edit"].exists)
    XCTAssertTrue(app.staticTexts["Discard refused"].waitForExistence(timeout: 8))
    tap("Send")
    XCTAssertTrue(app.staticTexts["Sent"].waitForExistence(timeout: 5))
    shot("Sent")
  }

  @MainActor func testViewing() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 0'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()

    // One that failed to load asks again on a tap, then opens.
    let failed = app.buttons["Image, from Helper 0"]
    XCTAssertTrue(failed.waitForExistence(timeout: 5))
    // iOS 26 lists a link among the buttons, iOS 27 among the links.
    let card = "You, Tickets for the opening, tickets.example.org"
    XCTAssertTrue(app.buttons[card].exists || app.links[card].exists)
    shot("Media")
    failed.tap()
    let close = app.buttons["Close"]
    XCTAssertFalse(close.waitForExistence(timeout: 1.5))
    failed.tap()
    XCTAssertTrue(close.waitForExistence(timeout: 3))
    XCTAssertFalse(app.buttons["Image 1 of 5, from You"].isHittable)
    close.tap()
    XCTAssertTrue(close.waitForNonExistence(timeout: 3))

    // The system reads the file, under its own name.
    app.swipeDown()
    let file = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Budget notes.txt'"))
      .firstMatch
    XCTAssertTrue(file.waitForExistence(timeout: 3))
    file.tap()
    let reader = app.navigationBars["Budget notes"]
    XCTAssertTrue(reader.waitForExistence(timeout: 8))
    shot("File")
    reader.buttons.matching(NSPredicate(format: "label ==[c] 'close' OR label ==[c] 'done'"))
      .firstMatch.tap()

    // An image sent without words is held for its own menu, which opens nothing.
    app.swipeUp()
    XCTAssertTrue(failed.waitForExistence(timeout: 3))
    XCTAssertLessThan(failed.frame.midY, app.bar.frame.minY - 80)
    failed.press(forDuration: 1)
    let reply = app.buttons["Reply"]
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    XCTAssertFalse(app.buttons["Copy"].exists)
    reply.tap()
    let cancel = app.buttons["Cancel reply"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 3))
    XCTAssertTrue(app.staticTexts["Replying to, Attachment"].exists)
    XCTAssertFalse(close.exists)
    cancel.tap()
    XCTAssertTrue(cancel.waitForNonExistence(timeout: 3))
    app.swipeDown()
    file.press(forDuration: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    XCTAssertFalse(reader.exists)
    app.buttons["Copy"].tap()
    XCTAssertTrue(reply.waitForNonExistence(timeout: 3))

    // Five images: a swipe, a thumbnail, a double tap, and down to close.
    let pile = app.buttons["Image 1 of 5, from You"]
    XCTAssertTrue(pile.waitForExistence(timeout: 5))
    // A long press offers the words sent with them, and opens nothing.
    pile.press(forDuration: 1)
    let copy = app.buttons["Copy"]
    XCTAssertTrue(copy.waitForExistence(timeout: 3))
    copy.tap()
    XCTAssertTrue(copy.waitForNonExistence(timeout: 3))
    XCTAssertFalse(close.exists)
    pile.tap()
    XCTAssertTrue(close.waitForExistence(timeout: 3))
    // The first shares its name with the pile, still there behind.
    let picked = { (n: Int) in
      self.app.buttons.matching(
        NSPredicate(format: "label == %@ AND selected == true", "Image \(n) of 5, from You")
      ).count == 1
    }
    XCTAssertTrue(picked(1))
    let page = app.images["Image 1 of 5, from You"]
    XCTAssertTrue(page.waitForExistence(timeout: 3))
    shot("Viewer")
    app.swipeLeft()
    XCTAssertTrue(app.images["Image 2 of 5, from You"].waitForExistence(timeout: 3))
    XCTAssertTrue(picked(2) && !picked(1))
    app.buttons["Image 3 of 5, from You"].tap()
    let last = app.images["Image 3 of 5, from You"]
    XCTAssertTrue(last.waitForExistence(timeout: 3))
    let share = app.buttons["Share"]
    XCTAssertTrue(share.isEnabled)
    // Zoomed in, a swipe moves the picture instead of the page.
    let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    middle.doubleTap()
    Thread.sleep(forTimeInterval: 0.6)
    app.swipeRight(velocity: .slow)
    XCTAssertTrue(picked(3))
    // Fingers that start outside the picture, then on it: the viewer stays while it was zoomed in.
    app.pinch(withScale: 0.2, velocity: -1)
    XCTAssertFalse(close.waitForNonExistence(timeout: 1.5))
    app.buttons["Image 3 of 5, from You"].tap()
    last.pinch(withScale: 0.2, velocity: -1)
    XCTAssertFalse(close.waitForNonExistence(timeout: 1.5))
    XCTAssertTrue(picked(3))
    middle.press(
      forDuration: 0.05,
      thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
    XCTAssertTrue(close.waitForNonExistence(timeout: 3))
    XCTAssertTrue(pile.isHittable)

    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
    XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 5))
  }

  /// What leaves the app is the picture on screen, and only once it is known to be one.
  @MainActor func testSharing() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Helper 0'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    while row.frame.maxY > app.bar.frame.minY { app.swipeUp(velocity: .slow) }
    row.tap()
    XCTAssertTrue(app.buttons["Image, from Helper 0"].waitForExistence(timeout: 5))
    app.swipeDown()
    app.buttons["Image 1 of 5, from You"].tap()
    let share = app.buttons["Share"]
    XCTAssertTrue(share.waitForExistence(timeout: 3))

    // The fourth takes its time, and arrives when the third is on screen.
    app.buttons["Image 4 of 5, from You"].tap()
    XCTAssertFalse(share.isEnabled)
    app.buttons["Image 3 of 5, from You"].tap()
    XCTAssertTrue(app.images["Image 3 of 5, from You"].waitForExistence(timeout: 3))
    XCTAssertTrue(share.isEnabled)
    Thread.sleep(forTimeInterval: 8)
    share.tap()
    let name = app.descendants(matching: .any)["LP.CaptionBar.TopCaption"].firstMatch
    XCTAssertTrue(name.waitForExistence(timeout: 8))
    XCTAssertEqual(name.label, "View 2")
    app.otherElements["PopoverDismissRegion"].tap()
    XCTAssertTrue(name.waitForNonExistence(timeout: 3))

    // The fifth is no picture at first.
    app.buttons["Image 5 of 5, from You"].tap()
    let again = app.buttons.matching(
      NSPredicate(format: "label == 'Image 5 of 5, from You' AND selected == false")
    ).firstMatch
    XCTAssertTrue(again.waitForExistence(timeout: 3))
    XCTAssertFalse(share.isEnabled)
    again.tap()
    XCTAssertTrue(app.images["Image 5 of 5, from You"].waitForExistence(timeout: 3))
    XCTAssertTrue(share.isEnabled)
  }
}
