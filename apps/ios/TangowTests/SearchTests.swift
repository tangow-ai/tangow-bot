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
  var profile: String { Sample.json(["json": ["spaceId": "home", "primaryBotId": "s"]]) }
  var spaces: String {
    let bots =
      [
        ["id": "b", "name": "Writer", "preview": ""],
        ["id": "s", "name": "Planner", "preview": "", "isOwner": false],
      ] as [[String: Any]]
    return Sample.json([
      "json": [
        "current": ["id": "home", "bots": bots], "spaces": [["id": "home", "botSections": []]],
      ]
    ])
  }

  func testDestinations() async throws {
    let engine = Engine()
    _ = try await engine.inbox(spaces, me: profile)
    let hits = [
      "conversation", "message", "file", "link", "routine", "routine", "message", "message",
    ].enumerated().map { i, kind in
      [
        i == 7 ? "groupId" : "botId": ["b", "b", "b", "b", "b", "s", "other", "g"][i], "kind": kind,
        "title": "Title \(i)", "snippet": "Excerpt",
      ]
    }
    let rows = try await engine.results(Sample.json(["json": ["hits": hits]]))
    XCTAssertEqual(rows.map(\.title), ["Title 0", "Title 1", "Title 2", "Title 3", "Title 5"])
    XCTAssertEqual(rows.map(\.kind), ["conversation", "message", "file", "link", "routine"])
    XCTAssertEqual(rows.last?.chat.name, "Planner")
    XCTAssertEqual(rows.first?.snippet, "Excerpt")
  }

  func testQueries() async throws {
    defer { try? store.clear() }
    var sent = [String]()
    var edited = ContinuousClock.now
    let started = expectation(description: "First request")
    var resume: CheckedContinuation<Void, Never>?
    let session = try signed { request in
      XCTAssertEqual(request.url?.path, "/rpc/search/query")
      let body = try JSONDecoder().decode(
        [String: [String: String]].self, from: try XCTUnwrap(request.httpBody))
      let q = try XCTUnwrap(body["json"]?["q"])
      XCTAssertGreaterThanOrEqual(edited.duration(to: .now), .milliseconds(200))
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
    try await Task.sleep(for: .milliseconds(150))
    edited = .now
    search.edit(" old ", in: session)
    let old = search.task
    await fulfillment(of: [started], timeout: 3)
    edited = .now
    search.edit("new", in: session)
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
