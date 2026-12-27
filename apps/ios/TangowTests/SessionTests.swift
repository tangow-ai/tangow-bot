import XCTest

@testable import Tangow

@MainActor final class SessionTests: XCTestCase {
  let store = Vault(service: UUID().uuidString)
  let local = "127.0.0.1"
  func testOrigins() throws {
    XCTAssertEqual(try origin(" " + local + "/path ").scheme, "https")
    XCTAssertEqual(try origin("http://" + local + ":5000/path").path, "")
    for value in [
      "", "ftp://" + local, "http://" + local + ".invalid", "https://" + "user@" + local,
    ] {
      XCTAssertThrowsError(try origin(value))
    }
  }

  func testStorage() throws {
    let session = Credential(origin: try origin(local), token: UUID().uuidString)
    try store.save(session)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: store.service,
      kSecReturnAttributes as String: true,
    ]
    var result: CFTypeRef?
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &result), errSecSuccess)
    let attributes = try XCTUnwrap(result as? [String: Any])
    XCTAssertEqual(
      attributes[kSecAttrAccessible as String] as? String,
      kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    let choice = Vault(service: store.service, account: "tangow.uiLocale")
    defer { try? choice.clear() }
    choice.set("fr")
    choice.set("zh-CN")
    XCTAssertEqual(try Vault(service: store.service).load(), session)
    try store.clear()
    XCTAssertNil(try store.load())
    XCTAssertEqual(choice.value, "zh-CN")
  }

  func testReadFailure() throws {
    let bad: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: store.service,
      kSecAttrAccount as String: "session", kSecValueData as String: Data("bad".utf8),
    ]
    XCTAssertEqual(SecItemAdd(bad as CFDictionary, nil), errSecSuccess)
    defer { try? store.clear() }
    let model = Session(store: store)
    XCTAssertFalse(model.needsRemoval)
    XCTAssertThrowsError(try store.load())
    try store.clear()
    try store.save(Credential(origin: try origin(local), token: "restored"))
    model.restore()
    XCTAssertTrue(model.signedIn)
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
      commit: { endpoint in
        if fail { throw Failure.storage }
        try self.store.commit(endpoint)
      }, transport: { _ in Data() })
    await model.logout()
    XCTAssertTrue(model.needsRemoval)
    fail = false
    await model.logout()
    XCTAssertFalse(model.needsRemoval)
    XCTAssertNil(try store.load())
  }
}
