import XCTest

/// Scrolls the conversation of `server.mjs` in whichever app BENCH_APP names, 12 swipes to older
/// messages and 12 back. `hitch.m`, loaded into the app, writes the figures to BENCH_OUT.
final class Bench: XCTestCase {
  @MainActor func testScroll() throws {
    continueAfterFailure = false
    let env = ProcessInfo.processInfo.environment
    let app = XCUIApplication(bundleIdentifier: env["BENCH_APP"]!)
    app.launchEnvironment = [
      "DYLD_INSERT_LIBRARIES": env["BENCH_LIB"]!, "BENCH_OUT": env["BENCH_OUT"]!,
    ]
    app.launch()
    let server = app.textFields["Server"]
    if server.waitForExistence(timeout: 4) {
      server.tap()
      server.typeText("http://127.0.0.1:3990")
      app.textFields["Email"].tap()
      app.textFields["Email"].typeText("sam@example.invalid")
      app.secureTextFields["Password"].tap()
      app.secureTextFields["Password"].typeText("made-up-word\n")
    }
    let chat = app.descendants(matching: .any).matching(
      NSPredicate(format: "label BEGINSWITH 'Scroller'")).firstMatch
    XCTAssertTrue(chat.waitForExistence(timeout: 15))
    chat.tap()
    Thread.sleep(forTimeInterval: 4)
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
    let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75))
    let swipes = Int(env["BENCH_SWIPES"] ?? "12")!
    for (a, b) in [(from, to), (to, from)] {
      for _ in 0..<swipes {
        a.press(forDuration: 0.01, thenDragTo: b, withVelocity: 4000, thenHoldForDuration: 0)
      }
      Thread.sleep(forTimeInterval: 1.5)
      let shot = XCTAttachment(screenshot: app.screenshot())
      shot.lifetime = .keepAlways
      add(shot)
    }
  }
}
