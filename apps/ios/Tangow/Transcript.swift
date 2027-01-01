import SwiftUI

struct Exchange: View {
  struct Page: Decodable {
    let rows: [Row]
    let older: String?
  }
  let talk: Conversation
  let peer: Row.Peer

  var body: some View {
    let own = peer.own.isEmpty ? talk.chat.id : peer.own
    let name = talk.session?.roster[own]?.name ?? talk.chat.name
    Transcript(
      talk: talk, path: "threads/peerMessages", args: ["own": own, "peer": peer.id, "name": name],
      peer: peer
    )
    .toolbar {
      ToolbarItem(placement: .principal) {
        HStack {
          Pile(bots: [
            Speaker(id: own, name: name, avatar: talk.session?.roster[own]?.avatar, initials: nil),
            Speaker(
              id: peer.id, name: peer.name, avatar: talk.session?.roster[peer.id]?.avatar,
              initials: nil),
          ])
          Text("\(name) · \(peer.name)").font(.headline).lineLimit(1)
        }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      Text(t("This chat is view-only")).font(.footnote).padding().frame(maxWidth: .infinity)
        .background(Tokens.background)
    }.aboveBar()
  }
}

struct SessionSheet: View {
  let talk: Conversation
  let title, id: String
  var run = false
  var reason: String?
  var helper = false
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Transcript(
        talk: talk, path: run ? "runs/entries" : "sessions/entries",
        args: [run ? "runId" : "sessionId": id], reason: reason, helper: helper
      )
      .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(t("Close")) { dismiss() } }
    }.tint(Tokens.primary)
  }
}

/// A viewer opened here belongs above this sheet, independently of the live chat.
private struct Stage: UIViewControllerRepresentable {
  let ready: (UIViewController) -> Void
  func makeUIViewController(context: Context) -> UIViewController {
    let controller = UIViewController()
    Task { @MainActor in ready(controller) }
    return controller
  }
  func updateUIViewController(_ controller: UIViewController, context: Context) {}
}

private final class TranscriptHistory {
  let key = UUID().uuidString
  var engine: Engine?

  deinit {
    let key = key
    if let engine { Task { await engine.releaseTranscript(key) } }
  }
}

private struct Transcript: View {
  let talk: Conversation
  let path: String
  let args: [String: String]
  var peer: Row.Peer?
  var reason: String?
  var helper = false
  @State private var history = TranscriptHistory()
  @State private var report: Row.Report?
  @State private var completed: Int?
  private var key: String { history.key }
  @State private var shelf: Shelf?
  @State private var rows: [Row]?
  @State private var older: String?
  @State private var failure: String?
  @State private var loading = false
  @State private var attempt = 0
  @State private var position = ScrollPosition()
  @State private var geometry = ScrollGeometry(
    contentOffset: .zero, contentSize: .zero, contentInsets: .init(), containerSize: .zero)
  @State private var previous: ScrollGeometry?

  var body: some View {
    Group {
      if let rows {
        ScrollView {
          Group {
            if peer == nil {
              LazyVStack(spacing: 0) { content(rows) }
            } else {
              VStack(spacing: 0) { content(rows) }
            }
          }.padding().environment(\.shelf, shelf)
        }.defaultScrollAnchor(peer == nil ? .top : .bottom, for: .initialOffset)
          .scrollPosition($position)
          .overlay(alignment: .top) {
            if failure != nil {
              controls.background(Tokens.background)
            } else if loading {
              ProgressView()
            }
          }
          .onScrollGeometryChange(for: ScrollGeometry.self) {
            $0
          } action: { last, next in
            geometry = next
            if let before = previous, next.contentSize.height != before.contentSize.height {
              previous = nil
              position.scrollTo(
                y: before.contentOffset.y + before.contentInsets.top + next.contentSize.height
                  - before.contentSize.height)
            } else if older != nil, failure == nil, !loading, completed == attempt,
              next.visibleRect.minY < next.containerSize.height / 2,
              next.contentOffset.y < last.contentOffset.y
            {
              attempt += 1
            }
          }
      } else if failure != nil {
        controls
      } else {
        ProgressView()
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity).background(Tokens.background).tint(
      Tokens.primary
    )
    .background {
      Stage { controller in
        let host = Shelf(talk, on: controller)
        host.transcript = key
        shelf = host
      }
    }
    .sheet(item: $report) { item in
      SessionSheet(
        talk: talk, title: item.title, id: item.id, run: item.session != true, reason: item.reason)
    }
    .task(id: attempt) {
      guard completed != attempt else { return }
      await load()
      if !Task.isCancelled { completed = attempt }
    }
    .onChange(of: talk.session?.debugMode) {
      if peer == nil {
        rows = nil
        attempt += 1
      }
    }
  }

  @ViewBuilder private func content(_ rows: [Row]) -> some View {
    if let reason { Text(reason).foregroundStyle(Tokens.destructive) }
    if rows.isEmpty, let peer {
      Text(t("No messages with {peer} yet.", ["peer": peer.name]))
    }
    ForEach(rows) { row in
      if let summary = row.activity?.summary {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(summary.indices, id: \.self) { i in
            Text(verbatim: summary[i]).font(i == 0 ? .headline : .subheadline)
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding().background(
          Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.cardRadius)
        ).padding(.top, row.gap)
      } else if let activity = row.activity, activity.steps != nil {
        FollowRow(key: key, row: row, activity: activity, talk: talk)
      } else {
        RowView(row: row, author: peer?.name ?? talk.name, openReport: { report = $0 })
      }
    }
  }

  private var controls: some View {
    VStack {
      if let failure { Text(failure).foregroundStyle(Tokens.destructive) }
      Button(t("Try again.")) { attempt += 1 }
        .frame(minHeight: 44).disabled(loading)
    }
  }

  private func load() async {
    guard let session = talk.session, let engine = session.engine, !talk.gone,
      !helper || session.debugMode
    else { return }
    history.engine = engine
    let model = BotModel(session, id: args["own"] ?? talk.id, chat: talk.chat)
    var input = args
    input["before"] = older
    var context = input
    context["key"] = key
    context["chat"] = talk.id
    if helper { context["helper"] = "1" }
    loading = true
    defer { loading = false }
    do {
      let page: Exchange.Page = try await model.rpc(path, input, context: context)
      let formatted = await engine.formatted(page.rows)
      guard !Task.isCancelled, model.current, !talk.gone, !helper || session.debugMode else {
        return
      }
      if older != nil { previous = geometry }
      rows = formatted
      older = page.older
      failure = nil
    } catch {
      guard !Task.isCancelled, model.current, !talk.gone else { return }
      if case Failure.rejected(let reason) = error {
        failure = reason
      } else {
        failure = t("Could not load this chat")
      }
    }
  }
}
