import XCTest

@testable import Tangow

extension HomeTests {
  func testDeleteSpace() async throws {
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"Empty","botSections":[],"canDelete":true},{"id":"p","name":"Personal","isDefault":true,"botSections":[],"canDelete":true,"bots":[],"groups":[]}]}}"#
    }
    await session.refresh()
    XCTAssertTrue(session.pages.first?.canDelete == true)
    XCTAssertFalse(session.pages.last?.canDelete == true)
    server.answers["spaces/remove"] = { #"{"json":{"ok":true,"activeSpaceId":"p"}}"# }
    server.answers["spaces/list"] = { throw Failure.server }
    try await session.removeSpace("s")
    XCTAssertEqual(session.selected, "p")
    XCTAssertEqual(session.pages.map(\.id), ["p"])
    XCTAssertEqual(server.bodies["spaces/remove"]?.first?["spaceId"] as? String, "s")
  }

  func testSwitchWhileRenaming() async throws {
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"First","canRename":true,"botSections":[]},{"id":"t","name":"Second","botSections":[],"bots":[],"groups":[]}]}}"#
    }
    await session.refresh()
    let page = try XCTUnwrap(session.pages.first)
    let edit = SpaceEdit()
    session.spaceEdits[page.id] = edit
    edit.name = "  Example  "
    server.answers["spaces/rename"] = { [unowned self] in
      session.select("t")
      return #"{"json":{"id":"s","name":"Example"}}"#
    }
    await edit.save(Services(session), page)
    XCTAssertEqual(server.bodies["spaces/rename"]?.first?["name"] as? String, "Example")
    XCTAssertEqual(session.space, "Second")
    XCTAssertEqual(session.spaceEdits["s"]?.name, "  Example  ")
    await session.logout(revoke: false)
    XCTAssertTrue(session.spaceEdits.isEmpty)
  }

  func testAccount() async throws {
    var refused = true
    var calls = 0
    let accountSession = Session(
      store: store,
      transport: { request in
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
        if request.url?.path == "/api/auth/change-password" {
          XCTAssertTrue(body["revokeOtherSessions"] as? Bool == true)
          return Data(#"{"token":"replacement"}"#.utf8)
        }
        XCTAssertTrue(request.value(forHTTPHeaderField: "Authorization") == "Bearer replacement")
        if request.url?.path == "/api/auth/update-user" {
          let image = try XCTUnwrap(body["image"] as? String)
          let bytes = try XCTUnwrap(Data(base64Encoded: String(image.split(separator: ",").last!)))
          let cg = try XCTUnwrap(UIImage(data: bytes)?.cgImage)
          XCTAssertEqual(cg.width, 128)
          XCTAssertEqual(cg.height, 128)
          return Data("{}".utf8)
        }
        calls += 1
        if refused { throw Failure.rejected("untrusted") }
        return Data(#"{"success":true}"#.utf8)
      })
    let state = accountSession.account
    await state.submit(accountSession, current: UUID().uuidString, replacement: UUID().uuidString)
    XCTAssertTrue(state.updated)
    XCTAssertTrue(try store.load()?.token == "replacement")
    let image = UIGraphicsImageRenderer(size: CGSize(width: 1800, height: 900)).image { _ in }
    await state.save(accountSession, image: image)
    XCTAssertNotNil(state.photo)
    await state.submit(accountSession, current: UUID().uuidString)
    XCTAssertEqual(state.failure, t("Could not delete account"))
    XCTAssertTrue(accountSession.signedIn)
    refused = false
    await state.submit(accountSession, current: UUID().uuidString)
    await state.submit(accountSession, current: UUID().uuidString)
    XCTAssertEqual(calls, 2)
    XCTAssertFalse(accountSession.signedIn)
    XCTAssertNil(state.photo)
    XCTAssertNil(try store.load())
  }

  func testWrongPasswordAndExpiry() async throws {
    var expired = false
    let signed = Session(
      store: store,
      transport: { _ in
        throw expired ? Failure.unauthorized : Failure.wrongPassword
      })
    let account = signed.account
    await account.submit(signed, current: UUID().uuidString, replacement: UUID().uuidString)
    XCTAssertEqual(account.failure, t("Wrong email or password."))
    XCTAssertTrue(signed.signedIn)
    expired = true
    await account.load(signed)
    XCTAssertFalse(signed.signedIn)
    XCTAssertNil(try store.load())
  }

  func testMaintenanceAndAccess() async throws {
    await session.refresh()
    let api = Services(session)
    _ = try await api.raw(
      "computer/setBrowserProxy", ["botId": "a", "proxy": "HTTP://Proxy.test:8080/"])
    XCTAssertEqual(
      server.bodies["computer/setBrowserProxy"]?.first?["browserProxy"] as? String,
      "http://proxy.test:8080")
    do {
      _ = try await api.raw(
        "computer/setBrowserProxy", ["botId": "a", "proxy": "https://user@proxy.test:80"])
      XCTFail("Credentials should never reach the server")
    } catch { XCTAssertEqual(server.asked.filter { $0 == "computer/setBrowserProxy" }.count, 1) }
    _ = try await api.raw(
      "agentSkills/setAccess", ["id": "s", "availability": "selected"], ids: ["b"])
    let bots = server.bodies["agentSkills/setAccess"]?.first?["bots"] as? [[String: Any]]
    XCTAssertEqual(bots?.first?["botId"] as? String, "b")
    XCTAssertEqual(bots?.first?["enabled"] as? Bool, true)
  }

  func testRecovery() async throws {
    await session.refresh()
    let api = Services(session)
    let model = session.computers
    let job =
      #"{"id":"job","botId":"a","mode":"team","action":"recover","name":"Example","stage":"recreating","status":"running"}"#
    server.answers["computer/recover"] = { #"{"json":\#(job)}"# }
    await model.run(api, "recover", "a")
    XCTAssertEqual(model.open, "job")
    server.answers["computer/updates"] = { throw Failure.server }
    await model.poll(api)
    XCTAssertEqual(model.jobs.first?.steps.count, 4)
    server.answers["computer/updates"] = {
      #"{"json":[\#(job)]}"#.replacingOccurrences(of: "running", with: "failed")
    }
    await model.poll(api)
    XCTAssertTrue(model.jobs.first?.ended == true)
    XCTAssertEqual(model.jobs.first?.title, t("Recovery failed"))
  }

  func testSkillFailure() async throws {
    await session.refresh()
    let api = Services(session)
    let text = String(repeating: "a", count: 2_000_000)
    server.answers["agentSkills/get"] = {
      Sample.json([
        "json": [
          "id": "guide", "source": "builtin", "name": "Guide", "description": "", "readOnly": true,
          "content": text,
        ]
      ])
    }
    let large: SkillFile = try await api.read("agentSkills/get", ["id": "guide"])
    XCTAssertEqual(large.content.utf8.count, 2_000_000)
    let draft = SkillDraft()
    draft.text = "---\nname: example\ndescription: Help\n---\nSteps"
    server.answers["agentSkills/update"] = { throw Failure.rejected("Gone") }
    await draft.save(api, id: "guide", remove: false)
    XCTAssertEqual(draft.error, "Gone")
    XCTAssertTrue(draft.text.hasSuffix("Steps"))
    XCTAssertTrue(session.skillDrafts[["s", "guide"]] === draft)
    server.answers["agentSkills/update"] = { #"{"json":{}}"# }
    await draft.save(api, id: "guide", remove: false)
    draft.text += " again"
    await draft.save(api, id: "guide", remove: false)
    XCTAssertEqual(server.bodies["agentSkills/update"]?.last?["content"] as? String, draft.text)
    server.answers["agentSkills/remove"] = { throw Failure.server }
    await draft.save(api, id: "guide", remove: true)
    XCTAssertNil(session.skillDrafts[["s", "guide"]])
    XCTAssertFalse(draft.saved)
  }

  func testLateUnauthorized() async throws {
    let signed = Session(
      store: store,
      transport: { req in
        if req.url?.path == "/api/auth/change-password" { return Data(#"{"token":"new"}"#.utf8) }
        throw Failure.unauthorized
      })
    _ = try? await signed.ask(
      { engine in
        await signed.account.submit(
          signed, current: UUID().uuidString, replacement: UUID().uuidString)
        return try await engine.request("me")
      }, then: { _, _ in () })
    XCTAssertTrue(signed.signedIn)
    XCTAssertTrue(try store.load()?.token == "new")
  }

  func testLostPasswordReply() async throws {
    for code in [URLError.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost] {
      let offline = Session(store: store, device: device, transport: { _ in throw URLError(code) })
      await offline.account.submit(offline, current: UUID().uuidString, replacement: UUID().uuidString)
      XCTAssertNil(offline.passwordNotice)
    }
    let signed = Session(
      store: store, device: device, transport: { _ in throw URLError(.timedOut) })
    await signed.account.submit(signed, current: UUID().uuidString, replacement: UUID().uuidString)
    let working = Session(
      store: store, device: device, transport: { _ in Data(#"{"user":{"image":null}}"#.utf8) })
    XCTAssertNotNil(working.passwordNotice)
    _ = try await working.auth(working.account, "get-session")
    XCTAssertNil(working.passwordNotice)
    await signed.account.submit(signed, current: UUID().uuidString, replacement: UUID().uuidString)
    let restored = Session(
      store: store, device: device, transport: { _ in throw Failure.unauthorized })
    await restored.refresh()
    defer { try? Vault(service: store.service, account: "passwordChange").clear() }
    XCTAssertFalse(restored.signedIn)
    XCTAssertEqual(restored.error, t("Your password may have changed. Try the new one first."))
    let next = Session(
      store: store, device: device, transport: { _ in Data(#"{"token":"fresh"}"#.utf8) })
    await next.login(server: "localhost", email: "", password: UUID().uuidString)
    XCTAssertTrue(next.signedIn)
    XCTAssertNil(next.passwordNotice)
  }

  func testReleaseAndImport() async throws {
    await session.refresh()
    let api = Services(session)
    server.answers["computer/updates"] = { #"{"json":[]}"# }
    await session.computers.run(api, "releaseInterrupted", "job")
    XCTAssertEqual(server.asked.last, "computer/updates")
    let bytes = Data("example".utf8)
    _ = try await session.ask(
      bytes: bytes, { try await $0.connectorRequest("agentSkills/import", [:], [], "") },
      then: { _, _ in () })
    XCTAssertEqual(
      server.bodies["agentSkills/import"]?.first?["data"] as? String, bytes.base64EncodedString())
  }

  func testRemovedLastBot() async throws {
    server.answers["me"] = { #"{"json":{"userId":"viewer","spaceId":"s"}}"# }
    await session.refresh()
    session.remember(try XCTUnwrap(session.sections?.flatMap(\.rows).first))
    XCTAssertNotNil(session.lastBotID)
    server.answers["me"] = { #"{"json":{"userId":"viewer","spaceId":"t"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"t","bots":[],"groups":[]},"spaces":[{"id":"t","name":"Other","botSections":[]}]}}"#
    }
    await session.refresh()
    server.answers["me"] = { #"{"json":{"userId":"viewer","spaceId":"s"}}"# }
    list()
    await session.refresh()
    XCTAssertNil(session.lastBotID)
  }
}
