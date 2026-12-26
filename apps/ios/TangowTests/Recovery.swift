import XCTest

@testable import Tangow

private let me = #"{"json":{"name":"Sam Lee","spaceId":"s","primaryBotId":"p"}}"#
private let list =
  #"{"json":{"current":{"id":"s","groups":[],"bots":[{"id":"a","name":"Shared","avatarCharacter":"atlas","preview":"News","notifyOnFinish":false,"isOwner":false},{"id":"p","name":"Main","preview":""}]},"spaces":[{"id":"s","name":"Personal","bots":[{"id":"a","name":"Shared","preview":"News","notifyOnFinish":false}],"botSections":[{"id":"empty","name":"Empty"}],"directMessages":{"position":0,"hidden":false}}]}}"#

@MainActor final class Recovery: XCTestCase {
  func testPortal() async throws {
    let engine = Engine()
    do {
      _ = try await engine.inbox("<html>", me: me)
      XCTFail()
    } catch {}
    let rows = try await engine.inbox(list, me: me).pages.flatMap(\.sections)
    XCTAssertEqual(rows.map(\.title), ["Direct messages", "Empty"])
    let hidden = try await engine.inbox(
      list.replacingOccurrences(of: "hidden\":false", with: "hidden\":true"), me: me
    ).pages.flatMap(\.sections)
    XCTAssertEqual(hidden.map(\.title), ["Empty"])
  }
  func testShared() async throws {
    let groups = try await Engine().inbox(list, me: me).pages.flatMap(\.sections)
    let row = try XCTUnwrap(groups.first?.rows.first)
    XCTAssertFalse(row.muted)
    XCTAssertEqual(row.avatar, "atlas")
    XCTAssertNotNil(UIImage(named: row.avatar))
  }
  func testRecovery() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("localhost"), token: "session"))
    defer { try? vault.clear() }
    var bad = false
    let model = Session(
      store: vault,
      transport: { request in
        XCTAssertEqual(request.timeoutInterval, 8)
        return Data((request.url?.lastPathComponent == "me" ? me : bad ? "<html>" : list).utf8)
      })
    XCTAssertNil(model.sections)
    await model.refresh()
    XCTAssertEqual(model.sections?.first?.rows.first?.name, "Shared")
    bad = true
    await model.refresh()
    XCTAssertNotNil(model.error)
    XCTAssertEqual(model.sections?.first?.rows.first?.name, "Shared")
    bad = false
    await model.refresh()
    XCTAssertNil(model.error)
  }
  func testLogoutOrder() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("localhost"), token: "session"))
    let sent = expectation(description: "revoke")
    let model = Session(
      store: vault,
      transport: { request in
        XCTAssertNil(try vault.load())
        XCTAssertEqual(request.url?.path, "/api/auth/sign-out")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer session")
        sent.fulfill()
        return Data()
      })
    await model.logout()
    await fulfillment(of: [sent], timeout: 1)
  }
  func testStale() async throws {
    let vault = Vault(service: UUID().uuidString)
    try vault.save(Credential(origin: try origin("localhost"), token: "session"))
    var model: Session!
    defer { model = nil }
    model = Session(
      store: vault,
      transport: { request in
        if request.url?.lastPathComponent == "me" { return Data(me.utf8) }
        await model.logout(revoke: false)
        return Data(list.utf8)
      })
    await model.refresh()
    XCTAssertNil(model.sections)
    XCTAssertNil(model.error)
  }
  func testDoubleSubmit() async {
    var count = 0
    var model: Session!
    defer { model = nil }
    model = Session(
      store: Vault(service: UUID().uuidString),
      transport: { _ in
        count += 1
        XCTAssertTrue(model.busy)
        if count == 1 { await model.login(server: "localhost", email: "a", password: "b") }
        throw URLError(.timedOut)
      })
    await model.login(server: "localhost", email: "a", password: "b")
    XCTAssertEqual(count, 1)
    XCTAssertNotNil(model.error)
    XCTAssertFalse(model.busy)
  }
}
