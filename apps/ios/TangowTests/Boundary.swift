import XCTest

@testable import Tangow

final class Boundary: XCTestCase {
  func testInbox() async throws {
    let engine = Engine()
    let sections = try await engine.inbox(
      #"{"json":{"spaces":[{"isDefault":false},{"id":"space","botSections":[{"id":"s","name":"Work"}],"bots":[{"id":"primary"},{"id":"a","name":"Draft","sectionId":"s","unread":true,"notifyOnFinish":false,"preview":"one   two"},{"id":"b","name":"Notes","preview":"","title":"Ideas"}]}]}}"#,
      me: #"{"json":{"spaceId":"space","primaryBotId":"primary"}}"#)
    XCTAssertEqual(sections.map(\.title), ["Work", "Direct messages"])
    let rows = sections.flatMap(\.rows)
    XCTAssertEqual(rows.map(\.preview), ["one two", "Ideas"])
    XCTAssertTrue(rows[0].muted && rows[0].unread)
    do {
      _ = try await engine.inbox(#"{"meta":[1],"json":{}}"#, me: "{}")
      XCTFail("Unexpected metadata accepted")
    } catch {}
  }
}
