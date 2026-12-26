import SwiftUI

enum Document: Sendable {
  case markdown([Block])
  case csv(CSV)
  case quickLook

  static func excerpt(_ url: URL, _ kind: String?) async throws -> [[String]] {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    let text = String(decoding: try handle.read(upToCount: 4000) ?? Data(), as: UTF8.self)
    if kind == "csv" {
      return CSV(text, limit: 6).rows.map { Array($0.prefix(3)) }
    }
    let lines = text.split(whereSeparator: \.isNewline)
    if kind == "markdown" {
      let content = blocks(of: text) { _ in nil }
      var title = url.deletingPathExtension().lastPathComponent
      var found = false
      var excerpt = [[String]]()
      for block in content {
        if case .text(let line) = block {
          let words = String(line.text.characters)
          if line.level != nil && !found {
            title = words
            found = true
          } else {
            excerpt += words.split(whereSeparator: \.isNewline).map { [String($0)] }
          }
        }
      }
      return [[title]] + excerpt.prefix(8)
    }
    return [[url.deletingPathExtension().lastPathComponent]] + lines.prefix(8).map { [String($0)] }
  }

  static func read(_ url: URL, _ kind: String?) async throws -> Document {
    guard kind == "csv" || kind == "markdown" else { return .quickLook }
    let text = String(decoding: try Data(contentsOf: url), as: UTF8.self)
    if kind == "csv" { return .csv(CSV(text)) }
    return .markdown(
      blocks(of: text, images: true) { address in
        guard let url = URL(string: address.hasPrefix("www.") ? "https://" + address : address),
          let scheme = url.scheme, ["https", "http", "mailto", "tel"].contains(scheme.lowercased())
        else { return nil }
        return url
      }.flatMap(chunks))
  }

  private static func chunks(_ block: Block) -> [Block] {
    guard case .code(let text) = block, text.utf8.count > 2048 else { return [block] }
    var parts = [Block]()
    var piece = ""
    for character in text {
      piece.append(character)
      if piece.utf8.count >= 2048 || (character.isNewline && piece.utf8.count >= 1024) {
        parts.append(.code(piece))
        piece = ""
      }
    }
    if !piece.isEmpty { parts.append(.code(piece)) }
    return parts
  }
}

struct LibraryViewer: View {
  let pile: LibraryPile?
  let chat: Chat
  let media: Media
  var attachment: Artifact? = nil
  let close: (String?) -> Void
  @State private var index = 0

  var body: some View {
    let versions = pile?.versions ?? []
    let version = versions.indices.contains(index) ? versions[index] : nil
    NavigationStack {
      if let file = version?.file ?? attachment {
        FilePage(
          chat: chat, media: media, file: file, family: pile?.pdf == true ? "pdf" : pile?.family
        )
        .id(file.id)
        .navigationTitle(file.name).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(t("Close"), systemImage: "xmark") { close(nil) }
          }
          if let version, let pile {
            ToolbarItem(placement: .primaryAction) {
              Menu {
                if versions.count > 1 {
                  Menu(t("Versions")) {
                    ForEach(versions.indices, id: \.self) { i in
                      let title = pile.label(i)
                      Button {
                        index = i
                      } label: {
                        if index == i {
                          Label(title, systemImage: "checkmark")
                        } else {
                          Text(title)
                        }
                      }
                    }
                  }
                }
                Button(t("Show in conversation")) { close(version.message) }
              } label: {
                if versions.count > 1 {
                  Text(t("v{n}", ["n": versions.count - index]))
                    .accessibilityLabel(
                      t(
                        "Version {n} of {total}",
                        ["n": versions.count - index, "total": versions.count]))
                } else {
                  Image(systemName: "ellipsis").accessibilityLabel(t("Show in conversation"))
                }
              }
            }
          }
        }
      }
    }.tint(pile?.family == "photo" ? Tokens.mediaBackdropForeground : Tokens.primary)
      .preferredColorScheme(pile?.family == "photo" ? .dark : nil)
  }
}

private struct FilePage: View {
  let chat: Chat
  let media: Media
  let file: Artifact
  let family: String?
  @State private var settled: Bool?
  @State private var document: Document?
  @State private var attempt = 0

  var body: some View {
    Group {
      if family == "photo" {
        Page(image: file, label: file.name, current: true, settled: $settled, source: (chat, media))
          .background(Tokens.mediaBackdrop.ignoresSafeArea())
      } else if family == "widget" {
        Widget(file: file, chat: chat, media: media, mode: .full)
      } else if settled == false {
        ContentUnavailableView {
          Text(t("Could not load this file."))
        } actions: {
          Button(t("Retry")) {
            settled = nil
            attempt += 1
          }
        }
      } else if let document {
        switch document {
        case .quickLook:
          QuickLookPage(url: media.place(file))
        case .markdown(let content):
          ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
              ForEach(content.indices, id: \.self) { BlockView(block: content[$0]) }
            }.padding().textSelection(.enabled)
          }
        case .csv(let table): CSVPage(table: table)
        }
      } else {
        ProgressView(t("Loading preview…"))
      }
    }
    .toolbar {
      if settled == true
        && (family == "photo" || family == "pdf" || file.kind == "markdown" || file.kind == "csv")
      {
        ToolbarItem(placement: .primaryAction) {
          ShareLink(item: media.place(file)) {
            Label(t("Share"), systemImage: "square.and.arrow.up")
          }
        }
      }
    }
    .task(id: attempt) {
      guard family != "photo", family != "widget" else { return }
      do {
        let url = try await media.file(file, in: chat)
        let content = try await Document.read(url, file.kind)
        try Task.checkCancellation()
        document = content
        settled = true
      } catch { if !Task.isCancelled { settled = false } }
    }
  }
}

private struct QuickLookPage: UIViewControllerRepresentable {
  let url: URL
  func makeUIViewController(context: Context) -> Reader { Reader(url) }
  func updateUIViewController(_ controller: Reader, context: Context) {}
}

private struct CSVPage: View {
  let table: CSV
  @ScaledMetric private var column: CGFloat = Tokens.libraryCard
  var body: some View {
    ScrollView(.horizontal) {
      ScrollView {
        LazyVStack(alignment: .leading) {
          ForEach(table.rows.indices, id: \.self) { index in
            let row = table.rows[index]
            HStack(spacing: 0) {
              ForEach(row.indices, id: \.self) { cell in
                Text(verbatim: row[cell]).frame(width: column, alignment: .leading)
              }
            }.fontWeight(index == 0 ? .semibold : nil)
            Divider()
          }
          if table.total > 1000 {
            Text(t("First {shown} of {total} rows", ["shown": 1000, "total": table.total]))
          }
        }.frame(width: column * CGFloat(max(1, table.width)), alignment: .leading)
          .padding().textSelection(.enabled)
      }
    }
  }
}
