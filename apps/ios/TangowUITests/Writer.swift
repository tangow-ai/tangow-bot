import XCTest

@MainActor final class Writer: XCTestCase {
  let app = XCUIApplication()
  func shot(_ name: String) {
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }

  func testBotPage() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let writer = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Writer'")).firstMatch
    XCTAssertTrue(writer.waitForExistence(timeout: 15))
    writer.tap()
    let title = app.navigationBars.buttons.matching(
      NSPredicate(format: "label BEGINSWITH 'Writer'")
    ).firstMatch
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    title.tap()
    let digest = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Weekly digest'"))
      .firstMatch
    XCTAssertTrue(digest.waitForExistence(timeout: 6))
    shot("Activity")
    digest.tap()
    XCTAssertTrue(app.buttons["Close"].waitForExistence(timeout: 3))
    shot("Report")
    app.buttons["Close"].tap()
    app.buttons["Knowledge"].tap()
    let memory = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Writing style'"))
      .firstMatch
    XCTAssertTrue(memory.waitForExistence(timeout: 5))
    XCTAssertTrue(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Team notes'")).firstMatch
        .waitForExistence(timeout: 4))
    shot("Knowledge")
    memory.tap()
    XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 3))
    XCTAssertEqual(
      app.textViews.firstMatch.value as? String, "Use short sentences and concrete examples.")
    shot("Memory")
    let editor = app.textViews.firstMatch
    editor.tap()
    editor.typeText("draft")
    for _ in 0..<2 {
      app.buttons["Save"].tap()
      XCTAssertTrue(
        app.staticTexts["Memory changed elsewhere. Your edits weren’t saved."].waitForExistence(
          timeout: 4))
      XCTAssertTrue((editor.value as? String)?.contains("draft") == true)
      editor.typeText("more")
    }
    app.buttons["Cancel"].tap()
    app.buttons["Discard"].tap()
    memory.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 4))
    XCTAssertEqual(editor.value as? String, "New note")
    editor.tap()
    editor.typeText("added")
    app.buttons["Save"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 4))
    memory.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 4))
    XCTAssertTrue((editor.value as? String)?.contains("added") == true)
    app.buttons["Cancel"].tap()
    app.buttons["Drafts/"].tap()
    let file = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Notes.txt'")).firstMatch
    XCTAssertTrue(file.waitForExistence(timeout: 3))
    shot("Folder")
    file.tap()
    XCTAssertTrue(
      app.textViews.matching(NSPredicate(format: "value CONTAINS 'interview outline'")).firstMatch
        .waitForExistence(timeout: 3))
    shot("File")
    for _ in 0..<2 { app.navigationBars.buttons.firstMatch.tap() }
    app.buttons["Settings"].firstMatch.tap()
    shot("Settings")
    app.buttons.matching(NSPredicate(format: "label CONTAINS 'Prepares weekly'")).firstMatch.tap()
    XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 3))
    shot("Description")
    app.buttons["Cancel"].tap()
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(title.waitForExistence(timeout: 4))
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
  }
}
