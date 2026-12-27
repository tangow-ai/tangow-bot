import Intents
import XCTest

@testable import Tangow

final class ShareTests: XCTestCase {
  func testMigration() throws {
    let service = UUID().uuidString
    let vault = Vault(service: service)
    defer { try? vault.clear() }
    let old = Credential(origin: URL(string: "https://example.test")!, token: UUID().uuidString)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: "session",
      kSecAttrAccessGroup as String: Bundle.main.infoDictionary!["privateGroup"] as! String,
    ]
    XCTAssertNil(try vault.load())
    var item = query
    item[kSecValueData as String] = try JSONEncoder().encode(old)
    XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
    XCTAssertTrue(try vault.load() == old)
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, nil), errSecItemNotFound)
    // Interruption after inserting the shared copy, before deleting the installed copy.
    XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
    let next = Credential(origin: old.origin, token: UUID().uuidString)
    try vault.replace(next)
    XCTAssertTrue(try vault.load() == next)
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, nil), errSecItemNotFound)
    XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
    try vault.commit(Endpoint(origin: old.origin))
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, nil), errSecItemNotFound)
    XCTAssertNil(try vault.load())
    XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
    try vault.clear()
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, nil), errSecItemNotFound)
  }

  @MainActor func testLinks() async throws {
    let item = NSExtensionItem()
    item.attributedTitle = NSAttributedString(string: String(repeating: "a", count: 100_000))
    for value in ["file:///sample", "javascript:alert(1)", "https:invalid"] {
      item.attachments = [NSItemProvider(object: URL(string: value)! as NSURL)]
      let result = await ShareViewController.link(in: [item])
      XCTAssertNil(result)
    }
    item.attachments = [NSItemProvider(object: "plain text" as NSString)]
    let plain = await ShareViewController.link(in: [item])
    XCTAssertNil(plain)
    item.attachments = [NSItemProvider(object: URL(string: "https://example.test")! as NSURL)]
    let link = await ShareViewController.link(in: [item])
    XCTAssertEqual(link?.title?.utf8.count, 512)
    let other = NSExtensionItem()
    other.attachments = [NSItemProvider(object: URL(string: "http://example.test/other")! as NSURL)]
    let multiple = await ShareViewController.link(in: [item, other])
    XCTAssertNil(multiple)
    item.attributedTitle = NSAttributedString(string: "GitHub: Let’s build")
    item.attachments?.append(NSItemProvider(object: URL(fileURLWithPath: "/sample") as NSURL))
    let mixed = await ShareViewController.link(in: [item, item])
    XCTAssertEqual(mixed?.title, "GitHub: Let’s build")
  }

  @MainActor func testShare() async throws {
    let site = Server()
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let link = SharedLink(url: URL(string: "https://example.test/story")!, title: "News")
    let model = ShareModel(link: link, suggested: nil, store: store, transport: site.reply)
    await model.load()
    guard case .signedOut = model.phase else { return XCTFail() }
    XCTAssertTrue(site.asked.isEmpty)
    let signed = Endpoint(
      origin: try origin("example.test"), token: UUID().uuidString, starting: .registered)
    try store.commit(signed)
    let spaces = (0..<10).map { i in
      let bots = (0..<30).map { j in ["id": "b\(i)-\(j)", "name": "Writer", "updatedAt": "2025"] }
      return [
        "id": "s\(i)", "name": "Work \(i)", "bots": bots,
        "groups": i == 7
          ? [["id": "g", "name": "Ideas", "updatedAt": "2026"]] : [],
      ] as [String: Any]
    }
    site.answers["spaces/list"] = { Sample.json(["json": ["spaces": spaces]]) }
    await model.load()
    XCTAssertEqual(model.targets.count, 301)
    let group = try XCTUnwrap(model.targets.first)
    XCTAssertEqual(group.spaceName, "Work 7")
    model.target = group
    model.note = "  Read this  "
    let send = "threads/send"
    site.answers[send] = {
      let duplicate = await model.send()
      XCTAssertFalse(duplicate)
      throw URLError(.networkConnectionLost)
    }
    let lost = await model.send()
    XCTAssertFalse(lost)
    XCTAssertEqual(model.sendError, t("The message may have been sent."))
    site.answers[send] = { #"{"json":{"seq":1}}"# }
    let sent = await model.send()
    XCTAssertTrue(sent)
    let bodies = try XCTUnwrap(site.bodies[send])
    XCTAssertEqual(bodies.count, 2)
    XCTAssertEqual(
      try XCTUnwrap(bodies.first?["clientNonce"] as? String), bodies.last?["clientNonce"] as? String
    )
    XCTAssertEqual(bodies.last?["text"] as? String, "Read this\n\nhttps://example.test/story")
    XCTAssertEqual(bodies.last?["groupId"] as? String, "g")
    XCTAssertEqual(site.spaces[send], "s7")
    XCTAssertTrue(try store.endpoint() == signed)
    let suggested = ShareModel(link: link, suggested: group.id, store: store, transport: site.reply)
    await suggested.load()
    XCTAssertEqual(suggested.target?.destination, "g")
    let entered = expectation(description: "send reached the transport")
    let delayed = AsyncStream<Void>.makeStream()
    site.answers[send] = {
      entered.fulfill()
      for await _ in delayed.stream { break }
      try Task.checkCancellation()
      return #"{"json":{"seq":2}}"#
    }
    suggested.submit { XCTFail("Cancelled send completed") }
    await fulfillment(of: [entered], timeout: 2)
    let pending = try XCTUnwrap(suggested.task)
    suggested.cancel()
    XCTAssertTrue(pending.isCancelled)
    delayed.continuation.finish()
    await pending.value
    XCTAssertEqual(site.bodies[send]?.last?["text"] as? String, "https://example.test/story")
    for replacement in [
      Endpoint(origin: signed.origin, token: UUID().uuidString),
      Endpoint(origin: try origin("other.test"), token: signed.token),
    ] {
      try store.commit(replacement)
      let staleSuggestion = ShareModel(
        link: link, suggested: group.id, store: store, transport: site.reply)
      await staleSuggestion.load()
      XCTAssertEqual(staleSuggestion.targets.count, 301)
      XCTAssertNil(staleSuggestion.target)
    }
    try store.clear()
    let stale = await model.send()
    XCTAssertFalse(stale)
    XCTAssertEqual(site.bodies[send]?.count, 3)
  }
}

extension ShareTests {
  @MainActor func testShareRefusals() async throws {
    let site = try await Site()
    defer { site.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let credential = Credential(
      origin: try origin(site.address), token: UUID().uuidString,
      access: Access(clientId: UUID().uuidString, clientSecret: UUID().uuidString))
    try store.save(credential)
    let link = SharedLink(url: URL(string: "https://example.test/")!, title: nil)
    let model = ShareModel(link: link, suggested: nil, store: store)
    let list = "/rpc/spaces/list"
    func reply(_ status: String, _ body: String) -> String {
      status + "\r\nContent-Type: application/json\r\nContent-Length: \(body.utf8.count)\r\n\r\n"
        + body
    }
    site.pages[list] =
      "302 Found\r\nLocation: https://example.cloudflareaccess.com/login\r\nContent-Length: 0\r\n\r\n"
    await model.load()
    guard case .failed(let reason) = model.phase else { return XCTFail() }
    XCTAssertEqual(reason, Access.message(refused: true))
    site.pages[list] = reply("401 Unauthorized", #"{"error":"proxy"}"#)
    await model.load()
    guard case .failed = model.phase else { return XCTFail() }
    site.pages[list] = reply("200 OK", #"{"json":{"spaces":[]}}"#)
    await model.load()
    guard case .ready = model.phase else { return XCTFail() }
    XCTAssertTrue(model.targets.isEmpty)
    site.pages[list] = reply(
      "200 OK",
      #"{"json":{"spaces":[{"id":"s","name":"Work","bots":[{"id":"b","name":"Scout","updatedAt":"2026"}],"groups":[]}]}}"#
    )
    await model.load()
    model.target = try XCTUnwrap(model.targets.first)
    XCTAssertNil(model.target?.spaceName)
    let send = "/rpc/threads/send"
    site.pages[send] = reply("404 Not Found", #"{"json":{"message":"Archived"}}"#)
    _ = await model.send()
    XCTAssertEqual(model.sendError, "Archived")
    site.pages[send] = reply("403 Forbidden", "")
    _ = await model.send()
    XCTAssertEqual(model.sendError, t("Not sent"))
    site.pages[send] = reply(
      "401 Unauthorized",
      #"{"json":{"status":401,"code":"UNAUTHORIZED","message":"Unauthorized","defined":false}}"#)
    _ = await model.send()
    guard case .signedOut = model.phase else { return XCTFail() }
    XCTAssertTrue(try store.load() == credential)
  }
}

extension ShareTests {
  @MainActor func testPrivateSession() async throws {
    let service = UUID().uuidString
    let vault = Vault(service: service, sharedGroup: "unavailable." + service)
    defer { try? vault.clear() }
    let old = Credential(origin: try origin("example.test"), token: UUID().uuidString)
    try vault.save(old)
    XCTAssertTrue(try vault.load() == old)
    let session = Session(
      store: vault,
      transport: { _ in
        Data(Sample.json(["token": UUID().uuidString]).utf8)
      })
    await session.logout(revoke: false)
    XCTAssertFalse(session.needsRemoval)
    XCTAssertNil(try vault.load())
    await session.login(server: "example.test", email: "person@example.test", password: "example")
    XCTAssertTrue(session.signedIn)
    XCTAssertNotNil(try vault.load()?.origin)
    try vault.clear()
    XCTAssertNil(try vault.load())
  }

  func testInterruptedMigration() throws {
    var vault = Vault(service: UUID().uuidString)
    defer { try? Vault(service: vault.service).clear() }
    let old = Credential(origin: try origin("example.test"), token: UUID().uuidString)
    let original: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: vault.service,
      kSecAttrAccount as String: "session",
    ]
    var item = original
    item[kSecValueData as String] = try JSONEncoder().encode(old)
    XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess)
    vault.copyItem = { query, result in
      let status = SecItemCopyMatching(query, result)
      if status == errSecSuccess,
        (query as NSDictionary)[kSecAttrAccessGroup] as? String == Bundle.main.infoDictionary!["sessionGroup"] as? String
      {
        result?.pointee = try! JSONEncoder().encode(Endpoint(origin: old.origin)) as CFData
        return errSecSuccess
      }
      return status
    }
    XCTAssertThrowsError(try vault.load())
    vault.copyItem = SecItemCopyMatching
    vault.deleteItem = { _ in errSecInteractionNotAllowed }
    XCTAssertTrue(try vault.load() == old)
    XCTAssertThrowsError(try vault.clear())
    vault.deleteItem = SecItemDelete
    try vault.clear()
    XCTAssertEqual(SecItemCopyMatching(original as CFDictionary, nil), errSecItemNotFound)
  }

  @MainActor func testForgetSuggestions() async throws {
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    try store.save(Credential(origin: try origin("example.test"), token: UUID().uuidString))
    let session = Session(store: store)
    var removed = 0
    session.clearSuggestions = { [weak session] in
      XCTAssertFalse(session?.signedIn == true)
      removed += 1
    }
    await session.logout(revoke: false)
    XCTAssertEqual(removed, 1)
    try await session.chooseServer("", id: "", secret: "", reset: true)
    XCTAssertEqual(removed, 2)
  }

  @MainActor func testReceiptAndDonation() async throws {
    let server = Server()
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let credential = Credential(origin: try origin("example.test"), token: UUID().uuidString)
    try store.save(credential)
    let link = SharedLink(url: URL(string: "https://example.test/article")!, title: nil)
    server.answers["spaces/list"] = {
      #"{"json":{"spaces":[{"id":"s","name":"Work","bots":[{"id":"b","name":"Scout","updatedAt":"2026"}],"groups":[]}]}}"#
    }
    let model = ShareModel(link: link, suggested: nil, store: store, transport: server.reply)
    await model.load()
    model.target = try XCTUnwrap(model.targets.first)
    model.note = "Read this"
    let sent = #"{"json":{"seq":1}}"#
    let send = "threads/send"
    for code in [
      URLError.secureConnectionFailed, .serverCertificateUntrusted,
      .appTransportSecurityRequiresSecureConnection,
    ] {
      server.answers[send] = { throw URLError(code) }
      _ = await model.send()
      XCTAssertEqual(model.sendError, t("Could not reach that server"))
    }
    for unreadable in [true, false] {
      server.answers[send] = {
        if unreadable { store.set("invalid") } else { try store.clear() }
        return sent
      }
      let accepted = await model.send()
      XCTAssertTrue(accepted)
      try store.commit(Endpoint(origin: credential.origin, token: credential.token))
    }
    XCTAssertNil(server.bodies[send]?.last?["linkPreview"])
    server.answers[send] = { sent }
    var donated: String?
    var removed: String?
    let expectedID = model.target?.id
    model.donate = { interaction in
      let intent = try XCTUnwrap(interaction.intent as? INSendMessageIntent)
      XCTAssertNil(intent.content)
      XCTAssertTrue(intent.attachments?.isEmpty != false)
      XCTAssertEqual(intent.conversationIdentifier, expectedID)
      donated = interaction.identifier
      try store.clear()
    }
    model.remove = { removed = $0 }
    let last = UserDefaults.standard.string(forKey: "lastShareTarget")
    defer { UserDefaults.standard.set(last, forKey: "lastShareTarget") }
    model.submit {}
    await model.task?.value
    XCTAssertNotNil(donated)
    XCTAssertEqual(removed, donated)
    try store.save(credential)
    await model.load()
    XCTAssertEqual(model.target?.destination, "b")
    let stale = ShareModel(link: link, suggested: "gone", store: store, transport: server.reply)
    await stale.load()
    XCTAssertNil(stale.target)
    try store.replace(Credential(origin: credential.origin, token: UUID().uuidString))
    let accepted = await model.send()
    XCTAssertFalse(accepted)
  }
}
