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

  func testRestoreRefreshesHome() async throws {
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var restored = false
    let session = Session(
      store: store,
      transport: { request in
        switch request.url?.path {
        case "/rpc/bots/restore":
          restored = true
          return Data(#"{"json":{"ok":true}}"#.utf8)
        case "/rpc/me": return Data(#"{"json":{"spaceId":"home"}}"#.utf8)
        case "/rpc/spaces/list" where restored:
          return Data(
            #"{"json":{"current":{"id":"home","bots":[{"id":"b","name":"Writer","preview":"","avatarCharacter":"ivy"}]},"spaces":[{"id":"home","botSections":[]}]}}"#
              .utf8)
        default: throw Failure.server
        }
      })
    let settings = SettingsModel(session)
    let bot = Archived(id: "b", name: "Writer", canManage: nil)
    settings.bots = [bot]
    await settings.change(bot)
    XCTAssertTrue(settings.bots.isEmpty)
    XCTAssertEqual(session.sections?.first?.rows.first?.name, "Writer")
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
}
