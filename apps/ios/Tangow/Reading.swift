import SwiftUI

struct ThreadAction: Decodable, Identifiable {
  let id, label: String
  let destructive: Bool?
}

struct ConversationTitle<Heading: View>: View {
  let conversation: Conversation
  let settings: () -> Void
  let computer: () -> Void
  let heading: Heading
  @State private var actions: [ThreadAction] = []
  @State private var page: BotModel?
  @State private var sharing = false
  @State private var deleting = false
  @State private var clearing = false

  var body: some View {
    let chat = conversation.chat
    let primary = conversation.session?.primary?.id == chat.id
    heading
      .contextMenu {
        ForEach(actions) { action in
          Button(action.label, role: action.destructive == true ? .destructive : nil) {
            switch action.id {
            case "settings": settings()
            case "computer": computer()
            case "share": sharing = true
            case "archive": Task { await page?.removeOwned(memories: nil) }
            case "remove": deleting = true
            case "clear": clearing = true
            default: break
            }
          }.disabled(conversation.clearing || page?.busy == true)
        }
      }
      .task(id: [chat.shared, chat.isShared, primary]) {
        guard let session = conversation.session else { return }
        if page?.current != true { page = BotModel(session, id: chat.id, chat: chat) }
        actions = (try? await session.engine?.threadMenu(
          shared: chat.shared == true, primary: primary, isShared: chat.isShared == true)) ?? []
      }
      .sheet(isPresented: $sharing) { if let page { BotShare(page: page) } }
      .confirmClear($clearing) { Task { await conversation.clearConversation() } }
      .confirmBotRemoval(chat.name, deleting: $deleting) { memories in
        Task { await page?.removeOwned(memories: memories) }
      }
      .alert(
        page?.issue ?? "",
        isPresented: Binding(get: { page?.issue != nil }, set: { _ in page?.issue = nil })
      ) {}
  }
}

extension View {
  func confirmClear(_ clearing: Binding<Bool>, clear: @escaping () -> Void) -> some View {
    alert(t("Clear conversation?"), isPresented: clearing) {
      Button(t("Cancel"), role: .cancel) {}
      Button(t("Clear"), role: .destructive) { clear() }
    } message: {
      Text(
        t(
          "This removes every message and stops current work. The bot, computer, memory, and routines are kept."
        ))
    }
  }
}

struct TableRecords: View {
  let engine: Engine
  let preview: [[AttributedString]]
  let index: Int
  let source: () async throws -> String?
  @State private var failed = false
  @State private var rows: [[AttributedString]] = []
  var body: some View {
    List {
      ForEach(rows.indices.dropFirst(), id: \.self) { index in
        let record = rows[index]
        VStack(alignment: .leading, spacing: 8) {
          if let title = record.first { Text(title).font(.headline) }
          ForEach(record.indices.dropFirst(), id: \.self) { column in
            VStack(alignment: .leading) {
              Text(rows[0][column]).font(.caption).foregroundStyle(.secondary)
              Text(record[column])
            }
          }
        }.textSelection(.enabled)
      }
    }
    .overlay {
      if failed { Text(t("Could not load this chat")) } else if rows.isEmpty { ProgressView() }
    }
    .task {
      do { rows = await engine.records(preview, source: try await source(), index: index) } catch {
        failed = true
      }
    }
  }
}

/// TextKit lays out a paragraph at once. Keep artificial paragraph breaks out of selections.
struct SelectionText: Sendable {
  let original: String
  let display: String
  private let breaks: [Int]

  init(_ text: String) {
    original = text
    if text.utf8.count < 2048 {
      display = text
      breaks = []
      return
    }
    var offsets = [Int]()
    var result = ""
    var start = text.startIndex
    var length = 0
    var position = 0
    for i in text.indices {
      if length >= 2048 {
        result += text[start..<i]
        offsets.append(position + offsets.count)
        result += "\n"
        start = i
        length = 0
      }
      let character = text[i]
      position += character.utf16.count
      length = character.isNewline ? 0 : length + 1
    }
    result += text[start...]
    display = result
    breaks = offsets
  }

  func selected(_ range: NSRange) -> String {
    func offset(_ index: Int) -> Int { index - breaks.prefix { $0 < index }.count }
    let lower = offset(range.location)
    let upper = offset(NSMaxRange(range))
    return (original as NSString).substring(with: NSRange(location: lower, length: upper - lower))
  }
}

struct SelectMessage: View {
  let text: String
  @State private var content: SelectionText?
  var body: some View {
    Group {
      if let content { SelectionView(content: content) } else { ProgressView() }
    }.task { content = await Task.detached { [text] in SelectionText(text) }.value }
  }
}

private final class SelectionReader: UITextView {
  var content: SelectionText?
  override func text(in range: UITextRange) -> String? {
    guard let content else { return super.text(in: range) }
    return content.selected(
      NSRange(
        location: offset(from: beginningOfDocument, to: range.start),
        length: offset(from: range.start, to: range.end)))
  }
  override func copy(_ sender: Any?) {
    guard let content, selectedRange.length > 0 else { return }
    UIPasteboard.general.string = content.selected(selectedRange)
  }
}

private struct SelectionView: UIViewRepresentable {
  let content: SelectionText
  func makeUIView(context: Context) -> UITextView {
    let view = SelectionReader()
    view.isEditable = false
    view.textContainerInset = UIEdgeInsets(top: 16, left: 12, bottom: 16, right: 12)
    view.adjustsFontForContentSizeCategory = true
    view.font = .preferredFont(forTextStyle: .body)
    view.text = content.display
    view.content = content
    view.tintColor = UIColor(Tokens.primary)
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {}
}
