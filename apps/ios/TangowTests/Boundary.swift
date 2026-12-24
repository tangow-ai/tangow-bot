import XCTest

@testable import Tangow

final class Boundary: XCTestCase {
  @MainActor func testInbox() async throws {
    let engine = Engine()
    let inbox = try await engine.inbox(
      #"""
      {"json":{
        "current":{"id":"space","groups":[{"id":"channel"}],"bots":[
          {"id":"primary","name":"Main","preview":""},
          {"id":"a","name":"Draft","sectionId":"s","unread":true,"isOwner":true,
           "notifyOnFinish":false,"preview":"one   two","updatedAt":"2025-01-03T11:00:00.123Z"},
          {"id":"b","name":"Notes","preview":"","title":"Ideas"}
        ]},
        "spaces":[{"id":"elsewhere"},{"id":"space","name":"Personal","botSections":[{"id":"s","name":"Work"}]}]
      }}
      """#,
      me: #"{"json":{"name":"Sam Lee","spaceId":"space","primaryBotId":"primary"}}"#)
    let sections = inbox.sections
    XCTAssertEqual(sections.map(\.title), ["Work", "Direct messages"])
    let rows = sections.flatMap(\.rows)
    XCTAssertEqual(rows.map(\.preview), ["one two", "Ideas"])
    let first = try XCTUnwrap(rows.first)
    XCTAssertTrue(first.muted && first.unread)
    XCTAssertNotNil(ChatRow(chat: first, today: .now).time)
    do {
      _ = try await engine.inbox(
        #"{"meta":[1],"json":{"current":{"id":"s","bots":[]},"spaces":[{"id":"s","name":"Personal","bots":[],"botSections":[]}]}}"#,
        me: #"{"json":{"name":"Sam Lee","spaceId":"s"}}"#)
      XCTFail("Unexpected metadata accepted")
    } catch {}
  }
}
