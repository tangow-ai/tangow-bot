import XCTest

@testable import Tangow

@MainActor final class MemoryTests: XCTestCase {
  func testMemoryWrites() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var writes = 0
    let session = Session(store: store, transport: { request in
      let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
      let input = try XCTUnwrap(body?["json"])
      XCTAssertEqual(request.url?.path, "/rpc/memory/save")
      XCTAssertEqual(input.count, 2)
      XCTAssertEqual(input["text"] as? String, "Brief")
      switch writes {
      case 0: XCTAssertTrue(input["spaceId"] is NSNull)
      case 1: XCTAssertEqual(input["spaceId"] as? String, "lab")
      default: XCTAssertEqual(input["id"] as? String, "previous")
      }
      writes += 1
      return Data(#"{"json":{"id":"new"}}"#.utf8)
    })
    let page = BotModel(session, id: "")
    for target in [MemoryTarget.add(nil, nil), .add("lab", nil), .record("previous", nil)] {
      try await RecordSave().save(target, "Brief", on: page)
    }
    XCTAssertEqual(writes, 3)
  }

  func testLostAddAndFailedRead() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var reads = 0
    var writes = [[String: String]]()
    var refuse = false
    var missing = false
    let session = Session(store: store, transport: { request in
      if request.url?.lastPathComponent == "save" {
        let input = try JSONDecoder().decode([String: [String: String]].self, from: request.httpBody!)
        let write = try XCTUnwrap(input["json"])
        writes.append(write)
        if refuse { throw Failure.rejected("Denied") }
        if write["id"] == "new" || missing { return Data(#"{"json":{"id":"final"}}"#.utf8) }
        throw URLError(.networkConnectionLost)
      }
      reads += 1
      if reads == 1 { throw URLError(.notConnectedToInternet) }
      if missing { return Data(#"{"json":[]}"#.utf8) }
      return Data(#"{"json":[{"spaceId":"lab","spaceName":"Lab","records":[{"id":"new","text":"Brief","scope":"space","createdAt":"2026-03-12T12:00:00Z","canDelete":true}],"documents":[]}]}"#.utf8)
    })
    let page = BotModel(session, id: "")
    let save = RecordSave()
    let target = MemoryTarget.add("lab", nil)
    do {
      try await save.save(target, "Brief", on: page)
      XCTFail("Unconfirmed write")
    } catch {}
    XCTAssertEqual(reads, 1)
    try await save.save(target, "Brief revised", on: page)
    XCTAssertEqual(writes.last, ["id": "new", "text": "Brief revised"])
    try await RecordSave().save(target, "Brief", on: page)
    XCTAssertEqual(writes.count, 3)
    refuse = true
    let before = reads
    do {
      try await RecordSave().save(target, "Brief", on: page)
      XCTFail("Refused write")
    } catch Failure.rejected {}
    XCTAssertEqual(reads, before)
    refuse = false
    let retry = RecordSave()
    reads = 0
    try? await retry.save(target, "Brief", on: page)
    missing = true
    try await retry.save(target, "Brief", on: page)
    XCTAssertEqual(writes.count, 6)
    let offlineRetry = RecordSave()
    missing = false
    reads = 0
    try? await offlineRetry.save(target, "Brief", on: page)
    reads = 0
    missing = true
    try await offlineRetry.save(target, "Changed", on: page)
    XCTAssertEqual(Array(writes.suffix(2)), [
      ["spaceId": "lab", "text": "Brief"], ["id": "final", "text": "Changed"]
    ])
  }

  func testLostCorrection() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var writes = [[String: String]]()
    var oldServer = false
    let session = Session(store: store, transport: { request in
      let input = try JSONDecoder().decode([String: [String: String]].self, from: request.httpBody!)
      writes.append(try XCTUnwrap(input["json"]))
      if oldServer { throw Failure.missingRoute }
      if writes.count <= 3 { throw URLError(.networkConnectionLost) }
      return Data(#"{"json":{"id":"next"}}"#.utf8)
    })
    let page = BotModel(session, id: "")
    let save = RecordSave()
    let target = MemoryTarget.record("old", nil)
    try? await save.save(target, "Brief", on: page)
    do {
      try await save.save(target, "Revised", on: page)
      XCTFail("An unresolved replay must stop the edit")
    } catch is URLError {}
    try await save.save(target, "Revised", on: page)
    XCTAssertEqual(writes, Array(repeating: ["id": "old", "text": "Brief"], count: 4)
      + [["id": "next", "text": "Revised"]])
    writes = []
    let deleting = RecordSave()
    try? await deleting.save(target, "Brief", on: page)
    let unresolved = try? await deleting.deletionID("old", target: target, on: page)
    XCTAssertNil(unresolved)
    let id = try await deleting.deletionID("old", target: target, on: page)
    XCTAssertEqual(id, "next")
    oldServer = true
    let legacy = RecordSave()
    try? await legacy.save(target, "Brief", on: page)
    let original = try await legacy.deletionID("old", target: target, on: page)
    XCTAssertEqual(original, "old")
  }

  func testDeleteOutcomeIgnoresListFailure() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var deletes = 0
    var offline = true
    var listed = false
    var denied = false
    let session = Session(store: store, transport: { request in
      guard request.url?.lastPathComponent == "delete" else {
        if offline { throw Failure.server }
        if listed {
          return Data(#"{"json":[{"id":"old","text":"Brief","scope":"bot","createdAt":"2026-03-12T12:00:00Z","canDelete":true}]}"#.utf8)
        }
        return Data(#"{"json":[]}"#.utf8)
      }
      deletes += 1
      if denied { throw Failure.rejected("Denied") }
      switch deletes {
      case 1: return Data(#"{"json":{"ok":true}}"#.utf8)
      case 3: throw URLError(.networkConnectionLost)
      default: throw Failure.rejected("Resource not found")
      }
    })
    for name in ["", "writer"] {
      let page = BotModel(session, id: name)
      deletes = 0
      await page.memories.readRecords(page)
      for expected in [true, false, false, true] {
        let result = name.isEmpty
          ? await session.account.memories.forget("old", on: page)
          : await page.memories.forget("old", on: page)
        XCTAssertEqual(result, expected, "Delete attempt \(deletes)")
      }
      XCTAssertEqual(deletes, 4)
      if !name.isEmpty {
        _ = await page.memories.forget("other", on: page)
        XCTAssertEqual(page.memories.error, t("Could not delete memory"))
        offline = false
        await page.memories.readRecords(page)
        XCTAssertNil(page.memories.error)
      }
    }
    let bot = BotModel(session, id: "writer")
    for scenario in ["different ID", "still listed", "denied"] {
      deletes = 2
      offline = true
      denied = scenario == "denied"
      let first = await bot.memories.forget("old", on: bot)
      XCTAssertFalse(first)
      denied = false
      if scenario == "still listed" {
        offline = false
        listed = true
        await bot.memories.readRecords(bot)
      }
      let retry = await bot.memories.forget(scenario == "different ID" ? "other" : "old", on: bot)
      XCTAssertFalse(retry, scenario)
    }
  }

  func testLostDeleteAndStaleList() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var reads = 0
    let deleting = expectation(description: "Delete started")
    var finish: CheckedContinuation<Void, Never>?
    var removed = false
    let started = expectation(description: "Old read started")
    var pause: CheckedContinuation<Void, Never>?
    let rows = (0..<400).map { index in
      [
        "id": String(index), "scope": "user",
        "text": index == 0 ? String(repeating: "abc ", count: 8192) : "Note",
        "createdAt": "2026-03-12T12:00:00Z", "canDelete": index == 0,
      ] as [String: Any]
    }
    let session = Session(
      store: store,
      transport: { request in
        let input =
          try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
        switch request.url?.path {
        case "/rpc/memory/delete":
          XCTAssertEqual(input?["json"]?["id"] as? String, "0")
          await withCheckedContinuation {
            finish = $0
            deleting.fulfill()
          }
          removed = true
          XCTAssertEqual(input?["json"]?["account"] as? Bool, true)
          throw URLError(.timedOut)
        default:
          XCTAssertEqual(input?["json"]?.count, 0)
          reads += 1
          let read = reads
          if read == 1 { throw Failure.server }
          let snapshot = Array(rows.dropFirst(removed ? 1 : 0))
          if read == 3 {
            await withCheckedContinuation {
              pause = $0
              started.fulfill()
            }
          }
          return try JSONSerialization.data(withJSONObject: [
            "json": [["spaceId": "s", "spaceName": "Work", "documents": [],
              "records": snapshot],
              ["spaceId": "empty", "spaceName": "Empty", "records": [], "documents": []]]
          ])
        }
      })
    let page = BotModel(session, id: "")
    let list = session.account.memories
    await list.load(page)
    XCTAssertTrue(list.failed)
    XCTAssertNil(list.groups)
    await list.load(page)
    XCTAssertEqual(list.record("0")?.text.count, 32768)
    XCTAssertEqual(list.groups?.first?.preview, 3)
    XCTAssertEqual(list.groups?.last?.lines.count, 0)
    let stale = Task { await list.load(page) }
    await fulfillment(of: [started], timeout: 3)
    let delete = Task { await list.forget("0", on: page) }
    await fulfillment(of: [deleting], timeout: 3)
    await list.load(BotModel(session, id: ""))
    XCTAssertNil(list.record("0"))
    finish?.resume()
    let deleted = await delete.value
    XCTAssertTrue(deleted)
    pause?.resume()
    await stale.value
    XCTAssertEqual(list.groups?.first?.lines.count, 399)
    XCTAssertEqual(list.groups?.first?.lines.first?.id, "1")
    XCTAssertNil(list.errors["0"])
  }

  func testChangingSpaceDuringReadAndDelete() async throws {
    for duringDelete in [false, true] {
      let store = Vault(service: UUID().uuidString)
      try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
      defer { try? store.clear() }
      var session: Session!
      defer { session = nil }
      var reads = 0
      session = Session(
        store: store, device: UserDefaults(suiteName: store.service)!,
        transport: { request in
          switch request.url?.path {
          case "/rpc/me": return Data(#"{"json":{"userId":"me","spaceId":"s"}}"#.utf8)
          case "/rpc/spaces/list":
            return Data(
              #"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"other","name":"Two","botSections":[],"groups":[],"bots":[]}]}}"#
                .utf8)
          case "/rpc/memory/account":
            XCTAssertNil(request.value(forHTTPHeaderField: "x-tangow-space-id"))
            session.select("other")
            return Data(#"{"json":[{"spaceId":null,"spaceName":null,"records":[],"documents":[]}]}"#.utf8)
          case "/rpc/memory/listRecords":
            reads += 1
            if !duringDelete { session.select("other") }
            return Data(
              #"{"json":[{"id":"record","text":"Private","scope":"bot","createdAt":"2026-03-12T12:00:00Z","canDelete":true}]}"#
                .utf8)
          case "/rpc/memory/delete":
            session.select("other")
            throw URLError(.timedOut)
          default: throw Failure.server
          }
        })
      await session.refresh()
      let page = BotModel(session, id: "shared")
      await page.memories.readRecords(page)
      if duringDelete {
        XCTAssertTrue(page.locked)
        await page.memories.forget("record", on: page)
        XCTAssertEqual(page.memories.records?.first?.id, "record")
      } else {
        XCTAssertNil(page.memories.records)
        XCTAssertFalse(page.memories.failed)
      }
      XCTAssertEqual(session.selected, "other")
      if duringDelete {
        session.select("s")
        let personal = BotModel(session, id: "")
        let list = session.account.memories
        await list.load(personal)
        XCTAssertEqual(session.selected, "other")
        XCTAssertEqual(list.groups?.count, 1)
        await session.logout(revoke: false)
        XCTAssertFalse(personal.current)
        XCTAssertNil(session.account.memories.groups)
      }
      XCTAssertEqual(reads, 1)
      XCTAssertNil(page.memories.error)
    }
  }

  func testMissingMemoryRoute() async throws {
    let site = try await Site()
    defer { site.stop() }
    for path in ["rpc/memory/account", "rpc/memory/save"] {
      for (status, type, missing) in [
        (404, "text/plain; charset=utf-8", true), (404, "application/json", false),
        (500, "text/plain", false),
      ] {
        let body = type == "application/json" ? #"{"json":{"message":"Gone"}}"# : "Missing"
        site.pages["/" + path] = "\(status) Error\r\nContent-Type: \(type)\r\nContent-Length: \(body.utf8.count)\r\n\r\n\(body)"
        do {
          _ = try await HTTP.send(post(try origin(site.address), path, body: Data()))
          XCTFail()
        } catch Failure.missingRoute { XCTAssertTrue(missing) }
        catch Failure.rejected, Failure.server { XCTAssertFalse(missing) }
      }
    }
  }

  func testRefreshAndRefusedDelete() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var offline = false
    var gone = false
    var old = false
    var missing = false
    var writes = 0
    var saved = "Notes"
    var unreadable = false
    let session = Session(
      store: store, device: UserDefaults(suiteName: store.service)!,
      transport: { request in
        if offline { throw Failure.server }
        switch request.url?.path {
        case "/rpc/me": return Data(#"{"json":{"userId":"me","spaceId":"s"}}"#.utf8)
        case "/rpc/memory/account": throw Failure.missingRoute
        case "/rpc/spaces/list":
          return Data(#"{"json":{"current":{"id":"s","name":"Work","groups":[],"bots":[]},"spaces":[{"id":"s","name":"Work","botSections":[]},{"id":"other","name":"Two","botSections":[],"groups":[],"bots":[]}]}}"#.utf8)
        case "/rpc/models/routing", "/rpc/preferences/update":
          let input = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
          if request.url?.path == "/rpc/models/routing" || input?["json"]?["memoryModel"] != nil {
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "other")
          }
          return Data(#"{"json":{}}"#.utf8)
        case "/rpc/memory/update":
          XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "s")
          let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
          saved = try XCTUnwrap(body?["json"]?["content"] as? String)
          writes += 1
          unreadable = writes == 2
          throw URLError(writes == 1 ? .timedOut : .networkConnectionLost)
        case "/rpc/memory/list":
          if unreadable { throw Failure.server }
          XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "s")
          return Data(
            #"{"json":[{"id":"doc","path":"Draft","scope":"user","revision":2,"content":"\#(saved)","updatedAt":"2026-01-01T00:00:00Z"}]}"#
              .utf8)
        case "/rpc/memory/delete":
          XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "s")
          offline = true
          throw Failure.rejected("Refused")
        default:
          if old { throw Failure.missingRoute }
          if missing { throw Failure.server }
          if gone { return Data(#"{"json":[]}"#.utf8) }
          return Data(
            #"{"json":[{"id":"a","text":"Note","scope":"user","createdAt":"2026-01-01T00:00:00Z","canDelete":true}]}"#
              .utf8)
        }
      })
    await session.refresh()
    let page = BotModel(session, id: "")
    let list = session.account.memories
    await list.load(page)
    session.select("other")
    XCTAssertEqual(session.selected, "other")
    let services = Services(session, accountOnly: true)
    _ = try await services.raw("models/routing")
    _ = try await services.raw("preferences/update", ["memoryModel": ""])
    let doc = try XCTUnwrap(list.groups?.last?.lines.first?.note)
    let save = NoteSave()
    try await save.save(doc, "First", on: page)
    do {
      try await save.save(doc, "Second", on: page)
      XCTFail()
    } catch is URLError {}
    unreadable = false
    try await save.save(doc, "Second", on: page)
    XCTAssertEqual(writes, 2)
    await list.forget("a", on: page)
    XCTAssertEqual(list.errors["a"], "Refused")
    XCTAssertTrue(list.failed)
    XCTAssertEqual(list.record("a")?.id, "a")
    XCTAssertEqual(list.groups?.last?.lines.first?.note?.id, "doc")
    session.select("s")
    offline = false
    gone = true
    await list.load(page)
    XCTAssertNil(list.record("a"))
    XCTAssertNil(list.errors["a"])
    missing = true
    await list.load(page)
    XCTAssertTrue(list.failed)
    old = true
    await list.load(page)
    XCTAssertFalse(list.failed)
    XCTAssertEqual(list.groups?.last?.spaceName, "Work")
    XCTAssertEqual(list.groups?.last?.lines.first?.note?.path, "Draft")
  }
}

extension MemoryTests {
  func testNight() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var me = #"{"json":{}}"#
    var refuse = true
    var offline = false
    let session = Session(store: store, transport: { request in
      if request.url?.path == "/rpc/me" {
        if offline { throw Failure.server }
        return Data(me.utf8)
      }
      XCTAssertEqual(request.url?.path, "/rpc/preferences/update")
      let input = try JSONDecoder().decode([String: [String: Bool]].self, from: request.httpBody!)
      XCTAssertEqual(input["json"], ["dreamOn": true])
      if refuse { throw Failure.rejected("Disabled") }
      me = #"{"json":{"dreamOn":true,"nightStartedAt":"2026-03-16T02:00:00Z"}}"#
      throw URLError(.networkConnectionLost)
    })
    let page = BotModel(session, id: "")
    let review = session.account.memories.night
    await review.read(page)
    XCTAssertNil(review.status?.enabled)
    me = #"{"json":{"dreamOn":false}}"#
    await review.read(page)
    try? await review.save(page, .toggle(true))
    XCTAssertEqual(review.error, "Disabled")
    XCTAssertEqual(review.status?.enabled, false)
    refuse = false
    offline = true
    try? await review.save(page, .toggle(true))
    XCTAssertNil(review.status)
    offline = false
    me = #"{"json":{"dreamOn":false}}"#
    await review.read(page)
    try await review.save(page, .toggle(true))
    XCTAssertTrue(review.status?.running == true)
    XCTAssertNil(review.error)
    offline = true
    await review.read(page)
    XCTAssertTrue(review.status?.running == true)
    offline = false
    me = #"{"json":{"dreamOn":true,"nightEndedAt":"2026-03-16T23:12:00Z","timezone":"Europe/Paris"}}"#
    await review.read(page)
    XCTAssertTrue(review.status?.date?.contains("17") == true)
    XCTAssertTrue(review.status?.date?.contains("00:12") == true)
    await session.logout(revoke: false)
    XCTAssertNil(session.account.memories.night.status)
  }

  func testRestore() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var owner = true
    var archived = false
    var modern = false
    var removedReads = 0
    var removedElsewhere = false
    var writes = 0
    let long = String(repeating: "abc ", count: 8192)
    var switchSpace: (() -> Void)?
    let session = Session(store: store, device: UserDefaults(suiteName: store.service)!, transport: { request in
      let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
      switch request.url?.path {
      case "/rpc/me":
        return Data((modern ? #"{"json":{"userId":"me","spaceId":"s","dreamOn":false}}"# :
          #"{"json":{"userId":"me","spaceId":"s"}}"#).utf8)
      case "/rpc/spaces/list":
        return Data(#"{"json":{"current":{"id":"s","groups":[],"bots":[]},"spaces":[{"id":"s","name":"One","botSections":[]},{"id":"other","name":"Two","botSections":[],"groups":[],"bots":[]}]}}"#.utf8)
      case "/rpc/bots/get":
        return Data(#"{"json":{"name":"Writer","isOwner":\#(owner),"archivedAt":\#(archived ? "1" : "null")}}"#.utf8)
      case "/rpc/memory/listRecords":
        XCTAssertEqual(body?["json"]?["botId"] as? String, "writer")
        if body?["json"]?["removed"] as? Bool == true {
          switchSpace?()
          removedReads += 1
          if removedReads == 1 { throw Failure.server }
          if writes >= 2 && !removedElsewhere { return Data(#"{"json":[]}"#.utf8) }
          return Data(#"{"json":[{"id":"old","text":"\#(long)","scope":"bot","endedAt":"2026-03-16T02:12:00Z"}]}"#.utf8)
        }
        let id = writes >= 2 ? "old" : "active"
        return Data(#"{"json":[{"id":"\#(id)","text":"Note","scope":"bot","createdAt":"2026-03-12T12:00:00Z","canDelete":true}]}"#.utf8)
      case "/rpc/memory/restore":
        XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "s")
        XCTAssertEqual(body?["json"] as? [String: String], ["id": "old"])
        writes += 1
        if writes == 1 { throw Failure.rejected("Refused") }
        if removedElsewhere {
          removedElsewhere = false
          throw Failure.rejected("Gone")
        }
        throw URLError(.networkConnectionLost)
      default: throw Failure.server
      }
    })
    await session.refresh()
    let page = BotModel(session, id: "writer")
    let list = page.memories.removed
    await page.read()
    await page.readViewer()
    await list.load(page)
    owner = false
    modern = true
    await page.readViewer()
    await page.read()
    await list.load(page)
    XCTAssertEqual(removedReads, 0)
    owner = true
    archived = true
    await page.read()
    await list.load(page)
    XCTAssertEqual(removedReads, 0)
    archived = false
    await page.read()
    await list.load(page)
    await page.memories.readRecords(page)
    XCTAssertTrue(list.failed)
    XCTAssertEqual(page.memories.records?.first?.id, "active")
    await list.load(page)
    XCTAssertEqual(list.rows.first?.text, long)
    await list.restore("old", on: page)
    XCTAssertEqual(list.errors["old"], "Refused")
    await list.restore("old", on: page)
    XCTAssertTrue(list.rows.isEmpty)
    XCTAssertTrue(list.errors.isEmpty)
    XCTAssertEqual(page.memories.records?.first?.id, "old")
    await list.restore("old", on: page)
    XCTAssertEqual(writes, 2)
    removedElsewhere = true
    await list.load(page)
    await list.restore("old", on: page)
    XCTAssertEqual(writes, 3)
    XCTAssertTrue(list.errors.isEmpty)
    XCTAssertTrue(list.rows.isEmpty)
    removedElsewhere = true
    await list.load(page)
    switchSpace = { [weak session] in session?.select("other") }
    removedElsewhere = false
    await list.load(page)
    XCTAssertFalse(page.current)
    XCTAssertFalse(list.failed)
    XCTAssertEqual(list.rows.first?.id, "old")
    await list.restore("old", on: page)
    XCTAssertEqual(writes, 3)
  }
}

extension MemoryTests {
  func testOfflineNightChanges() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var failure: URLError.Code?
    var writes = 0
    let session = Session(store: store, transport: { request in
      if request.url?.path == "/rpc/preferences/update" { writes += 1 }
      if let failure { throw URLError(failure) }
      return Data(#"{"json":{"dreamOn":true,"nightFailed":true}}"#.utf8)
    })
    let page = BotModel(session, id: "")
    let review = session.account.memories.night
    await review.read(page)
    failure = .notConnectedToInternet
    try? await review.save(page, .toggle(false))
    XCTAssertEqual(review.status?.enabled, true)
    XCTAssertNotNil(review.error)
    failure = nil
    await review.read(page)
    failure = .networkConnectionLost
    try? await review.save(page, .model("demo::small"))
    XCTAssertNil(review.status)
    XCTAssertNil(review.pending)
    XCTAssertNil(review.error)
    failure = nil
    try await review.save(page, .model(""))
    XCTAssertEqual(writes, 3)
    XCTAssertTrue(review.status?.failed == true)
  }

  func testNightOverlappingReads() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    let reading = expectation(description: "Previous status in flight")
    let writing = expectation(description: "Switch in flight")
    var read, write: CheckedContinuation<Void, Never>?
    var reads = 0
    let session = Session(store: store, transport: { request in
      if request.url?.path == "/rpc/me" {
        reads += 1
        if reads == 2 { await withCheckedContinuation { read = $0; reading.fulfill() } }
        return Data(#"{"json":{"dreamOn":false}}"#.utf8)
      }
      await withCheckedContinuation { write = $0; writing.fulfill() }
      return Data(#"{"json":{"dreamOn":true}}"#.utf8)
    })
    let page = BotModel(session, id: "")
    let review = session.account.memories.night
    await review.read(page)
    let stale = Task { await review.read(page) }
    await fulfillment(of: [reading], timeout: 3)
    let save = Task { try await review.save(page, .toggle(true)) }
    await fulfillment(of: [writing], timeout: 3)
    await review.read(page)
    XCTAssertEqual(reads, 2)
    write?.resume()
    try await save.value
    read?.resume()
    await stale.value
    XCTAssertEqual(review.status?.enabled, true)
  }

  func testRestoreOverlappingReads() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    let reading = expectation(description: "Previous list in flight")
    let writing = expectation(description: "Restore in flight")
    var read, write: CheckedContinuation<Void, Never>?
    var reads = 0
    let session = Session(store: store, transport: { request in
      switch request.url?.path {
      case "/rpc/me": return Data(#"{"json":{"dreamOn":true}}"#.utf8)
      case "/rpc/bots/get": return Data(#"{"json":{"name":"Writer","isOwner":true}}"#.utf8)
      case "/rpc/memory/restore":
        await withCheckedContinuation { write = $0; writing.fulfill() }
        return Data(#"{"json":{"ok":true}}"#.utf8)
      default:
        let input = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
        guard input?["json"]?["removed"] as? Bool == true else { return Data(#"{"json":[]}"#.utf8) }
        reads += 1
        if reads == 2 { await withCheckedContinuation { read = $0; reading.fulfill() } }
        return Data(#"{"json":[{"id":"old","text":"Note","scope":"bot","endedAt":"2026-03-16T02:12:00Z"}]}"#.utf8)
      }
    })
    let page = BotModel(session, id: "writer")
    await page.read()
    await page.readViewer()
    let list = page.memories.removed
    await list.load(page)
    let stale = Task { await list.load(page) }
    await fulfillment(of: [reading], timeout: 3)
    let save = Task { await list.restore("old", on: page) }
    await fulfillment(of: [writing], timeout: 3)
    await list.load(page)
    XCTAssertEqual(reads, 2)
    write?.resume()
    await save.value
    XCTAssertTrue(list.rows.isEmpty)
    read?.resume()
    await stale.value
    XCTAssertTrue(list.rows.isEmpty)
  }
}

extension MemoryTests {
  func testAppOrigin() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    let session = Session(store: store, transport: { _ in
      Data(#"{"json":[{"id":"row","text":"Brief","scope":"bot","createdAt":"2026-03-12T12:00:00Z","canDelete":true,"apps":["Calendar","Mail","Calendar"]}]}"#.utf8)
    })
    let rows: [MemoryRecord] = try await BotModel(session, id: "writer").rpc("memory/listRecords")
    XCTAssertEqual(rows.first?.origin, "Calendar, Mail")
  }

  func testOlderNightRoutes() async throws {
    let site = try await Site()
    defer { site.stop() }
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin(site.address), token: "fake"))
    defer { try? store.clear() }
    let session = Session(store: store)
    let page = BotModel(session, id: "")
    let night = session.account.memories.night
    for route in ["nightApps", "observations"] {
      site.pages["/rpc/memory/" + route] = "404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: 0\r\n\r\n"
    }
    await night.apps.load(page)
    await night.findings.load(page)
    XCTAssertFalse(night.apps.failed)
    XCTAssertFalse(night.findings.failed)
    XCTAssertEqual(site.asked.count, 2)
  }

  func testNightApps() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var enabled = true
    var refuse = true
    var reads = 0
    weak var apps: NightRows<NightSpace>?
    var offline = false
    var resume: CheckedContinuation<Void, Never>?
    let started = expectation(description: "Saving")
    let session = Session(store: store, transport: { request in
      XCTAssertNil(request.value(forHTTPHeaderField: "x-tangow-space-id"))
      switch request.url?.path {
      case "/rpc/memory/nightApps":
        reads += 1
        if !refuse && !offline && !enabled && apps?.saving == true {
          XCTAssertEqual(apps?.rows.first?.apps.first?.nightRead, false)
        }
        if offline { throw URLError(.notConnectedToInternet) }
        return Data(#"{"json":[{"id":"a","kind":"mcp","spaceId":"s","space":"Home","name":"Mail","nightRead":\#(enabled)}]}"#.utf8)
      case "/rpc/memory/setNightRead":
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: Any]]
        XCTAssertEqual(body?["json"]?["id"] as? String, "a")
        XCTAssertEqual(body?["json"]?["kind"] as? String, "mcp")
        if refuse { throw Failure.rejected("Disabled") }
        if !offline { await withCheckedContinuation { resume = $0; started.fulfill() } }
        if offline { throw URLError(.networkConnectionLost) }
        enabled = try XCTUnwrap(body?["json"]?["nightRead"] as? Bool)
        throw URLError(.networkConnectionLost)
      case "/rpc/memory/observations":
        if refuse { throw Failure.server }
        return Data((enabled ? #"{"json":[{"id":"f","text":"Brief","apps":["Mail"],"firstSeenAt":"2026-03-12T12:00:00Z"}]}"# : #"{"json":[]}"#).utf8)
      default: throw Failure.server
      }
    })
    let page = BotModel(session, id: "")
    let night = session.account.memories.night
    let list = night.apps
    apps = list
    await night.findings.load(page)
    XCTAssertTrue(night.findings.failed)
    await list.load(page)
    let app = try XCTUnwrap(list.rows.first?.apps.first)
    await list.toggle(app, on: page, to: false)
    XCTAssertEqual(list.error?.message, "Disabled")
    XCTAssertEqual(list.rows.first?.apps.first?.nightRead, true)
    XCTAssertEqual(reads, 1)
    refuse = false
    let save = Task { await list.toggle(app, on: page, to: false) }
    await fulfillment(of: [started], timeout: 3)
    await list.load(BotModel(session, id: ""))
    XCTAssertEqual(list.rows.first?.apps.first?.nightRead, false)
    await night.findings.load(page)
    XCTAssertEqual(night.findings.rows.count, 1)
    resume?.resume()
    await save.value
    XCTAssertTrue(night.findings.rows.isEmpty)
    XCTAssertNil(list.error)
    XCTAssertEqual(list.rows.first?.apps.first?.nightRead, false)
    offline = true
    await list.toggle(app, on: page, to: true)
    XCTAssertTrue(list.failed)
    XCTAssertTrue(list.rows.isEmpty)
    offline = false
    await list.load(page)
    XCTAssertEqual(list.error?.message, t("Could not save"))
    enabled = true
    await list.load(page)
    XCTAssertNil(list.error)
    await session.logout(revoke: false)
    XCTAssertTrue(session.account.memories.night.apps.rows.isEmpty)
  }

  func testFindings() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var offline = false
    var reads = 0
    var lost = false
    var about = 0
    var stillListed = false
    var ids = ["first", "second"]
    let session = Session(store: store, transport: { request in
      switch request.url?.path {
      case "/rpc/memory/observations":
        reads += 1
        if offline { throw Failure.server }
        return try JSONSerialization.data(withJSONObject: ["json": ids.map {
          ["id": $0, "text": "Brief", "apps": ["Mail", "Mail"], "firstSeenAt": "2026-03-12T12:00:00Z"] as [String: Any]
        }])
      case "/rpc/memory/dismissObservation", "/rpc/memory/promoteObservation":
        let body = try JSONDecoder().decode([String: [String: String]].self, from: request.httpBody!)
        let id = try XCTUnwrap(body["json"]?["id"])
        XCTAssertEqual(request.url?.lastPathComponent, id == "first" ? "promoteObservation" : "dismissObservation")
        if offline { throw URLError(.notConnectedToInternet) }
        if lost { offline = true; throw URLError(.networkConnectionLost) }
        if !stillListed { ids.removeAll { $0 == id } }
        if request.url?.lastPathComponent == "dismissObservation" { throw Failure.rejected("Resource not found") }
        return Data(#"{"json":{"ok":true}}"#.utf8)
      case "/rpc/memory/account":
        about += 1
        XCTAssertFalse(ids.contains("first"))
        return Data(#"{"json":[{"spaceId":null,"spaceName":null,"documents":[],"records":[{"id":"saved","scope":"user","text":"Brief","apps":["Mail"],"canDelete":true,"createdAt":"2026-03-12T12:00:00Z"}]}]}"#.utf8)
      default: throw Failure.server
      }
    })
    let page = BotModel(session, id: "")
    let memory = session.account.memories
    let list = memory.night.findings
    await memory.night.apps.load(page)
    XCTAssertTrue(memory.night.apps.failed)
    await list.load(page)
    offline = true
    await list.load(page)
    XCTAssertTrue(list.failed)
    XCTAssertEqual(list.rows.first?.names, "Mail")
    await list.resolve("first", save: true, on: page)
    XCTAssertEqual(list.error?.message, t("Could not save"))
    XCTAssertEqual(reads, 2)
    offline = false
    await list.resolve("first", save: true, on: page)
    XCTAssertEqual(memory.record("saved")?.origin, "Mail")
    XCTAssertNil(memory.record("saved")?.source)
    XCTAssertEqual(list.rows.map(\.id), ["second"])
    lost = true
    await list.resolve("second", save: false, on: page)
    XCTAssertTrue(list.failed)
    offline = false
    await list.load(page)
    XCTAssertEqual(list.error?.message, t("Could not delete memory"))
    ids = []
    await list.load(page)
    XCTAssertEqual(about, 2)
    XCTAssertNil(list.error)
    ids = ["second"]
    lost = false
    await list.load(page)
    stillListed = true
    await list.resolve("second", save: false, on: page)
    XCTAssertEqual(list.error?.message, t("Could not delete memory"))
    stillListed = false
    await list.resolve("second", save: false, on: page)
    XCTAssertTrue(list.rows.isEmpty)
    XCTAssertNil(list.error)
  }

  func testLateNightReads() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var pause: CheckedContinuation<Void, Never>?
    var blocked: XCTestExpectation?
    let session = Session(store: store, transport: { request in
      switch request.url?.lastPathComponent {
      case "nightApps", "observations":
        if let started = blocked {
          blocked = nil
          await withCheckedContinuation { pause = $0; started.fulfill() }
        }
        if request.url?.lastPathComponent == "nightApps" {
          return Data(#"{"json":[{"id":"a","kind":"mcp","spaceId":"s","space":"Home","name":"Mail","nightRead":true}]}"#.utf8)
        }
        return Data(#"{"json":[{"id":"f","text":"Brief","apps":["Mail"],"firstSeenAt":"2026-03-12T12:00:00Z"}]}"#.utf8)
      case "setNightRead", "dismissObservation": return Data(#"{"json":{"ok":true}}"#.utf8)
      default: throw Failure.server
      }
    })
    let page = BotModel(session, id: "")
    let night = session.account.memories.night
    for apps in [true, false] {
      func load() async {
        if apps { await night.apps.load(page) } else { await night.findings.load(page) }
      }
      await load()
      let started = expectation(description: "Old snapshot")
      blocked = started
      let stale = Task { await load() }
      await fulfillment(of: [started], timeout: 3)
      if apps {
        let app = try XCTUnwrap(night.apps.rows.first?.apps.first)
        await night.apps.toggle(app, on: page, to: false)
      } else {
        await night.findings.resolve("f", save: false, on: page)
      }
      pause?.resume()
      await stale.value
      XCTAssertEqual(night.apps.rows.first?.apps.first?.nightRead, false)
      if !apps { XCTAssertTrue(night.findings.rows.isEmpty) }
    }
  }
}
