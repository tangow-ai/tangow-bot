import XCTest

@testable import Tangow

@MainActor final class SearchTests: XCTestCase {
  let store = Vault(service: UUID().uuidString)

  func signed(_ send: @escaping (URLRequest) async throws -> Data) throws -> Session {
    try store.save(Credential(origin: try origin("127.0.0.1"), token: "fixture"))
    return Session(
      store: store,
      transport: { request in
        switch request.url?.path {
        case "/rpc/me": return Data(self.profile.utf8)
        case "/rpc/spaces/list": return Data(self.spaces.utf8)
        case "/rpc/preferences/update": return Data(#"{"json":{}}"#.utf8)
        default: return try await send(request)
        }
      })
  }

  func testExpiredSearch() async throws {
    let session = try signed { request in
      XCTAssertEqual(request.url?.path, "/rpc/search/query")
      throw Failure.unauthorized
    }
    session.search.edit("expired", in: session)
    await session.search.task?.value
    XCTAssertFalse(session.signedIn)
    XCTAssertEqual(session.search.query, "")
    XCTAssertNil(try store.load())
  }
  var profile: String { Sample.json(["json": ["name": "Sam Lee", "spaceId": "home", "primaryBotId": "s"]]) }
  var spaces: String {
    let bots =
      [
        ["id": "b", "name": "Writer", "preview": ""],
        ["id": "s", "name": "Planner", "preview": "", "isOwner": false],
      ] as [[String: Any]]
    return Sample.json([
      "json": [
        "current": ["id": "home", "bots": bots, "groups": [Sample.group()]], "spaces": [["id": "home", "name": "Personal", "botSections": []]],
      ]
    ])
  }

  func testDestinations() async throws {
    let engine = Engine()
    _ = try await engine.inbox(spaces, me: profile)
    let hits = [
      "conversation", "message", "file", "link", "routine", "routine", "message", "message",
      "future",
    ].enumerated().map { i, kind in
      [
        i == 7 ? "groupId" : "botId": ["b", "b", "b", "b", "b", "s", "other", "g", "b"][i],
        "kind": kind, "routineId": "r",
        "title": "Title \(i)", "snippet": "Excerpt",
      ]
    }
    let rows = try await engine.results(Sample.json(["json": ["hits": hits]]))
    XCTAssertEqual(
      rows.map(\.title), ["Title 0", "Title 1", "Title 2", "Title 3", "Title 4", "Title 5", "Title 6", "Title 7"])
    XCTAssertEqual(
      rows.map(\.kind), ["conversation", "message", "file", "link", "routine", "routine", "message", "message"])
    XCTAssertEqual(rows[4].routineId, "r")
    XCTAssertNil(rows[5].routineId)
    XCTAssertEqual(rows[5].chat.name, "Planner")
    let group = try XCTUnwrap(rows.last).chat
    XCTAssertEqual([group.id, group.name], ["g", "Launch"])
    XCTAssertTrue(group.isGroup)
    let gone = ["groupId": "left", "kind": "message", "title": "Left", "snippet": ""]
    let left = try await engine.results(Sample.json(["json": ["hits": [gone]]]))
    XCTAssertEqual(left.first?.chat.name, "Left")
    XCTAssertEqual(left.first?.chat.isGroup, true)
    XCTAssertEqual(rows[6].chat.id, "other")
    XCTAssertEqual(rows.first?.snippet, "Excerpt")
  }

  func testQueries() async throws {
    defer { try? store.clear() }
    var sent = [String]()
    let delay: (Duration) async throws -> Void = { XCTAssertEqual($0, .milliseconds(200)) }
    let started = expectation(description: "First request")
    var resume: CheckedContinuation<Void, Never>?
    let session = try signed { request in
      XCTAssertEqual(request.url?.path, "/rpc/search/query")
      let body = try JSONDecoder().decode(
        [String: [String: String]].self, from: try XCTUnwrap(request.httpBody))
      let q = try XCTUnwrap(body["json"]?["q"])
      sent.append(q)
      if q == "old" {
        await withCheckedContinuation {
          resume = $0
          started.fulfill()
        }
      }
      return Data(
        Sample.json([
          "json": ["hits": [["kind": "message", "botId": "b", "title": q, "snippet": "match"]]]
        ]).utf8)
    }
    let search = session.search
    search.edit("o", in: session)
    search.edit(" old ", in: session, sleep: delay)
    let old = search.task
    await fulfillment(of: [started], timeout: 3)
    search.edit("new", in: session, sleep: delay)
    await search.task?.value
    resume?.resume()
    await old?.value
    XCTAssertEqual(search.rows.first?.title, "new")
    search.edit("later", in: session)
    XCTAssertEqual(search.rows.first?.title, "new")
    search.edit("  ", in: session)
    await search.task?.value
    XCTAssertTrue(search.rows.isEmpty)
    XCTAssertEqual(sent, ["old", "new"])
  }
}

extension SearchTests {
  func testSharedRefresh() async throws {
    defer { try? store.clear() }
    try store.save(Credential(origin: try origin("127.0.0.1"), token: "fixture"))
    var reads = 0
    var release: CheckedContinuation<Void, Never>?
    let started = expectation(description: "Loading inbox")
    let session = Session(
      store: store,
      transport: { request in
        switch request.url?.path {
        case "/rpc/me":
          reads += 1
          if reads == 1 {
            await withCheckedContinuation {
              release = $0
              started.fulfill()
            }
          }
          return Data(self.profile.utf8)
        case "/rpc/spaces/list": return Data(self.spaces.utf8)
        default: return Data(#"{"json":{"hits":[]}}"#.utf8)
        }
      })
    let first = Task { await session.refresh() }
    await fulfillment(of: [started], timeout: 3)
    let again = Task { await session.refresh(again: true) }
    let entered = expectation(description: "Search started")
    session.search.edit("early", in: session) { _ in entered.fulfill() }
    await fulfillment(of: [entered], timeout: 3)
    release?.resume()
    await first.value
    await again.value
    await session.search.task?.value
    XCTAssertFalse(session.search.failed)
    XCTAssertEqual(reads, 2)
  }

  func testRefreshAcrossPeople() async throws {
    defer { try? store.clear() }
    try store.save(Credential(origin: try origin("127.0.0.1"), token: "first"))
    var held: [CheckedContinuation<Void, Never>] = []
    var reads = 0
    let asked = [expectation(description: "First read"), expectation(description: "Second read")]
    let session = Session(
      store: store,
      transport: { request in
        switch request.url?.path {
        case "/rpc/me":
          reads += 1
          let read = reads
          if read <= 2 {
            await withCheckedContinuation {
              held.append($0)
              asked[read - 1].fulfill()
            }
          }
          if read == 1 { throw Failure.unauthorized }
          return Data(self.profile.utf8)
        case "/rpc/spaces/list": return Data(self.spaces.utf8)
        default: return Data(#"{"token":"next"}"#.utf8)
        }
      })
    let old = Task { await session.refresh() }
    await fulfillment(of: [asked[0]], timeout: 3)
    await session.logout(revoke: false)
    await session.login(server: "127.0.0.1", email: "a", password: "b")
    // The next person's read does not wait for the one left behind.
    let next = Task { await session.refresh() }
    await fulfillment(of: [asked[1]], timeout: 3)
    // A late refusal neither signs them out nor frees the place of their read.
    held.first?.resume()
    await old.value
    XCTAssertTrue(session.signedIn)
    let joined = Task { await session.refresh() }
    await Task.yield()
    held.last?.resume()
    await next.value
    await joined.value
    XCTAssertNotNil(session.sections)
    XCTAssertEqual(reads, 2)
  }

  func testFailedInbox() async throws {
    defer { try? store.clear() }
    try store.save(Credential(origin: try origin("127.0.0.1"), token: "fixture"))
    let session = Session(
      store: store,
      transport: { request in
        XCTAssertEqual(request.url?.path, "/rpc/me")
        throw Failure.server
      })
    session.search.edit("early", in: session)
    await session.search.task?.value
    XCTAssertTrue(session.search.failed)
  }

  func testIdentity() async throws {
    let engine = Engine()
    _ = try await engine.inbox(spaces, me: profile)
    func results(_ ids: [String]) async throws -> [Match] {
      let hits = ids.map {
        ["kind": "message", "messageId": $0, "botId": "b", "title": "Match", "snippet": "same"]
      }
      return try await engine.results(Sample.json(["json": ["hits": hits]]))
    }
    let before = try await results(["a", "b"])
    let after = try await results(["b"])
    XCTAssertNotEqual(before.first?.id, before.last?.id)
    XCTAssertEqual(before.last?.id, after.first?.id)
  }
}

extension SearchTests {
  func testFailureRecovery() async throws {
    defer { try? store.clear() }
    var offline = false
    let session = try signed { _ in
      if offline { throw Failure.server }
      return Data(
        #"{"json":{"hits":[{"kind":"conversation","botId":"b","title":"Writer","snippet":"Draft"}]}}"#
          .utf8)
    }
    let search = session.search
    func run(_ query: String) async {
      search.edit(query, in: session) { _ in }
      await search.task?.value
    }
    await run("w")
    XCTAssertEqual(search.rows.count, 1)
    offline = true
    await run("wr")
    XCTAssertTrue(search.failed)
    XCTAssertTrue(search.rows.isEmpty)
    offline = false
    await run("wr")
    XCTAssertFalse(search.failed)
    XCTAssertEqual(search.rows.count, 1)
    search.edit("cancel", in: session)
    let cancelled = search.task
    search.edit("", in: session)
    await cancelled?.value
    XCTAssertFalse(search.failed)
    XCTAssertFalse(search.loading)
  }
}
