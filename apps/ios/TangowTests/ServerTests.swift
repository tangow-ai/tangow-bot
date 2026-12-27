import XCTest
@testable import Tangow

@MainActor final class ServerTests: XCTestCase {
  func testAccessPage() async throws {
    let site = try await Site()
    defer { site.stop() }
    let request = post(try origin(site.address), "rpc/me", body: Data())
    for status in ["200 OK", "403 Forbidden", "401 Unauthorized", "404 Not Found", "503 Unavailable"] {
      site.pages["/rpc/me"] = status + "\r\nContent-Type: text/html\r\nContent-Length: 13\r\n\r\n<html></html>"
      do {
        _ = try await HTTP.send(request)
        XCTFail("Accepted unrelated HTML")
      } catch Failure.server {}
    }
  }
}

extension ServerTests {
  private func reply(_ body: String) -> String {
    "200 OK\r\nContent-Type: application/json\r\nContent-Length: \(body.utf8.count)\r\n\r\n" + body
  }
  private var healthy: String { reply(#"{"json":{"ok":true}}"#) }

  func testAddresses() async throws {
    let engine = Engine()
    let web = try await engine.endpoint(" EXAMPLE.invalid:443/path?q=1 ")
    XCTAssertEqual(web.origin.absoluteString, "https://example.invalid")
    for host in ["localhost", "[::1]", "127.0.0.1", "demo.LOCAL", "10.0.0.1", "192.168.1.1",
                 "172.16.0.1", "172.31.0.1"] {
      let result = try await engine.endpoint("HTTP://" + host + ":8080/path")
      XCTAssertEqual(result.origin.absoluteString, "http://" + host.lowercased() + ":8080")
    }
    for host in ["100.64.0.1", "100.127.0.1", "localhost.example.com", "10.0.0.1.example.com", "127.1", "2130706433",
                 "0x7f000001", "[::ffff:127.0.0.1]", "[::2]", "user@localhost", "localhost.",
                 "demo.local.", "10.00.0.1", "10.256.0.1", "localhost:65536", "172.32.0.1",
                 "100.128.0.1", "100.63.0.1", "example.invalid", "host%2elocal"] {
      do {
        _ = try await engine.endpoint("http://" + host)
        XCTFail(host)
      } catch Failure.rejected {}
    }
  }

  func testProbeLimits() async throws {
    let site = try await Site()
    defer { site.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    try store.save(Credential(origin: try origin("localhost"), token: UUID().uuidString))
    let model = Session(store: store)
    let original = model.engine
    let path = "/rpc/health"
    for page in [reply(#"{"ok":true}"#), reply(#"{"json":{"ok":1}}"#),
                 reply(#"{"error":{},"json":{"ok":true}}"#),
                 reply(String(repeating: " ", count: 10_000_000) + #"{"json":{"ok":true}}"#),
                 "200 OK\r\n\r\n" + String(repeating: " ", count: 65537) + "xx",
                 ""] {
      site.pages[path] = page
      let start = ContinuousClock.now
      do {
        try await model.chooseServer(site.address, id: "", secret: "")
        XCTFail("Accepted invalid health response")
      } catch Failure.rejected(let message) {
        if page.isEmpty {
          XCTAssertEqual(message, t("Could not reach that server"))
          XCTAssertTrue((7...11).contains(start.duration(to: .now).components.seconds))
        }
      }
      XCTAssertTrue(model.engine === original)
      XCTAssertTrue(Session(store: store).signedIn)
    }
  }

  func testAccessLifecycle() async throws {
    let site = try await Site(), other = try await Site()
    defer { site.stop(); other.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let path = "/rpc/health"
    let redirect = "302 Found\r\nLocation: https://example.cloudflareaccess.com/login\r\nContent-Length: 0\r\n\r\n"
    site.pages[path] = redirect
    let model = Session(store: store)
    let id = UUID().uuidString, secret = UUID().uuidString
    for supplied in [false, true] {
      do {
        try await model.chooseServer(site.address, id: supplied ? id : "", secret: supplied ? secret : "")
        XCTFail("Accepted redirect")
      } catch Failure.rejected(let message) {
        XCTAssertTrue(message.contains(supplied ? "rejected" : "behind"))
      }
    }
    site.pages[path] = healthy
    try await model.chooseServer(site.address, id: id, secret: secret)
    site.pages["/api/auth/sign-in/email"] = reply(Sample.json(["token": UUID().uuidString]))
    site.pages["/api/auth/sign-out"] = reply("{}")
    let restored = Session(store: store)
    await restored.login(server: site.address, email: "", password: "")
    XCTAssertTrue(restored.signedIn)
    try await restored.chooseServer(site.address + "/path", id: id, secret: "")
    XCTAssertTrue(restored.signedIn)
    site.pages["/rpc/me"] = redirect
    await restored.refresh()
    XCTAssertTrue(restored.error?.contains("rejected") == true)
    XCTAssertTrue(Session(store: store).signedIn)
    await restored.logout(revoke: false)
    let signedOut = Session(store: store)
    XCTAssertFalse(signedOut.signedIn)
    await signedOut.login(server: site.address, email: "", password: "")
    XCTAssertTrue(signedOut.signedIn)
    let scheme = try await Engine().endpoint(site.address.replacingOccurrences(of: "http:", with: "https:"),
                                              id: id, saved: signedOut.endpoint)
    XCTAssertNil(scheme.access)
    other.pages[path] = healthy
    try await signedOut.chooseServer(other.address, id: id, secret: "")
    XCTAssertFalse(signedOut.signedIn)
    XCTAssertEqual(Session(store: store).server, other.address)
    XCTAssertTrue(other.asked.allSatisfy { !$0.contains(secret) && !$0.contains(id) && !$0.lowercased().contains("authorization:") })
    for request in site.asked.dropFirst() {
      XCTAssertTrue(request.contains(secret) && request.contains(id))
      if request.hasPrefix("POST /rpc/health") || request.hasPrefix("POST /api/auth/sign-in") {
        XCTAssertFalse(request.lowercased().contains("authorization:"))
      }
    }
    try await signedOut.chooseServer("", id: "", secret: "", reset: true)
    XCTAssertTrue(Session(store: store).server.isEmpty)
  }
}

extension ServerTests {
  func testFailedCommit() async throws {
    let site = try await Site()
    defer { site.stop() }
    site.pages["/rpc/health"] = healthy
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let old = Credential(origin: try origin("localhost"), token: UUID().uuidString)
    try store.save(old)
    let session = Session(store: store, commit: { _ in throw Failure.storage })
    let original = session.engine
    do {
      try await session.chooseServer(site.address, id: UUID().uuidString, secret: UUID().uuidString)
      XCTFail("Saved without a Keychain write")
    } catch Failure.storage {}
    XCTAssertTrue(session.engine === original)
    XCTAssertTrue(try store.load() == old)
    XCTAssertEqual(session.server, old.origin.absoluteString)
  }

  func testSwitchDuringRequests() async throws {
    let first = try await Site(), second = try await Site()
    defer { first.stop(); second.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let access = Access(clientId: UUID().uuidString, clientSecret: UUID().uuidString)
    let token = UUID().uuidString
    try store.save(Credential(origin: try origin(first.address), token: token, access: access))
    let paths = ["rpc/threads/send", "rpc/artifacts/create"]
    for path in paths { first.pages["/" + path] = healthy }
    first.pages["/rpc/threads/subscribe"] = "200 OK\r\nContent-Type: text/event-stream\r\n\r\ndata: {}\n\n"
    first.pages["/api/auth/sign-out"] = reply("{}")
    second.pages["/rpc/health"] = healthy
    let arrived = expectation(description: "send, upload and stream answered")
    arrived.expectedFulfillmentCount = 3
    let revoked = expectation(description: "old session revoked")
    var held: [CheckedContinuation<Void, Never>] = []
    func hold() async {
      await withCheckedContinuation { held.append($0); arrived.fulfill() }
    }
    let session = Session(store: store, transport: { request in
      let data = try await HTTP.send(request)
      if request.url?.lastPathComponent == "sign-out" { revoked.fulfill() }
      else { await hold() }
      return data
    })
    let chat = Sample.chat("b", "Scout")
    var calls = paths.map { path in
      Task {
        try await session.ask(for: chat, { _ in Read(path: path, body: "{}") }) { _, _ in
          XCTFail("Old response reached the next server")
        }
      }
    }
    calls.append(Task {
      try await session.listen(to: chat) { _, chunks in
        for try await _ in chunks { await hold(); break }
      }
    })
    await fulfillment(of: [arrived], timeout: 5)
    try await session.chooseServer(second.address, id: "", secret: "")
    for waiter in held { waiter.resume() }
    for call in calls {
      do { try await call.value; XCTFail("Stale operation succeeded") }
      catch is CancellationError {}
    }
    await fulfillment(of: [revoked], timeout: 4)
    XCTAssertEqual(first.asked.count, 4)
    for request in first.asked {
      XCTAssertTrue(request.contains(access.clientId) && request.contains(access.clientSecret) && request.contains(token))
    }
    XCTAssertTrue(second.asked.allSatisfy { !$0.contains(access.clientSecret) && !$0.contains(token) })
  }
}

extension ServerTests {
  func testExpiry() async throws {
    let site = try await Site()
    defer { site.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let auth = #"{"code":"UNAUTHORIZED","message":"Unauthorized"}"#
    let lost = #"{"code":"FAILED_TO_GET_SESSION","message":"Failed to get session"}"#
    let rpc = #"{"json":{"defined":false,"code":"UNAUTHORIZED","status":401,"message":"Unauthorized"}}"#
    let voice = #"{"error":"Unauthorized"}"#
    for path in ["rpc/me", "rpc/artifacts/create", "rpc/threads/subscribe",
                 "api/auth/get-session", "api/auth/update-user", "api/auth/delete-user", "api/auth/change-password", "api/voice/speak"] {
      let real = path.hasPrefix("rpc/") ? rpc : path.contains("voice") ? voice : path.hasSuffix("get-session") ? lost : auth
      for body in ["", "Unauthorized", #"{"error":"proxy"}"#, real] {
        try store.commit(Endpoint(origin: try origin(site.address), token: UUID().uuidString))
        let session = Session(store: store)
        site.pages["/" + path] = "401 Unauthorized\r\nContent-Length: \(body.utf8.count)\r\n\r\n" + body
        do {
          if path.contains("voice") { _ = try await session.sample("hello") }
          else if path.contains("auth") {
            _ = try await session.auth(session.account, String(path.split(separator: "/").last!), path.hasSuffix("get-session") ? nil : [:])
          } else if path.contains("subscribe") {
            try await session.listen(to: Sample.chat("b", "Scout")) { _, chunks in
              for try await _ in chunks { XCTFail() }
            }
          } else {
            try await session.ask({ _ in Read(path: path, body: "{}") }) { _, _ in XCTFail() }
          }
          XCTFail(path)
        } catch Failure.unauthorized { XCTAssertEqual(body, real, path) }
        catch Failure.server { XCTAssertNotEqual(body, real, path) }
        XCTAssertEqual(session.signedIn, body != real, path)
      }
    }
  }
}

extension ServerTests {
  func testAccessTransports() async throws {
    let site = try await Site()
    defer { site.stop() }
    let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let endpoint = Endpoint(origin: try origin(site.address), access: Access(clientId: UUID().uuidString, clientSecret: UUID().uuidString))
    let body = #"<form action="https://example.cloudflareaccess.com/cdn-cgi/access/login/"></form>"#
    for path in ["rpc/me", "rpc/threads/subscribe", "rpc/artifacts/get", "api/voice/speak", "rpc/health"] {
      for status in ["200 OK", "403 Forbidden"] {
        site.pages["/" + path] = status + "\r\nContent-Type: text/html\r\nContent-Length: \(body.utf8.count)\r\n\r\n" + body
        let request = endpoint.request(path, body: Data())
        do {
          switch path {
          case "rpc/threads/subscribe":
            for try await _ in HTTP.stream(request) { XCTFail("Leaked login page") }
          case "rpc/artifacts/get": try await HTTP.download(request, to: folder.appending(path: "file"))
          case "rpc/health": try await endpoint.probe()
          default: _ = try await HTTP.send(request)
          }
          XCTFail(path)
        } catch let refusal as AccessRefusal {
          XCTAssertTrue(refusal.refused)
          XCTAssertTrue(settingsFailure(refusal, "").contains("rejected"))
        } catch { XCTFail(path) }
      }
    }
    let echo = Sample.json(["json": ["message": endpoint.access!.clientSecret]])
    site.pages["/rpc/me"] = "400 Bad Request\r\nContent-Length: \(echo.utf8.count)\r\n\r\n" + echo
    do { _ = try await HTTP.send(endpoint.request("rpc/me", body: Data())); XCTFail() }
    catch Failure.server {}
    catch { XCTFail("Echoed a credential") }
  }

  func testChangedKeychain() async throws {
    let site = try await Site(), other = try await Site()
    defer { site.stop(); other.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let selected = Endpoint(origin: try origin(site.address))
    try store.commit(selected)
    let session = Session(store: store)
    other.pages["/api/auth/sign-in/email"] = reply(Sample.json(["token": UUID().uuidString]))
    await session.login(server: other.address, email: "", password: "")
    XCTAssertTrue(other.asked.isEmpty)
    var replacement = selected
    replacement.token = UUID().uuidString
    try store.commit(replacement)
    site.pages["/api/auth/sign-in/email"] = reply(Sample.json(["token": UUID().uuidString]))
    await session.login(server: site.address, email: "", password: "")
    XCTAssertFalse(session.signedIn)
    XCTAssertTrue(try store.endpoint() == replacement)
    other.pages["/rpc/health"] = healthy
    do { try await session.chooseServer(other.address, id: "", secret: ""); XCTFail() }
    catch Failure.storage {}
    XCTAssertTrue(try store.endpoint() == replacement)
    replacement.access = Access(clientId: "invalid\n", clientSecret: UUID().uuidString)
    try store.commit(replacement)
    XCTAssertTrue(Session(store: store).unreadable)
  }

  func testPasswordDuringAccessChange() async throws {
    let site = try await Site()
    defer { site.stop() }
    site.pages["/rpc/health"] = healthy
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let fresh = Access(clientId: UUID().uuidString, clientSecret: UUID().uuidString)
    let token = UUID().uuidString
    try store.commit(Endpoint(origin: try origin(site.address), token: UUID().uuidString))
    var session: Session!
    defer { session = nil }
    session = Session(store: store, transport: { _ in
      try await session.chooseServer(site.address, id: fresh.clientId, secret: fresh.clientSecret)
      return Data(Sample.json(["token": token]).utf8)
    })
    _ = try await session.auth(session.account, "change-password", [:])
    XCTAssertTrue(try store.load()?.access == fresh)
    XCTAssertTrue(try store.load()?.token == token)
  }
}

extension ServerTests {
  func testRegistrationRefusals() async throws {
    let site = try await Site()
    defer { site.stop() }
    let request = post(try origin(site.address), "api/auth/sign-up/email", body: Data())
    for (code, message) in [
      ("EMAIL_NOT_ALLOWED", "This email can't sign up on this server."),
      ("REGISTRATION_CLOSED", "Sign-ups are closed on this server."),
      ("USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "This email already has an account."),
      ("PASSWORD_TOO_SHORT", "Password is too short"),
    ] {
      let body = Sample.json(["code": code, "message": UUID().uuidString])
      site.pages["/api/auth/sign-up/email"] = reply(body).replacingOccurrences(of: "200 OK", with: "400 Bad Request")
      do {
        _ = try await HTTP.send(request)
        XCTFail("Accepted refused registration")
      } catch Failure.rejected(let reason) { XCTAssertEqual(reason, message) }
    }
  }
}

extension ServerTests {
  func testPublicRequests() async throws {
    let site = try await Site()
    defer { site.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let access = Access(clientId: UUID().uuidString, clientSecret: UUID().uuidString)
    try store.commit(Endpoint(origin: try origin(site.address), access: access))
    let session = Session(store: store)
    let email = "test" + "@" + "example.invalid"
    let path = "/api/auth/capabilities"
    site.pages[path] = reply(#"{"passwordReset":false,"resetUrl":"https://example.invalid"}"#)
    let hidden = await session.recoveryURL()
    XCTAssertNil(hidden)
    site.pages[path] = reply(#"{"passwordReset":true,"resetUrl":"https://example.invalid"}"#)
    let url = await session.recoveryURL()
    XCTAssertNotNil(url)
    for reset in [nil, url] {
      site.pages["/api/auth/" + (reset == nil ? "send-verification-email" : "request-password-reset")] = reply("{}")
      let sent = await session.mail(email, reset: reset)
      XCTAssertTrue(sent)
    }
    site.pages["/api/auth/sign-up/email"] = reply("{}")
    site.pages["/api/auth/sign-in/email"] = reply(Sample.json(["token": UUID().uuidString]))
    let password = UUID().uuidString
    async let first = session.authenticate(server: site.address, email: email, password: password, name: "")
    async let second = session.authenticate(server: site.address, email: email, password: password, name: "")
    _ = await (first, second)
    XCTAssertTrue(Session(store: store).signedIn)
    XCTAssertEqual(site.asked.filter { $0.hasPrefix("POST /api/auth/sign-up") }.count, 1)
    XCTAssertEqual(site.asked.count, 6)
    for request in site.asked {
      XCTAssertTrue(request.contains(access.clientSecret) && request.contains(access.clientId))
      XCTAssertFalse(request.lowercased().contains("authorization:"))
    }
  }
}

extension ServerTests {
  func testDefiniteRegistrationFailure() async throws {
    let site = try await Site()
    defer { site.stop() }
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    let session = Session(store: store)
    let path = "/api/auth/sign-up/email"
    for (status, code, expected) in [
      ("404 Not Found", "", "That URL did not look like a Tangow server"),
      ("400 Bad Request", "INVALID_EMAIL", "Not an email address"),
      ("400 Bad Request", "PASSWORD_TOO_LONG", "Password is too long"),
      ("429 Too Many Requests", "", "Too many attempts. Try again later."),
      ("403 Forbidden", "BANNED_USER", "This account is suspended."),
    ] {
      site.pages[path] =
        code.isEmpty
        ? status + "\r\nContent-Length: 0\r\n\r\n"
        : reply(Sample.json(["code": code, "message": UUID().uuidString])).replacingOccurrences(
          of: "200 OK", with: status)
      _ = await session.authenticate(server: site.address, email: "", password: "", name: "")
      XCTAssertEqual(session.error, expected)
    }
    XCTAssertFalse(site.asked.contains { $0.contains("/sign-in/") })
    site.pages["/api/auth/sign-in/email"] = reply(#"{"code":"EMAIL_NOT_VERIFIED"}"#)
      .replacingOccurrences(of: "200 OK", with: "403 Forbidden")
    let verify = await session.authenticate(
      server: site.address, email: "", password: "", name: nil)
    XCTAssertTrue(verify)
    var calls = 0
    let offline = Session(
      store: store,
      transport: { _ in
        calls += 1
        throw URLError(.notConnectedToInternet)
      })
    _ = await offline.authenticate(server: site.address, email: "", password: "", name: "")
    XCTAssertEqual(calls, 1)
    XCTAssertEqual(offline.error, "Could not reach that server")
  }

  func testOldRecoveryAndLogout() async throws {
    let store = Vault(service: UUID().uuidString)
    defer { try? store.clear() }
    try store.commit(Endpoint(origin: try origin("example.invalid")))
    var session: Session!
    session = Session(
      store: store,
      transport: { _ in
        try await session.chooseServer("", id: "", secret: "", reset: true)
        return Data(#"{"passwordReset":true,"resetUrl":"https://example.invalid"}"#.utf8)
      })
    let link = await session.recoveryURL()
    XCTAssertNil(link)
    let legacy = try JSONDecoder().decode(
      Endpoint.Arrival.self, from: Data(#"{"choosing":{"_0":"a"}}"#.utf8))
    XCTAssertEqual(legacy, .choosing("a"))
    try store.commit(
      Endpoint(
        origin: try origin("example.invalid"), token: UUID().uuidString, starting: .registered))
    session = Session(store: store)
    await session.logout(revoke: false)
    XCTAssertNil(try store.endpoint()?.starting)
  }
}
