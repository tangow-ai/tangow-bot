import XCTest

@testable import Tangow

final class Boundary: XCTestCase {
  @MainActor func testInbox() async throws {
    let engine = Engine()
    let sections = try await engine.inbox(
      #"{"json":{"current":{"id":"space","bots":[{"id":"primary"},{"id":"a","name":"Draft","sectionId":"s","unread":true,"isOwner":true,"notifyOnFinish":false,"preview":"one   two","updatedAt":"2025-01-03T11:00:00.123Z"},{"id":"b","name":"Notes","preview":"","title":"Ideas"}]},"spaces":[{"isDefault":false},{"id":"space","botSections":[{"id":"s","name":"Work"}],"bots":[{"id":"primary"},{"id":"a","name":"Draft","sectionId":"s","unread":true,"notifyOnFinish":false,"preview":"one   two","updatedAt":"2025-01-03T11:00:00.123Z"},{"id":"b","name":"Notes","preview":"","title":"Ideas"}]}]}}"#,
      me: #"{"json":{"spaceId":"space","primaryBotId":"primary"}}"#)
    XCTAssertEqual(sections.map(\.title), ["Work", "Direct messages"])
    let rows = sections.flatMap(\.rows)
    XCTAssertEqual(rows.map(\.preview), ["one two", "Ideas"])
    let first = try XCTUnwrap(rows.first)
    XCTAssertTrue(first.muted && first.unread)
    XCTAssertNotNil(ChatRow(chat: first).time)
    do {
      _ = try await engine.inbox(
        #"{"meta":[1],"json":{"current":{"id":"s","bots":[]},"spaces":[{"id":"s","bots":[],"botSections":[]}]}}"#,
        me: #"{"json":{"spaceId":"s"}}"#)
      XCTFail("Unexpected metadata accepted")
    } catch {}
  }
}
