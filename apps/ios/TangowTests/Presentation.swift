import XCTest

@testable import Tangow

@MainActor final class Presentation: XCTestCase {
  func testDays() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: 7200))
    let now = try Date("2026-03-08T22:01:00Z", strategy: .iso8601)
    func label(_ raw: String) -> String? {
      threadTime(raw, now: now, calendar: calendar)
    }
    XCTAssertEqual(label("2026-03-08T21:59:00.000Z"), "Yesterday")
    XCTAssertEqual(label("2026-03-08T22:00:00.000Z"), "12:00\u{202F}AM")
    XCTAssertEqual(label("2026-03-02T21:59:00.000Z"), "Mar 2")
    XCTAssertEqual(label("2026-03-02T22:00:00.000Z"), "Tue")
    XCTAssertEqual(label("2025-03-08T22:00:00.000Z"), "Mar 9")
    XCTAssertEqual(label("2025-03-08T21:59:00.000Z"), "Mar 8, 2025")
    XCTAssertNil(label("invalid"))
    let language = Language.shared
    let previous = language.code
    defer { language.activate(previous) }
    language.activate("fr")
    XCTAssertEqual(label("2026-03-08T21:59:00.000Z"), "Hier")
    XCTAssertEqual(label("2026-03-08T22:00:00.000Z"), "00:00")
    XCTAssertEqual(label("2026-03-02T21:59:00.000Z"), "2 mars")
    XCTAssertEqual(label("2026-03-02T22:00:00.000Z"), "Mar.")
  }
  func testQuiet() throws {
    let chat = try JSONDecoder().decode(
      Chat.self,
      from: Data(
        #"{"id":"a","avatar":"atlas","name":"A","preview":"News","unread":true,"muted":true,"status":"","working":false}"#.utf8)
    )
    XCTAssertFalse(chat.fresh)
    XCTAssertTrue(chat.unread)
  }
  func testSpoken() {
    func chat(unread: Bool, muted: Bool, working: Bool) -> Chat {
      Chat(
        id: "a", name: "Ivy", preview: "News", unread: unread, muted: muted, avatar: "scout",
        updatedAt: nil, status: "", working: working)
    }
    XCTAssertEqual(
      chat(unread: true, muted: true, working: true).spoken(at: "9:05"),
      "Ivy, Working, notifications silenced, unread, 9:05, News")
    XCTAssertEqual(chat(unread: false, muted: false, working: false).spoken(at: nil), "Ivy, News")
  }
  func testPoll() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    defer { try? store.clear() }
    var requests = 0
    let model = Session(
      store: store,
      transport: { _ in
        requests += 1
        throw URLError(.timedOut)
      })
    for active in [false, true] {
      await model.poll(active: active) { delay in
        XCTAssertEqual(delay, .seconds(5))
        XCTAssertEqual(requests, 1)
        throw CancellationError()
      }
      XCTAssertEqual(requests, active ? 1 : 0)
    }
  }
}
