import SwiftUI

struct ThreadAction: Decodable, Identifiable {
  let id, label: String
  let destructive: Bool?
}

struct ConversationTitle<Heading: View>: View {
  let conversation: Conversation
  let settings: () -> Void
  let heading: Heading
  @State private var actions: [ThreadAction] = []
  @State private var page: BotModel?
  @State private var sharing = false
  @State private var deleting = false
  @State private var clearing = false

  var body: some View {
    let chat = conversation.chat
    heading
      .contextMenu {
        ForEach(actions) { action in
          Button(action.label, role: action.destructive == true ? .destructive : nil) {
            switch action.id {
            case "settings": settings()
            case "share": sharing = true
            case "archive": Task { await page?.removeOwned(memories: nil) }
            case "remove": deleting = true
            case "clear": clearing = true
            default: break
            }
          }.disabled(conversation.clearing || page?.busy == true)
        }
      }
      .task(id: chat.shared) {
        guard let session = conversation.session else { return }
        page = BotModel(session, id: chat.id, chat: chat)
        actions = (try? await session.engine?.threadMenu(shared: chat.shared == true)) ?? []
      }
      .sheet(isPresented: $sharing) { if let page { BotShare(page: page) } }
      .alert(t("Clear conversation?"), isPresented: $clearing) {
        Button(t("Cancel"), role: .cancel) {}
        Button(t("Clear"), role: .destructive) { Task { await conversation.clearConversation() } }
      } message: {
        Text(
          t(
            "This removes every message and stops current work. The bot, computer, memory, and routines are kept."
          ))
      }
      .confirmBotRemoval(chat.name, deleting: $deleting) { memories in
        Task { await page?.removeOwned(memories: memories) }
      }
      .alert(
        page?.issue ?? "",
        isPresented: Binding(get: { page?.issue != nil }, set: { _ in page?.issue = nil })
      ) {}
  }
}

struct TableRecords: View {
  let engine: Engine
  let preview: [[AttributedString]]
  let source: String?
  let index: Int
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
    .overlay { if rows.isEmpty { ProgressView() } }
    .task { rows = await engine.records(preview, source: source, index: index) }
  }
}

struct SelectMessage: UIViewRepresentable {
  let text: String
  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.isEditable = false
    view.textContainerInset = UIEdgeInsets(top: 16, left: 12, bottom: 16, right: 12)
    view.adjustsFontForContentSizeCategory = true
    view.font = .preferredFont(forTextStyle: .body)
    view.text = text
    view.tintColor = UIColor(Tokens.primary)
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {}
}
