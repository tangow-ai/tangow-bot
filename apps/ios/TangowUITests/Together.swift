import XCTest

/// Reads and answers a group by touch, until the person is no longer in it. Runs last: the group
/// does not come back.
final class Together: XCTestCase {
  let app = XCUIApplication()

  func shot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.lifetime = .keepAlways
    attachment.name = name
    add(attachment)
  }
  func text(_ words: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", words))
      .firstMatch
  }

  @MainActor func testGathering() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let name = "Launch crew for the spring release and its partners"
    let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 12))
    XCTAssertTrue(row.label.hasSuffix("The venue is booked."))
    row.tap()
    XCTAssertTrue(text("Noor Haddad, The venue is booked.").waitForExistence(timeout: 5))
    XCTAssertTrue(text("Writer, The announcement is ready to read.").exists)
    XCTAssertTrue(text("You, Thank you both.").exists)
    let title = name + ", Researcher for product launches and interviews, Writer, Planner, Release notes"
    func header(_ label: String) -> XCUIElement {
      app.navigationBars.descendants(matching: .any)
        .matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
    XCTAssertTrue(header(title).exists)
    shot("Group")

    // A reaction to one bot, then a reply to the other person.
    text("Writer, The announcement is ready to read.").press(forDuration: 1)
    let party = app.buttons["🎉"]
    XCTAssertTrue(party.waitForExistence(timeout: 3))
    party.tap()
    XCTAssertTrue(party.waitForNonExistence(timeout: 3))
    XCTAssertTrue(
      text("Writer, The announcement is ready to read., 🎉").waitForExistence(timeout: 3))
    text("Noor Haddad, The venue is booked.").press(forDuration: 1)
    let reply = app.buttons["Reply"]
    XCTAssertTrue(reply.waitForExistence(timeout: 3))
    reply.tap()
    let cancel = app.buttons["Cancel reply"]
    XCTAssertTrue(cancel.waitForExistence(timeout: 3))
    let field = app.composer
    field.tap()
    field.typeText("Go @wri")
    let writer = app.buttons["@Writer"]
    XCTAssertTrue(writer.waitForExistence(timeout: 3))
    let banner = cancel.frame
    shot("Mentions")
    XCTAssertTrue(writer.isHittable)
    XCTAssertLessThanOrEqual(writer.frame.maxY, banner.minY)
    writer.tap()
    XCTAssertTrue(writer.waitForNonExistence(timeout: 3))
    XCTAssertEqual(field.value as? String, "Go @Writer ")
    XCTAssertEqual(cancel.frame, banner, "The list covers the page and moves nothing")
    XCTAssertTrue(app.keyboards.firstMatch.exists)
    // The server refuses the name without its bot.
    app.buttons["Send"].tap()
    XCTAssertTrue(text("You, The venue is booked., Go @Writer").waitForExistence(timeout: 5))
    XCTAssertFalse(cancel.exists)
    XCTAssertTrue(text("2 agents working").waitForExistence(timeout: 5))
    XCTAssertTrue(header(title + ", Working").exists)
    XCTAssertTrue(text("Writer, draft1 draft2").waitForExistence(timeout: 8))
    XCTAssertTrue(text("Researcher for product launches and interviews, launch1").exists)
    shot("Two bots")
    // The shorter reply ends first, and its bot leaves the line.
    XCTAssertTrue(
      text("Researcher for product launches and interviews, Working").waitForExistence(timeout: 8))
    XCTAssertTrue(text("2 agents working").waitForNonExistence(timeout: 8))
    XCTAssertTrue(header(title).waitForExistence(timeout: 8))

    field.typeText("Goodbye")
    app.buttons["Send"].tap()
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 12), "Back to the list")
    XCTAssertFalse(row.exists)
    app.buttons["Settings"].tap()
    signOut(app)
  }
}
