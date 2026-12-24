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
    _ seq: Int, _ type: String, _ payload: [String: Any], run: String? = nil, minute: Double? = nil,
    from bot: String = "b"
  ) -> [String: Any] {
    var entry: [String: Any] = [
      "id": "e\(seq)", "sessionId": "s", "seq": seq, "parentId": seq == 1 ? NSNull() : "e\(seq - 1)",
      "ts": at(minute ?? Double(seq)), "type": type, "payload": payload,
    ]
    if let run {
      entry["runId"] = run
      entry["botId"] = bot
    }
    return entry
  }
  static func image(_ id: String, _ name: String = "photo.png") -> [String: Any] {
    ["kind": "image", "artifactId": id, "mimeType": "image/png", "name": name]
  }
  static func file(_ id: String, _ name: String, _ type: String = "application/pdf", size: Int = 2048)
    -> [String: Any]
  { ["kind": "file", "artifactId": id, "mimeType": type, "name": name, "size": size] }
  static func link(_ url: String, _ format: String, _ more: [String: Any] = ["title": "The plan"])
    -> [String: Any]
  { ["kind": "link_preview", "url": url, "format": format].merging(more) { $1 } }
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
  static func bot(
    _ seq: Int, _ words: String, run: String? = nil, minute: Double? = nil, from bot: String = "b"
  ) -> [String: Any] {
    entry(
      seq, "assistant.text", ["blocks": [text(words)]], run: run ?? "r\(seq)", minute: minute,
      from: bot)
  }
  static func snapshot(
    _ entries: [[String: Any]], cursor: Int = 100, run: [String: Any]? = nil,
    progress: [[String: Any]] = [], group: [String: Any] = [:]
  ) -> String {
    json([
      "json": [
        "threadId": "t", "cursor": cursor, "entries": entries, "olderCursor": NSNull(),
        "progress": progress, "run": run as Any? ?? NSNull(), "activeRuns": run.map { [$0] } ?? [],
      ].merging(group) { $1 }
    ])
  }
  static func run(
    _ status: String, id: String = "r", error: String? = nil, from bot: String = "b",
    for person: String? = nil
  ) -> [String: Any] {
    var run = ["id": id, "botId": bot, "status": status, "error": error as Any? ?? NSNull()]
    run["userId"] = person
    return run
  }
  static func event(
    _ seq: Int, _ type: String, _ payload: [String: Any] = [:], run: String? = "r",
    from bot: String = "b"
  ) -> [String: Any] {
    var event: [String: Any] = [
      "id": "v\(seq)", "spaceId": "s", "threadId": "t", "botId": bot, "seq": seq, "type": type,
      "createdAt": at(30), "payload": payload,
    ]
    event["runId"] = run
    return event
  }
  static func frame(_ event: [String: Any]) -> String { json(["json": event]) }
  static func delta(_ seq: Int, _ text: String, run: String = "r", from bot: String = "b") -> String
  {
    frame(event(seq, "thread.progress", ["delta": text], run: run, from: bot))
  }
  static func appended(_ seq: Int, _ entries: [[String: Any]], run: String? = "r") -> String {
    frame(event(seq, "session.entry.appended", ["entries": entries], run: run))
  }

  // A group "g" of two bots and two people: "me", who is signed in, and "you", who made it.
  static let me = json(["json": ["name": "Sam Lee", "spaceId": "s", "userId": "me"]])
  static func member(_ id: String, _ name: String, _ avatar: String) -> [String: Any] {
    ["botId": id, "name": name, "avatarCharacter": avatar]
  }
  static let members = [member("b", "Atlas", "atlas"), member("c", "Ivy", "ivy")]
  static let people = [["userId": "me", "name": "Sam Lee"], ["userId": "you", "name": "Noor Haddad"]]
  static func group(_ changes: [String: Any] = [:]) -> [String: Any] {
    [
      "id": "g", "name": "Launch", "preview": "", "unread": false, "muted": false, "pinned": false,
      "sectionId": NSNull(), "members": members, "people": people, "creatorId": "you",
      "leadBotId": NSNull(), "updatedAt": at(0),
    ].merging(changes) { $1 }
  }
  static func list(groups: [[String: Any]], sections: [[String: Any]] = []) -> String {
    let bots = [
      ["id": "b", "name": "Atlas", "preview": "", "avatarCharacter": "atlas"],
      ["id": "p", "name": "Main", "preview": "", "avatarCharacter": "punk"],
    ]
    return json([
      "json": [
        "current": ["id": "s", "bots": bots, "groups": groups],
        "spaces": [["id": "s", "name": "Studio", "botSections": sections]],
      ]
    ])
  }
  /// The group's page.
  static func page(
    _ entries: [[String: Any]], cursor: Int = 100, runs: [[String: Any]] = [],
    progress: [[String: Any]] = [], extra: [String: Any] = [:]
  ) -> String {
    let group: [String: Any] = [
      "groupId": "g", "groupName": "Launch", "members": members, "people": people,
      "activeRuns": runs,
    ]
    return snapshot(
      entries, cursor: cursor, run: runs.first, progress: progress, group: group.merging(extra) { $1 })
  }
}
