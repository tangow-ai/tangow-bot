import XCTest

@testable import Tangow

@MainActor final class SettingsTests: XCTestCase {
  let store = Vault(service: UUID().uuidString)

  func testArchiveConfirmation() async throws {
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var deletes = 0
    let session = Session(
      store: store,
      transport: { request in
        XCTAssertEqual(request.url?.path, "/rpc/bots/remove")
        let body =
          try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
        XCTAssertEqual(body?["json"]?["deleteMemories"] as? Bool, false)
        XCTAssertEqual(body?["json"]?["botId"] as? String, "b")
        deletes += 1
        return Data(#"{"json":{"ok":true}}"#.utf8)
      })
    let settings = SettingsModel(session)
    let bot = Archived(id: "b", name: "Writer", canManage: nil)
    settings.confirmation = bot
    settings.confirmation = nil
    await settings.submit(false)?.value
    XCTAssertEqual(deletes, 0)
    settings.confirmation = bot
    let first = settings.submit(false)
    let second = settings.submit(false)
    await first?.value
    await second?.value
    XCTAssertEqual(deletes, 1)
  }

  func testSettingsRecovery() async throws {
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var offline = true
    var expired = false
    let session = Session(
      store: store,
      transport: { request in
        if expired { throw Failure.unauthorized }
        if offline { throw Failure.server }
        switch request.url?.path {
        case "/rpc/me":
          return Data(#"{"json":{"name":"Test","email":"test@example.invalid"}}"#.utf8)
        case "/rpc/autoReview/get":
          return Data(#"{"json":{"enabled":false,"checkerAvailable":true}}"#.utf8)
        case "/rpc/autoReview/set": throw Failure.rejected("Unavailable")
        default: return Data(#"{"json":[]}"#.utf8)
        }
      })
    let settings = SettingsModel(session)
    await settings.load()
    XCTAssertTrue(settings.failed)
    offline = false
    await settings.load()
    XCTAssertFalse(settings.failed)
    await settings.save(true)
    XCTAssertEqual(settings.review?.enabled, false)
    XCTAssertEqual(settings.issue?.message, "Unavailable")
    expired = true
    await settings.save(true)
    XCTAssertFalse(session.signedIn)
  }

  func testGroupExit() async throws {
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var calls: [String] = []
    let session = Session(
      store: store,
      transport: { request in
        let body =
          try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: String]]
        calls.append(request.url!.path + "/" + (body?["json"]?["groupId"] ?? ""))
        if calls.count == 1 { throw Failure.rejected("Still active") }
        return Data(#"{"json":{"ok":true}}"#.utf8)
      })
    let settings = SettingsModel(session)
    let member = Archived(id: "a", name: "Notes", canManage: false)
    let manager = Archived(id: "b", name: "Planning", canManage: true)
    settings.groups = [member, manager]
    settings.confirmation = member
    await settings.submit(false)?.value
    XCTAssertEqual(settings.issue?.message, "Still active")
    XCTAssertEqual(settings.groups.count, 2)
    for group in [member, manager] {
      settings.confirmation = group
      await settings.submit(false)?.value
    }
    XCTAssertTrue(settings.groups.isEmpty)
    XCTAssertEqual(calls, ["/rpc/groups/leave/a", "/rpc/groups/leave/a", "/rpc/groups/remove/b"])
  }
  private func waitUntil(_ ready: () -> Bool, line: UInt = #line) async {
    let deadline = ContinuousClock.now + .seconds(3)
    while !ready() && ContinuousClock.now < deadline { await Task.yield() }
    XCTAssertTrue(ready(), line: line)
  }

  private func make(_ t: @escaping (String, String) async throws -> String) throws -> Session {
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    return Session(
      store: store,
      transport: { r in
        Data(
          try await t(
            r.url!.path.replacingOccurrences(of: "/rpc/", with: ""),
            String(decoding: r.httpBody!, as: UTF8.self)
          ).utf8)
      })
  }

  func testHint() async throws {
    defer { try? store.clear() }
    for (rename, decision, expected) in [
      (true, "null", true), (false, "null", false), (true, "{}", false),
    ] {
      let s = SettingsModel(
        try make { p, _ in
          switch p {
          case "autoReview/get": return #"{"json":{"enabled":true,"checkerAvailable":true}}"#
          case "spaces/list":
            return #"{"json":{"current":{"id":"h"},"spaces":[{"id":"h","canRename":\#(rename)}]}}"#
          case "decision/providerConfig": return #"{"json":\#(decision)}"#
          case "me": return #"{"json":{}}"#
          default: return #"{"json":[]}"#
          }
        })
      await s.load()
      XCTAssertEqual(s.hint, expected)
      try store.clear()
    }
  }

  func testMemoriesTrue() async throws {
    defer { try? store.clear() }
    var sent = ""
    let s = SettingsModel(
      try make { _, b in
        sent = b
        return #"{"json":{"ok":false}}"#
      })
    s.confirmation = Archived(id: "b", name: "W", canManage: nil)
    s.bots = [s.confirmation!]
    await s.submit(true)?.value
    let body = try JSONSerialization.jsonObject(with: Data(sent.utf8)) as? [String: [String: Any]]
    XCTAssertEqual(body?["json"]?["deleteMemories"] as? Bool, true)
    XCTAssertEqual(s.bots.count, 1)
    XCTAssertNotNil(s.issue)
  }

  func testPartial() async throws {
    defer { try? store.clear() }
    var down = ""
    let make = {
      SettingsModel(
        try self.make { p, _ in
          if p == down { throw Failure.server }
          switch p {
          case "me": return #"{"json":{"name":"One Two Three"}}"#
          case "autoReview/get": return #"{"json":{"enabled":false,"checkerAvailable":true}}"#
          case "bots/remove", "groups/remove": return #"{"json":{"ok":true}}"#
          case "groups/listArchived":
            return #"{"json":[{"id":"g","name":"G","canManage":true}]}"#
          default: return #"{"json":[{"id":"b","name":"W"}]}"#
          }
        })
    }
    for read in ["me", "autoReview/get", "bots/listArchived", "groups/listArchived"] {
      down = read
      let s = try make()
      await s.load()
      XCTAssertTrue(s.failed, read)
      XCTAssertEqual(s.profile?.initials, read == "me" ? nil : "OT")
      XCTAssertEqual(s.review == nil, read == "autoReview/get")
      XCTAssertEqual(s.bots.isEmpty, read == "bots/listArchived")
      XCTAssertEqual(s.groups.isEmpty, read == "groups/listArchived")
      // Trying again reads only what is missing: what was deleted meanwhile stays gone.
      for item in s.bots + s.groups {
        s.confirmation = item
        await s.submit(false)?.value
      }
      down = ""
      await s.load()
      XCTAssertFalse(s.failed, read)
      XCTAssertEqual(s.bots.isEmpty, read != "bots/listArchived")
      XCTAssertEqual(s.groups.isEmpty, read != "groups/listArchived")
      try store.clear()
    }
  }

  func testLate() async throws {
    defer { try? store.clear() }
    var go: CheckedContinuation<Void, Never>?
    var sent: [String] = []
    let session = try make { p, _ in
      sent.append(p)
      if sent.count == 1 { await withCheckedContinuation { go = $0 } }
      return #"{"json":{"enabled":true,"checkerAvailable":true}}"#
    }
    let s = SettingsModel(session)
    let t = Task { await s.save(true) }
    await waitUntil { go != nil }
    // One action at a time: a refusal then never lands behind another alert.
    XCTAssertTrue(s.busy)
    await s.save(false)
    await s.change(Archived(id: "b", name: "Writer", canManage: nil))
    XCTAssertEqual(sent, ["autoReview/set"])
    await session.logout(revoke: false)
    go?.resume()
    await t.value
    XCTAssertNil(s.review)
    XCTAssertNil(s.issue)
  }

  func testRestoreDuringPoll() async throws {
    defer { try? store.clear() }
    var go: CheckedContinuation<Void, Never>?
    var restored = false
    var lists = 0
    let session = try make { p, _ in
      switch p {
      case "me": return #"{"json":{"spaceId":"home"}}"#
      case "bots/restore":
        restored = true
        return #"{"json":{"ok":true}}"#
      default:
        lists += 1
        let bot =
          restored ? #"{"id":"b","name":"Writer","preview":"","avatarCharacter":"ivy"}"# : ""
        if lists == 1 { await withCheckedContinuation { go = $0 } }
        return
          #"{"json":{"current":{"id":"home","groups":[],"bots":[\#(bot)]},"spaces":[{"id":"home","name":"Personal","botSections":[]}]}}"#
      }
    }
    let poll = Task { await session.refresh() }
    await waitUntil { go != nil }
    let s = SettingsModel(session)
    let bot = Archived(id: "b", name: "Writer", canManage: nil)
    s.bots = [bot]
    let c = Task { await s.change(bot) }
    await waitUntil { s.bots.isEmpty }
    XCTAssertFalse(s.busy)
    go?.resume()
    await poll.value
    await c.value
    XCTAssertEqual(session.sections?.first?.rows.first?.name, "Writer")
  }

  func testGroupRestored() async throws {
    defer { try? store.clear() }
    var restored = false
    let session = try make { path, _ in
      switch path {
      case "me": return Sample.me
      case "groups/restore":
        restored = true
        return #"{"json":{"ok":true}}"#
      default: return Sample.list(groups: restored ? [Sample.group()] : [])
      }
    }
    await session.refresh()
    XCTAssertEqual(session.sections?.flatMap(\.rows).map(\.id), ["b", "p"])
    let settings = SettingsModel(session)
    let group = Archived(id: "g", name: "Launch", canManage: true)
    settings.groups = [group]
    await settings.change(group, restore: true)
    XCTAssertEqual(session.sections?.flatMap(\.rows).map(\.id), ["g", "b", "p"])
  }

  func testSlowHint() async throws {
    defer { try? store.clear() }
    var resume: CheckedContinuation<Void, Never>?
    let s = SettingsModel(
      try make { path, _ in
        switch path {
        case "autoReview/get": return #"{"json":{"enabled":true,"checkerAvailable":true}}"#
        case "autoReview/set": return #"{"json":{"enabled":false,"checkerAvailable":true}}"#
        case "spaces/list":
          return #"{"json":{"current":{"id":"h"},"spaces":[{"id":"h","canRename":true}]}}"#
        case "decision/providerConfig":
          await withCheckedContinuation { resume = $0 }
          return #"{"json":null}"#
        case "me": return #"{"json":{}}"#
        default: return #"{"json":[]}"#
        }
      })
    let load = Task { await s.load() }
    await waitUntil { resume != nil }
    XCTAssertFalse(s.loading)
    await s.save(false)
    resume?.resume()
    await load.value
    XCTAssertEqual(s.review?.enabled, false)
    XCTAssertFalse(s.hint)
  }

  func testParallelReads() async throws {
    defer { try? store.clear() }
    let started = expectation(description: "Both archives requested before profile returns")
    started.expectedFulfillmentCount = 2
    var resume: CheckedContinuation<Void, Never>?
    let settings = SettingsModel(
      try make { path, _ in
        switch path {
        case "me":
          await withCheckedContinuation { resume = $0 }
          return #"{"json":{}}"#
        case "autoReview/get": return #"{"json":{"enabled":false,"checkerAvailable":true}}"#
        default:
          started.fulfill()
          return #"{"json":[]}"#
        }
      })
    let task = Task { await settings.load() }
    await fulfillment(of: [started], timeout: 3)
    await waitUntil { resume != nil }
    resume?.resume()
    await task.value
  }
}
