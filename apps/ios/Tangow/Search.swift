import SwiftUI

struct Match: Decodable, Identifiable {
  let id: Int
  let kind, title, snippet: String
  let chat: Chat
}

@MainActor @Observable final class Search {
  private(set) var query = ""
  private(set) var rows = [Match]()
  private(set) var loading = false
  private(set) var failed = false
  private(set) var task: Task<Void, Never>?

  func edit(_ text: String, in session: Session) {
    task?.cancel()
    query = text
    failed = false
    let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
    loading = !q.isEmpty
    guard loading else {
      rows = []
      task = nil
      return
    }
    task = Task {
      do {
        try await Task.sleep(for: .milliseconds(200))
        if session.sections == nil {
          await session.refresh()
          try Task.checkCancellation()
          guard session.sections != nil else { throw Failure.server }
        }
        let found = try await session.ask({ try await $0.search(q) }) { try await $0.results($1) }
        guard !Task.isCancelled else { return }
        rows = found
      } catch {
        guard !Task.isCancelled else { return }
        rows = []
        failed = true
      }
      loading = false
    }
  }
}

struct SearchTab: View {
  let session: Session
  @FocusState private var focused: Bool
  @Environment(\.dynamicTypeSize) private var size
  private var search: Search { session.search }

  var body: some View {
    NavigationStack {
      VStack {
        HStack {
          Image(systemName: "magnifyingglass").accessibilityHidden(true)
          TextField(
            "Search",
            text: Binding(
              get: { search.query }, set: { if $0 != search.query { search.edit($0, in: session) } }
            )
          )
          .focused($focused)
          .autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.search)
          if focused && !search.query.isEmpty {
            Button("Clear", systemImage: "xmark.circle.fill") { search.edit("", in: session) }
              .labelStyle(.iconOnly).tint(.secondary)
          }
        }.padding().background(.thinMaterial, in: .capsule).padding(.horizontal)
        List(search.rows) { hit in
          NavigationLink(value: hit.chat) {
            HStack(alignment: .top) {
              Portrait(
                character: hit.chat.avatar, status: hit.chat.status, working: hit.chat.working)
              VStack(alignment: .leading) {
                HStack {
                  Text(hit.title).font(.headline).lineLimit(size.isAccessibilitySize ? nil : 1)
                  Spacer()
                  Text(hit.kind).font(.caption).foregroundStyle(.secondary)
                }
                Text("\(hit.chat.name) · \(hit.snippet)").foregroundStyle(.secondary).lineLimit(
                  size.isAccessibilitySize ? nil : 2)
              }
            }.accessibilityElement(children: .ignore)
              .accessibilityLabel(
                [hit.title, hit.kind, hit.chat.name, hit.snippet].joined(separator: ", "))
          }
        }
        .scrollDismissesKeyboard(.immediately)
        .overlay(alignment: .top) {
          if search.rows.isEmpty {
            VStack {
              if search.failed {
                Text("Could not search")
                Button("Try again.") { search.edit(search.query, in: session) }
              } else if search.loading {
                Text("Searching…")
              } else {
                Text(
                  search.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    ? "Search conversations, files, and routines" : "No results")
              }
            }.foregroundStyle(.secondary).padding()
          }
        }
      }
      .navigationTitle("Search")
      .navigationDestination(for: Chat.self) { chat in
        ThreadView(conversation: session.conversation(with: chat))
      }
      .onAppear { focused = true }
      .onDisappear { focused = false }
    }
  }
}
