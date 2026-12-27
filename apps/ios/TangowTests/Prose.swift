import XCTest

@testable import Tangow

final class Prose: XCTestCase {
  let engine = Engine()
  func blocks(_ markdown: String) async throws -> [Block] {
    try await engine.open("b", Sample.snapshot([Sample.bot(1, markdown)])).rows[0].blocks
  }
  func plain(_ block: Block) -> String {
    switch block {
    case .text(let line): String(line.text.characters)
    case .code(let code): code
    case .table(let rows): rows.map { $0.map { String($0.characters) }.joined(separator: "|") }
      .joined(separator: "/")
    case .image(let url, _): url.absoluteString
    case .rule: "—"
    }
  }
  func links(_ text: AttributedString) -> [String] {
    text.runs.compactMap { $0.link?.absoluteString }
  }

  func testMarkdown() async throws {
    let blocks = try await blocks(
      """
      # Title
      A **bold** *it* ~~no~~ `code` line
      next
      1. First
      2. Second
         - Inner

           More
      > Quoted

      ---
      ```ts
      if (a) {
        b;

      }
      ```
      """)
    XCTAssertEqual(
      blocks.map(plain),
      [
        "Title", "A bold it no code line\nnext", "First", "Second", "Inner", "More", "Quoted", "—",
        "if (a) {\n  b;\n\n}",
      ])
    guard case .text(let title) = blocks[0], case .text(let words) = blocks[1],
      case .text(let second) = blocks[3], case .text(let inner) = blocks[4],
      case .text(let more) = blocks[5], case .text(let quote) = blocks[6]
    else { return XCTFail() }
    XCTAssertEqual(title.level, 1)
    XCTAssertEqual([second.marker, inner.marker, more.marker], ["2.", "•", nil])
    XCTAssertEqual([second.depth, inner.depth, more.depth], [1, 2, 2])
    XCTAssertTrue(quote.quoted)
    let styles = words.text.runs.compactMap(\.inlinePresentationIntent)
    XCTAssertEqual(styles, [.stronglyEmphasized, .emphasized, .strikethrough, .code])
  }

  func testPartial() async throws {
    for source in [
      "```ts\nlet a = 1", "| A | B |\n| --- |", "| A | B |\n| --- | --- |\n| 1", "1.", "- ", "**bo",
      "[a](http", ">", "#", "~~~", "\\",
    ] {
      _ = try await blocks("Before\n\n" + source)
    }
    let code = try await blocks("```ts\nlet a = 1")
    XCTAssertEqual(code, [.code("let a = 1")])
  }

  func testTables() async throws {
    let real = try await blocks("Before\n\n| A | B |\n| --- | ---: |\n| 1 | **2** |\n| 3 | |")
    XCTAssertEqual(real.map(plain), ["Before", "A|B/1|2/3|"])
    let bare = try await blocks("| A | B |\n| 1 | 2 |")
    XCTAssertEqual(bare.map(plain), ["A|B/1|2"])
  }

  func testSelectionAcrossParagraphs() throws {
    let text = String(repeating: "a", count: 2047) + "🌕" + String(repeating: "b", count: 2_000_000)
    let layout = SelectionText(text)
    XCTAssertLessThan(layout.display.split(separator: "\n").map(\.count).max()!, 2100)
    XCTAssertEqual(layout.selected(NSRange(location: 2046, length: 5)), "a🌕b")
    XCTAssertEqual(layout.selected(NSRange(location: 0, length: layout.display.utf16.count)), text)
  }

  func testWholeTable() async throws {
    let labels = (1...30).map { "Field \($0)" }.joined(separator: "|")
    let separator = Array(repeating: "-", count: 30).joined(separator: "|")
    let values = Array(repeating: "مرحبا", count: 29).joined(separator: "|")
    let text = "|\(labels)|\n|\(separator)|\n" + (1...1000).map { "|\($0)|\(values)|" }.joined(separator: "\n")
    let row = try await engine.open("b", Sample.snapshot([Sample.bot(1, text)])).rows[0]
    guard case .table(let preview) = row.blocks.first else { return XCTFail() }
    let source = try await engine.tableText("b", XCTUnwrap(row.tableSource), pinned: false)
    let table = await engine.records(preview, source: source, index: 0)
    XCTAssertEqual(table.count, 1001)
    XCTAssertEqual(table.last?.count, 30)
    XCTAssertEqual(table.last?.last, AttributedString("مرحبا"))
    let numbered = await engine.records(Array(preview.prefix(3)), source: nil, index: 0)
    XCTAssertEqual(numbered[1].first, AttributedString("1. مرحبا"))
  }

  func testLinks() async throws {
    let line = try await blocks(
      "[a](https://a.test/x) [m](mailto:x@a.test) [t](tel:1) [bad](javascript:x) [f](README.md) "
        + "see https://b.test/y. or www.c.test, setup.py `https://d.test` ![pic](https://e.test/p.png)")
    guard case .text(let line) = line.first else { return XCTFail() }
    XCTAssertEqual(
      links(line.text),
      ["https://a.test/x", "mailto:x@a.test", "tel:1", "https://b.test/y", "https://www.c.test"])
    XCTAssertTrue(line.text.runs.allSatisfy { $0.imageURL == nil })
    let images = try await blocks("![one](https://example.org/a) ![two](example.org/b) ![no](file:///a)")
    XCTAssertEqual(images.compactMap { if case .image(let url, _) = $0 { url.absoluteString } else { nil } },
      ["https://example.org/a", "https://example.org/b"])
    let report = await engine.reportBlocks("![one](https://example.org/a)")
    XCTAssertTrue(report.isEmpty)
    let mine = try await engine.open(
      "c", Sample.snapshot([Sample.user(1, "**as is** https://a.test/x, ok")])
    ).rows[0]
    guard case .text(let typed) = mine.blocks.first else { return XCTFail() }
    XCTAssertEqual(String(typed.text.characters), "**as is** https://a.test/x, ok")
    XCTAssertEqual(links(typed.text), ["https://a.test/x"])
    for run in Array(line.text.runs) + Array(typed.text.runs) {
      XCTAssertEqual(run.swiftUI.underlineStyle != nil, run.link != nil, "Links show as links")
    }
  }
}
