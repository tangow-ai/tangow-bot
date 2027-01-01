import SwiftUI

struct Match: Decodable, Identifiable, Hashable {
  let id: String
  let kind, title, snippet: String
  var chat: Chat
  var messageId, routineId: String?
  var kindLabel: String {
    switch kind {
    case "conversation": t("conversation")
    case "message": t("message")
    case "file": t("file")
    case "link": t("link")
    case "routine": t("routine")
    default: kind
    }
  }
}

@MainActor @Observable final class Search {
  private(set) var query = ""
  private(set) var rows = [Match]()
  private(set) var loading = false
  private(set) var failed = false
  private(set) var task: Task<Void, Never>?

  func switchSpace(in session: Session) {
    rows = []
    edit(query, in: session)
  }

  func edit(
    _ text: String, in session: Session,
    sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) {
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
        try await sleep(.milliseconds(200))
        try Task.checkCancellation()
        if session.sections == nil {
          await session.refresh()
          try Task.checkCancellation()
          guard session.sections != nil else { throw Failure.server }
        }
        let found = try await session.ask({ try await $0.search(q) }) { try await $0.results($1) }
        guard !Task.isCancelled else { return }
        rows = found.map { match in
          var hit = match
          if hit.chat.spaceId == nil { hit.chat.spaceId = session.selected }
          return hit
        }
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
  /// Counts the taps on Search while it is open.
  let taps: Int
  @State private var presented = false
  @State private var visited = false
  @State private var path: [Match] = []
  /// Counts the returns to the first result.
  @State private var top = 0

  var body: some View {
    NavigationStack(
      path: Binding(
        get: { path },
        set: {
          // A field still focused when the push begins is focused again by the system after Back.
          UIApplication.shared.sendAction(
            #selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
          path = $0
        })
    ) {
      SearchResults(session: session, top: top)
        .navigationTitle(t("Search"))
        .navigationDestination(for: Match.self) { hit in
          if let id = hit.routineId {
            RoutineScreen(BotModel(session, id: hit.chat.id, chat: hit.chat), id)
          } else {
            ThreadView(conversation: session.conversation(with: hit.chat), entry: hit.messageId)
          }
        }
        .searchable(
          text: Binding(
            get: { session.search.query },
            set: {
              if $0 != session.search.query { session.search.edit($0, in: session) }
            }), isPresented: $presented,
          placement: .navigationBarDrawer(displayMode: .always)
        )
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .onAppear {
          if !visited { presented = true }
          visited = true
        }
    }
    .onChange(of: taps) { if path.isEmpty { top += 1 } else { path = [] } }
  }
}

private struct SearchResults: View {
  let session: Session
  let top: Int
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.accessibilityReduceMotion) private var reduced
  private var search: Search { session.search }

  var body: some View {
    ScrollViewReader { page in
      List {
        if search.rows.isEmpty {
          VStack {
            if search.failed {
              Text(t("Could not search"))
              Button(t("Try again.")) { search.edit(search.query, in: session) }
                .buttonStyle(.glass).controlSize(.large)
            } else if search.loading {
              Text(t("Searching…"))
            } else {
              Text(
                search.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                  ? t("Search conversations, files, and routines") : t("No results")
              )
              .fixedSize(horizontal: false, vertical: true)
            }
          }.frame(maxWidth: .infinity).multilineTextAlignment(.center)
            .foregroundStyle(.secondary).listRowBackground(Color.clear)
        }
        ForEach(search.rows) { hit in
          NavigationLink(value: hit) {
            HStack(alignment: .top) {
              Mark(chat: hit.chat)
              VStack(alignment: .leading) {
                let kind = Text(hit.kindLabel).font(.caption).foregroundStyle(.secondary)
                HStack {
                  Text(hit.title).font(.headline).lineLimit(size.isAccessibilitySize ? nil : 1)
                  if !size.isAccessibilitySize {
                    Spacer()
                    kind
                  }
                }
                if size.isAccessibilitySize { kind }
                Text("\(hit.chat.name) · \(hit.snippet)").foregroundStyle(.secondary).lineLimit(
                  size.isAccessibilitySize ? nil : 2)
              }
            }.accessibilityElement(children: .ignore)
              .accessibilityLabel(
                [hit.title, hit.kindLabel, hit.chat.name, hit.snippet].joined(separator: ", "))
          }
          .listRowBackground(Tokens.inboxCard)
        }
      }
      .scrollDismissesKeyboard(.immediately)
      .scrollContentBackground(.hidden).onAmbient(header: false).aboveBar()
      .onChange(of: top) {
        // Unwrapped: an optional id matches no row.
        guard let first = search.rows.first else { return }
        withAnimation(reduced ? nil : .default) { page.scrollTo(first.id, anchor: .top) }
      }
    }
  }
}
