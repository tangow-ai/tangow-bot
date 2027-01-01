import SwiftUI

/// One piece of a message, laid out and compared on its own.
enum Block: Equatable, Sendable {
  struct Line: Equatable, Sendable {
    var text: AttributedString
    var icons: [URL: Artifact?] = [:]
    /// 1 to 6 in a heading.
    var level: Int?
    /// How deep in lists.
    var depth = 0
    /// On the first line of a list item.
    var marker: String?
    var quoted = false
  }
  case text(Line)
  case code(String)
  case image(URL, String)
  /// The header first.
  case table([[AttributedString]])
  case rule
}

/// Splits Markdown into blocks. `link` turns an address into one that may open, or nil.
func blocks(of markdown: String, images: Bool = false, link: (String) -> URL?) -> [Block] {
  let options = AttributedString.MarkdownParsingOptions(
    interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)
  guard let source = try? AttributedString(markdown: markdown, options: options) else {
    return [.text(.init(text: AttributedString(markdown)))]
  }
  var blocks: [Block] = []
  var table: (id: Int, row: Int, rows: [[AttributedString]])?
  var item: Int?
  func close() {
    if let done = table {
      let width = done.rows.map(\.count).max() ?? 0
      blocks.append(
        .table(
          done.rows.map { $0 + Array(repeating: AttributedString(), count: width - $0.count) }))
    }
    table = nil
  }
  for (intent, range) in source.runs[\.presentationIntent] {
    let parts = intent?.components ?? []
    var piece = AttributedString()
    var pictures: [Block] = []
    for run in source[range].runs {
      if let image = run.imageURL {
        if images, let url = image.scheme == nil ? URL(string: "https://" + image.absoluteString) : image,
          ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host != nil,
          url.user == nil, url.password == nil {
          pictures.append(.image(url, String(source[run.range].characters)))
        }
        continue
      }
      var words = AttributedString(source[run.range])
      words.presentationIntent = nil
      if let address = run.link?.absoluteString {
        // Foundation links a bare `www.` address over HTTP; as typed, it becomes HTTPS.
        let typed = String(words.characters)
        words.link = link(address == "http://" + typed ? typed : address)
        if words.link != nil { words.swiftUI.underlineStyle = .single }
      }
      if run.inlinePresentationIntent?.contains(.softBreak) == true
        || run.inlinePresentationIntent?.contains(.lineBreak) == true
      {
        words = AttributedString("\n")
      }
      piece += words
    }
    if let grid = parts.first(where: { if case .table = $0.kind { true } else { false } }) {
      if table?.id != grid.identity {
        close()
        table = (grid.identity, -1, [])
      }
      var column = 0
      for part in parts {
        switch part.kind {
        case .tableCell(let index): column = index
        case .tableHeaderRow, .tableRow:
          if table!.row != part.identity {
            table!.row = part.identity
            table!.rows.append([])
          }
        default: break
        }
      }
      let last = table!.rows.count - 1
      while table!.rows[last].count <= column { table!.rows[last].append(AttributedString()) }
      table!.rows[last][column] = piece
      continue
    }
    close()
    var line = Block.Line(text: piece)
    var code = false
    var rule = false
    var nearest: (id: Int, ordinal: Int)?
    var ordered: Bool?
    for part in parts {
      switch part.kind {
      case .header(let level): line.level = level
      case .listItem(let ordinal): nearest = nearest ?? (part.identity, ordinal)
      case .orderedList, .unorderedList:
        line.depth += 1
        ordered = ordered ?? (part.kind == .orderedList)
      case .blockQuote: line.quoted = true
      case .codeBlock: code = true
      case .thematicBreak: rule = true
      default: break
      }
    }
    if let nearest, nearest.id != item {
      line.marker = ordered == true ? "\(nearest.ordinal)." : "•"
    }
    item = nearest?.id ?? item
    if rule {
      blocks.append(.rule)
    } else if code {
      let text = String(piece.characters)
      blocks.append(.code(text.hasSuffix("\n") ? String(text.dropLast()) : text))
    } else if !piece.characters.isEmpty {
      blocks.append(.text(line))
    }
    blocks.append(contentsOf: pictures)
  }
  close()
  return blocks
}

/// Remote Markdown images get neither the session’s headers nor its file cache.
struct MarkdownPicture: View {
  let url: URL
  let alt: String
  @State private var image: UIImage?
  var body: some View {
    Group {
      if let image { Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(alt) }
      else { Text(alt) }
    }
    .task { image = try? await Media.remote(url) }
  }
}
