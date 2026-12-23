import XCTest

@testable import Tangow

@MainActor final class SessionTests: XCTestCase {
  let store = Vault(service: UUID().uuidString)
  let local = "127.0.0.1"
  func testOrigins() throws {
    XCTAssertEqual(try origin(" " + local + "/path ").scheme, "https")
    XCTAssertEqual(try origin("http://" + local + ":5000/path").path, "")
    for value in ["", "ftp://" + local, "http://" + local + ".invalid", "https://" + "user@" + local] {
      XCTAssertThrowsError(try origin(value))
    }
  }

  func testStorage() throws {
    let session = Credential(origin: try origin(local), token: UUID().uuidString)
    try store.save(session)
    XCTAssertEqual(try Vault(service: store.service).load(), session)
    try store.clear()
    XCTAssertNil(try store.load())
  }

  func testUnauthorized() async throws {
    try store.save(Credential(origin: try origin(local), token: "expired"))
    let model = Session(store: store, transport: { _ in throw Failure.unauthorized })
    await model.refresh()
    XCTAssertNil(try store.load())
    XCTAssertFalse(model.signedIn)
  }

  func testOfflineLogout() async throws {
    try store.save(Credential(origin: try origin(local), token: "offline"))
    let model = Session(store: store, transport: { _ in throw URLError(.notConnectedToInternet) })
    await model.logout()
    XCTAssertNil(try store.load())
  }

  func testDeletionFailure() async throws {
    try store.save(Credential(origin: try origin(local), token: "retry"))
    var fail = true
    let model = Session(
      store: store,
      clear: {
        if fail { throw Failure.storage }
        try self.store.clear()
      }, transport: { _ in Data() })
    await model.logout()
    XCTAssertTrue(model.needsRemoval)
    fail = false
    await model.logout()
    XCTAssertFalse(model.needsRemoval)
    XCTAssertNil(try store.load())
  }
}
