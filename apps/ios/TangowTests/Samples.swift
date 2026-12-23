import Foundation

@testable import Tangow

/// Builds the server's answers for one synthetic conversation.
struct Sample {
  static let start = Date(timeIntervalSince1970: 1_780_300_000)
  static func at(_ minutes: Double) -> String {
    start.addingTimeInterval(minutes * 60).formatted(
      Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  }
  @MainActor static func chat(_ id: String, _ name: String, status: String = "") -> Chat {
    Chat(
      id: id, name: name, preview: "", unread: false, muted: false, avatar: "scout",
      updatedAt: nil, status: status, working: false)
  }
  static func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value), as: UTF8.self)
  }
  static func entry(
    _ seq: Int, _ type: String, _ payload: [String: Any], run: String? = nil, minute: Double? = nil
  ) -> [String: Any] {
    var entry: [String: Any] = [
      "id": "e\(seq)", "sessionId": "s", "seq": seq, "parentId": seq == 1 ? NSNull() : "e\(seq - 1)",
      "ts": at(minute ?? Double(seq)), "type": type, "payload": payload,
    ]
    if let run {
      entry["runId"] = run
      entry["botId"] = "b"
    }
    return entry
  }
  static func text(_ text: String) -> [String: Any] { ["kind": "text", "text": text] }
  static func user(_ seq: Int, _ words: String, minute: Double? = nil, extra: [String: Any] = [:])
    -> [String: Any]
  {
    entry(
      seq, "user.message", ["blocks": [text(words)], "source": "app"].merging(extra) { $1 },
      minute: minute)
  }
  static func bot(_ seq: Int, _ blocks: [[String: Any]], run: String? = nil, minute: Double? = nil)
    -> [String: Any]
  {
    entry(seq, "assistant.text", ["blocks": blocks], run: run ?? "r\(seq)", minute: minute)
  }
  static func bot(_ seq: Int, _ words: String, run: String? = nil, minute: Double? = nil)
    -> [String: Any]
  {
    bot(seq, [text(words)], run: run, minute: minute)
  }
  static func snapshot(
    _ entries: [[String: Any]], cursor: Int = 100, run: [String: Any]? = nil,
    progress: [[String: Any]] = []
  ) -> String {
    json([
      "json": [
        "threadId": "t", "cursor": cursor, "entries": entries, "olderCursor": NSNull(),
        "progress": progress, "run": run as Any? ?? NSNull(), "activeRuns": run.map { [$0] } ?? [],
      ]
    ])
  }
  static func run(_ status: String, id: String = "r", error: String? = nil) -> [String: Any] {
    ["id": id, "botId": "b", "status": status, "error": error as Any? ?? NSNull()]
  }
  static func event(
    _ seq: Int, _ type: String, _ payload: [String: Any] = [:], run: String? = "r"
  ) -> [String: Any] {
    var event: [String: Any] = [
      "id": "v\(seq)", "spaceId": "s", "threadId": "t", "botId": "b", "seq": seq, "type": type,
      "createdAt": at(30), "payload": payload,
    ]
    event["runId"] = run
    return event
  }
  static func frame(_ event: [String: Any]) -> String { json(["json": event]) }
  static func delta(_ seq: Int, _ text: String) -> String {
    frame(event(seq, "thread.progress", ["delta": text]))
  }
  static func appended(_ seq: Int, _ entries: [[String: Any]], run: String? = "r") -> String {
    frame(event(seq, "session.entry.appended", ["entries": entries], run: run))
  }
}
