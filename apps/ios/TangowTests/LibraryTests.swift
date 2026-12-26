import WebKit
import XCTest

@testable import Tangow

final class LibraryTests: XCTestCase {
  func testLiteralRecords() {
    let csv = CSV(
      "Item;Value\r\n\"a; b\";\"line\n\"\"two\"\"\"\n\n55\";=1+1;https://example.org\n\"unfinished")
    XCTAssertEqual(
      csv.rows,
      [
        ["Item", "Value"], ["a; b", "line \"two\""], ["55\"", "=1+1", "https://example.org"],
        ["unfinished"],
      ])
    XCTAssertEqual(csv.width, 3)
  }

  func testLargeCSV() {
    let csv = CSV(
      "header\n" + String(repeating: String(repeating: "x", count: 499) + "\n", count: 10000))
    XCTAssertEqual(csv.rows.count, 1001)
    XCTAssertEqual(csv.total, 10000)
  }
}

extension LibraryTests {
  func testShelvesAndVersions() async throws {
    let engine = Engine()
    let home: [String: Any] = [
      "id": "home", "name": "Home", "bots": [], "groups": [], "botSections": [],
    ]
    let other = home.merging(["id": "other", "name": "Other"]) { _, next in next }
    _ = try await engine.inbox(
      Sample.json(["json": ["current": home, "spaces": [home, other]]]),
      me: Sample.json(["json": ["spaceId": "home", "name": "Reader"]]))
    let list = (0..<400).map { i -> [String: Any] in
      let versions = [i, i + 400].map { n in
        ["id": "file-\(n)", "messageId": "m\(n)", "size": n, "createdAt": Sample.at(Double(n))]
          as [String: Any]
      }
      return [
        "id": "file-\(i)", "botId": "b", "versions": versions, "name": "notes.csv",
        "mimeType": "application/octet-stream", "isWidget": false,
      ]
    }
    let raw = Sample.json(["json": list])
    let page = try await engine.library("all", ["home": raw, "other": ""])
    XCTAssertEqual(page.items?.last?.spaceId, "other")
    let entries = try XCTUnwrap(page.items?.compactMap(\.entries).first)
    XCTAssertEqual(entries.count, 400)
    XCTAssertEqual(entries[399].versions.last?.message, "m799")
    XCTAssertEqual(entries[399].versions.last?.file.kind, "csv")
    XCTAssertNotEqual(entries[0].versions.first?.file.file, entries[0].versions.last?.file.file)
    let filtered = try await engine.library("other", ["home": raw, "other": ""])
    XCTAssertEqual(filtered.status, "error")
  }
}

@MainActor final class WidgetTests: XCTestCase {
  func testQueue() {
    let slots = WidgetSlots()
    let ids = (0..<40).map { _ in UUID() }
    for id in ids { slots.request(id, full: false) }
    XCTAssertEqual(ids.filter(slots.held), Array(ids.prefix(8)))
    slots.release(ids[10])
    for id in ids.prefix(3) { slots.release(id) }
    XCTAssertEqual(ids.filter(slots.held), Array(ids[3...9]) + [ids[11]])
    let viewer = UUID()
    slots.request(viewer, full: true)
    XCTAssertTrue(slots.held(viewer))
    XCTAssertEqual(ids.filter(slots.held).count, 7)
  }
}

extension WidgetTests {
  func testHostilePage() async throws {
    let measured = expectation(description: "Bounded content")
    var links = [URL]()
    let page = WebPage(
      html: """
        <style>body { height: 9000px !important; }</style><div>Large</div>
        <a id="link" href="https://example.invalid">Go</a>
        <script>
        document.getElementById("link").click();
        window.open("https://example.invalid");
        location.href = "https://example.invalid/redirect";
        </script>
        """, mode: .inline, dark: false
    ) { height in
      XCTAssertEqual(height, 2000)
      measured.fulfill()
    }
    let guardrail = WebPage.Guard(update: page.update, open: { links.append($0) })
    let web = page.page(guardrail)
    defer { WebPage.dismantleUIView(web, coordinator: guardrail) }
    web.frame = CGRect(x: 0, y: 0, width: 320, height: 240)
    await fulfillment(of: [measured], timeout: 10)
    XCTAssertEqual(web.url?.absoluteString, "about:blank")
    XCTAssertTrue(links.isEmpty)
    XCTAssertFalse(web.configuration.websiteDataStore.isPersistent)
  }

  func testBlockedProcess() async {
    let failure = expectation(description: "A hung document gives way to retry")
    let page = WebPage(html: "<script>for (;;) {}</script>", mode: .inline, dark: true) { height in
      if height == nil { failure.fulfill() }
    }
    let guardrail = page.makeCoordinator()
    let web = page.page(guardrail)
    defer { WebPage.dismantleUIView(web, coordinator: guardrail) }
    await fulfillment(of: [failure], timeout: 10)
  }
}

extension Pictures {
  func testLibraryRefreshKeepsOpenVersion() async throws {
    let model = LibraryModel()
    func list(_ id: String) -> String {
      let version: [String: Any] = [
        "id": id, "size": 6, "createdAt": Sample.at(1), "messageId": "m" + id,
      ]
      return Sample.json([
        "json": [
          [
            "id": id, "name": "Note.md", "mimeType": "text/markdown",
            "botId": "b", "versions": [version], "isWidget": false,
          ] as [String: Any]
        ]
      ])
    }
    let old = list("old")
    server.answers["artifacts/list"] = { old }
    await model.load(session, filter: "all")
    let opened = try XCTUnwrap(model.page.items?.last?.entries?.first)
    let chat = try XCTUnwrap(opened.chat(in: session))
    let draft = session.conversation(with: chat)
    draft.draft = "Unsent"
    let new = list("new")
    server.answers["artifacts/list"] = { new }
    await model.load(session, filter: "all")
    server.answers["artifacts/list"] = { throw Failure.server }
    await model.load(session, filter: "all")
    XCTAssertEqual(model.page.items?.last?.entries?.first?.id, "new")
    let file = try XCTUnwrap(opened.versions.first?.file)
    let media = try XCTUnwrap(session.media)
    do {
      _ = try await media.file(file, in: chat)
      XCTFail("Missing version substituted")
    } catch Failure.server {}
    XCTAssertEqual(server.bodies["artifacts/get"]?.last?["artifactId"] as? String, "old")
    server.artifacts["old"] = Data("# Note".utf8)
    let url = try await media.file(file, in: chat)
    guard case .markdown(let content) = try await Document.read(url, file.kind) else {
      return XCTFail()
    }
    XCTAssertEqual(content.count, 1)
    XCTAssertEqual(session.conversation(with: chat).draft, "Unsent")
  }
}

extension Screen {
  func testLongWidgetThread() async throws {
    await session.refresh()
    let rows = (1...40).map { n in
      let id = "chart-\(n)"
      server.artifacts[id] = Data("<p>Row \(n)</p>".utf8)
      return Sample.bot(n, [["kind": "widget", "title": id, "artifactId": id]])
    }
    await show(rows)
    func pages(_ view: UIView) -> [WKWebView] {
      if let web = view as? WKWebView { return [web] }
      return view.subviews.flatMap { pages($0) }
    }
    await rest(1200)
    let last = pages(window)
    let previous = Set(tops.keys)
    XCTAssertTrue((1...8).contains(last.count))
    await scroll(to: 0)
    await rest(1200)
    let first = pages(window)
    XCTAssertTrue(previous.isDisjoint(with: tops.keys), "Rows \(previous) to \(tops.keys)")
    XCTAssertTrue((1...8).contains(first.count))
    XCTAssertTrue(
      Set(first).isDisjoint(with: last),
      "Kept \(Set(first).intersection(last).count) of \(last.count), now \(first.count)")
    await session.logout(revoke: false)
    await rest(200)
    XCTAssertTrue(pages(window).isEmpty)
  }
}
