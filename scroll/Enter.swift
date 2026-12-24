import XCTest

/// Signs the Expo app in to `server.mjs`, once per installation.
final class Enter: XCTestCase {
  @MainActor func testEnter() throws {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: ProcessInfo.processInfo.environment["BENCH_APP"]!)
    app.launch()
    let find = { (label: String) in
      app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR placeholderValue == %@", label, label)).firstMatch
    }
    XCTAssertTrue(find("Sign in").waitForExistence(timeout: 15))
    find("Sign in").tap()
    sleep(2)
    find("Server").tap()
    let field = app.textFields["Server URL"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    let old = (field.value as? String ?? "").count + 4
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old) + "http://127.0.0.1:3990")
    find("Save").tap()
    sleep(3)
    find("Email").tap()
    find("Email").typeText("sam@example.invalid")
    find("Password").tap()
    find("Password").typeText("made-up-word\n")
    sleep(3)
    if find("Sign in").exists { find("Sign in").tap() }
    sleep(8)
    let no = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Don’t Allow"]
    if no.waitForExistence(timeout: 5) { no.tap() }
  }
}
