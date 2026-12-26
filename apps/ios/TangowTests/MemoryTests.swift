import XCTest

@testable import Tangow

@MainActor final class MemoryTests: XCTestCase {
  func testLostDeleteAndStaleList() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var reads = 0
    var writes = 0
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
          try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: [String: String]]
        switch request.url?.path {
        case "/rpc/memory/list":
          XCTAssertEqual(input?["json"], ["scope": "user"])
          return Data(
            #"{"json":[{"id":"doc","path":"Draft","scope":"user","revision":2,"content":"Notes","updatedAt":"2026-01-01T00:00:00Z"}]}"#
              .utf8)
        case "/rpc/memory/delete":
          writes += 1
          XCTAssertEqual(input?["json"], ["id": "0"])
          throw URLError(.timedOut)
        default:
          XCTAssertEqual(input?["json"], [:])
          reads += 1
          let read = reads
          if read == 1 { throw Failure.server }
          if read == 3 {
            await withCheckedContinuation {
              pause = $0
              started.fulfill()
            }
          }
          return try JSONSerialization.data(withJSONObject: [
            "json": Array(rows.dropFirst(read > 3 ? 1 : 0))
          ])
        }
      })
    let page = BotModel(session, id: "")
    let list = page.memories
    await list.load(page)
    XCTAssertTrue(list.failed)
    XCTAssertEqual(list.notes?.first?.path, "Draft")
    await list.readRecords(page)
    XCTAssertEqual(list.records?.first?.text.count, 32768)
    let stale = Task { await list.readRecords(page) }
    await fulfillment(of: [started], timeout: 3)
    await list.forget("0", on: page)
    pause?.resume()
    await stale.value
    XCTAssertEqual(writes, 1)
    XCTAssertEqual(list.records?.count, 399)
    XCTAssertEqual(list.records?.first?.id, "1")
    XCTAssertNil(list.error)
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
      XCTAssertEqual(reads, 1)
      XCTAssertNil(page.memories.error)
    }
  }

  func testRefreshAndRefusedDelete() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("example.invalid"), token: "fake"))
    defer { try? store.clear() }
    var offline = false
    var gone = false
    let session = Session(
      store: store,
      transport: { request in
        if offline { throw Failure.server }
        switch request.url?.path {
        case "/rpc/memory/list":
          return Data(
            #"{"json":[{"id":"doc","path":"Draft","scope":"user","revision":2,"content":"Notes","updatedAt":"2026-01-01T00:00:00Z"}]}"#
              .utf8)
        case "/rpc/memory/delete": throw Failure.rejected("Refused")
        default:
          if gone { return Data(#"{"json":[]}"#.utf8) }
          return Data(
            #"{"json":[{"id":"a","text":"Note","scope":"user","createdAt":"2026-01-01T00:00:00Z","canDelete":true}]}"#
              .utf8)
        }
      })
    let page = BotModel(session, id: "")
    let list = page.memories
    await list.load(page)
    await list.forget("a", on: page)
    XCTAssertEqual(list.error, "Refused")
    offline = true
    await list.load(page)
    XCTAssertEqual(list.records?.first?.id, "a")
    XCTAssertEqual(list.notes?.first?.id, "doc")
    offline = false
    gone = true
    await list.load(page)
    XCTAssertNil(list.error)
  }
}
