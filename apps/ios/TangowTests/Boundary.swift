import XCTest

@testable import Tangow

final class Boundary: XCTestCase {
  @MainActor func testLanguage() async throws {
    XCTAssertEqual(Language.normalized("zh-Hans-SG"), "zh-CN")
    XCTAssertEqual(Language.normalized("zh-TW"), "en")
    XCTAssertEqual(Language.normalized("ru_RU"), "ru")
    let language = Language.shared
    let previous = language.code
    defer { language.activate(previous) }
    let engine = Engine()
    let list =
      #"{"json":{"current":{"id":"a","groups":[],"bots":[{"id":"b","name":"News","preview":""}]},"spaces":[{"id":"a","name":"Work","botSections":[]}]}}"#
    let me = #"{"json":{"spaceId":"a","name":"Sam","locale":"fr","timezone":"Europe/Paris"}}"#
    for (code, expected) in [("en", "No messages yet"), ("fr", "Aucun message pour l'instant")] {
      language.activate(code)
      let inbox = try await engine.inbox(list, me: me)
      XCTAssertEqual(inbox.roster.first?.preview, expected)
    }
    XCTAssertEqual(
      t("Open the conversation with {name}", ["name": "{name}"]),
      "Ouvrir la conversation avec {name}")
    XCTAssertEqual(t("Unknown {value}"), "Unknown {value}")
    let unchanged = try await engine.preference("fr", me: me, zone: "Europe/Paris")
    XCTAssertNil(unchanged)
    let request = try await engine.preference("fr", me: me, zone: "Asia/Tokyo")
    XCTAssertEqual(request?.path, "rpc/preferences/update")
    let body = try JSONDecoder().decode(
      [String: [String: String]].self, from: Data(XCTUnwrap(request).body.utf8))
    XCTAssertEqual(body["json"], ["locale": "fr", "timezone": "Asia/Tokyo"])
  }

  @MainActor func testInbox() async throws {
    let engine = Engine()
    let inbox = try await engine.inbox(
      #"""
      {"json":{
        "current":{"id":"space","groups":[],"bots":[
          {"id":"primary","name":"Main","preview":""},
          {"id":"a","name":"Draft","sectionId":"s","unread":true,"isOwner":true,
           "notifyOnFinish":false,"preview":"one   two","updatedAt":"2025-01-03T11:00:00.123Z"},
          {"id":"b","name":"Notes","preview":"","title":"Ideas"}
        ]},
        "spaces":[{"id":"elsewhere","name":"Other","bots":[],"groups":[],"botSections":[]},{"id":"space","name":"Personal","botSections":[{"id":"s","name":"Work"}]}]
      }}
      """#,
      me: #"{"json":{"name":"Sam Lee","spaceId":"space","primaryBotId":"primary"}}"#)
    let sections = try XCTUnwrap(inbox.pages.first { $0.id == "space" }).sections
    XCTAssertEqual(sections.map(\.title), ["Work", "Direct messages"])
    let rows = sections.flatMap(\.rows)
    XCTAssertEqual(rows.map(\.preview), ["one two", "Ideas"])
    let first = try XCTUnwrap(rows.first)
    XCTAssertTrue(first.muted && first.unread)
    XCTAssertNotNil(ChatRow(chat: first, today: .now).time)
    do {
      _ = try await engine.inbox(
        #"{"meta":[1],"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"Personal","bots":[],"botSections":[]}]}}"#,
        me: #"{"json":{"name":"Sam Lee","spaceId":"s"}}"#)
      XCTFail("Unexpected metadata accepted")
    } catch {}
  }
}
