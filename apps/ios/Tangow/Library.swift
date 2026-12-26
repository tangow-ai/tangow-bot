import SwiftUI

struct LibraryPage: Decodable {
  struct Row: Decodable {
    let key: String
    let name, spaceId, title, icon: String?
    let count: Int?
    let entries: [LibraryPile]?
  }
  let status: String
  let items: [Row]?
}

struct LibraryPile: Decodable, Identifiable {
  struct Version: Decodable {
    let message: String
    let file: Artifact
  }
  let id, space, family: String
  let target, author: String?
  let group, pdf: Bool
  let versions: [Version]

  func label(_ index: Int) -> String {
    t("v{n}", ["n": versions.count - index]) + " · " + (versions[index].file.when ?? "")
  }

  @MainActor func chat(in session: Session) -> Chat? {
    guard let target, let chat = session.roster[target], chat.spaceId == space,
      chat.isGroup == group
    else { return nil }
    return chat
  }
}

@MainActor @Observable final class LibraryModel {
  var page = LibraryPage(status: "loading", items: nil)
  private var answers = [String: String]()
  private var running = [String: Task<Void, Never>]()
  private var generation = 0

  func load(_ session: Session, filter: String, retry: String? = nil) async {
    guard let engine = session.engine else { return }
    generation += 1
    let turn = generation
    let ids = session.pages.map(\.id)
    answers = answers.filter { ids.contains($0.key) }
    if ids.isEmpty {
      page = .init(status: "loading", items: nil)
      return
    }
    let shown = ids.filter { filter == "all" || $0 == filter }
    func render() async {
      guard generation == turn else { return }
      let next = try? await engine.library(filter, answers)
      guard generation == turn, session.engine === engine else { return }
      page = next ?? .init(status: "error", items: nil)
    }
    if let retry { answers[retry] = nil }
    await render()
    guard generation == turn else { return }
    let tasks = shown.filter { retry == nil || retry == $0 || running[$0] != nil }.map { id in
      if let task = running[id] { return task }
      let task = Task {
        defer { running[id] = nil }
        let raw = try? await session.ask(in: id, { try await $0.request("artifacts/list") }) {
          _, raw in raw
        }
        guard session.engine === engine, session.pages.contains(where: { $0.id == id }) else {
          return
        }
        answers[id] = raw ?? answers[id] ?? ""
      }
      running[id] = task
      return task
    }
    await withTaskGroup(of: Void.self) { group in
      for task in tasks { group.addTask { await task.value } }
      for await _ in group { await render() }
    }
  }
}

struct LibraryTab: View {
  let session: Session
  let taps: Int
  @State private var model = LibraryModel()
  @State private var saved: String?
  @State private var opened: LibraryPile?
  @State private var pending: Match?
  @State private var path: [Match] = []
  @State private var missing = false
  @State private var position = ScrollPosition(edge: .top)
  private var ids: [String] { session.pages.map(\.id) }
  private var filter: String {
    let choice = saved ?? session.libraryFilter
    return ids.contains(choice) ? choice : "all"
  }

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          if ids.count > 1 {
            Picker(
              t("Library"),
              selection: Binding(
                get: { filter },
                set: {
                  saved = $0
                  session.libraryFilter = $0
                  position.scrollTo(edge: .top)
                })
            ) {
              Text(t("All spaces")).tag("all")
              ForEach(session.pages) { Text($0.name).tag($0.id) }
            }.pickerStyle(.menu).padding(.horizontal)
          }
          switch model.page.status {
          case "empty":
            ContentUnavailableView(
              t("What your bots prepare for you will show up here."), systemImage: "books.vertical")
          case "error":
            ContentUnavailableView {
              Text(t("Could not load the library"))
            } actions: {
              retry(nil)
            }
          case "ready":
            ForEach(model.page.items ?? [], id: \.key) { row in
              if let entries = row.entries {
                ScrollView(.horizontal) {
                  LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(entries) { pile in
                      if let latest = pile.versions.first {
                        let card = LibraryCard(session: session, pile: pile, file: latest.file)
                        Group {
                          if pile.pdf || ["photo", "widget"].contains(pile.family)
                            || latest.file.kind == "markdown" || latest.file.kind == "csv"
                          {
                            Button {
                              if pile.chat(in: session) == nil {
                                missing = true
                              } else {
                                opened = pile
                              }
                            } label: {
                              card
                            }
                          } else {
                            FileMenu(session: session, pile: pile, latest: latest.file) {
                              jump(pile, latest.message)
                            } label: {
                              card
                            }
                          }
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                          Button(t("Show in conversation")) { jump(pile, latest.message) }
                        }
                      }
                    }
                  }.scrollTargetLayout().padding(.vertical, 6)
                }.contentMargins(.horizontal, 16).scrollIndicators(.hidden)
                  .scrollTargetBehavior(.viewAligned)
              } else if let id = row.spaceId {
                HStack {
                  Text(t("Could not load {name}", ["name": row.name ?? ""]))
                  Spacer()
                  retry(id)
                }.padding(.horizontal)
              } else {
                HStack {
                  if let icon = row.icon, let image = UIImage(named: icon + ".webp") {
                    Image(uiImage: image).resizable().scaledToFit().frame(width: 28, height: 28)
                  }
                  Text(row.title ?? row.name ?? "").font(
                    row.title == nil ? .title2.bold() : .headline)
                  if let count = row.count {
                    Text(count, format: .number).foregroundStyle(.secondary)
                  }
                }.accessibilityAddTraits(.isHeader).padding(.horizontal)
              }
            }
          default: ProgressView().frame(maxWidth: .infinity)
          }
        }.padding(.bottom)
      }
      .scrollPosition($position).aboveBar()
      .navigationTitle(t("Library"))
      .navigationDestination(for: Match.self) { hit in
        ThreadView(conversation: session.conversation(with: hit.chat), entry: hit.messageId)
      }
      .refreshable { await model.load(session, filter: filter) }
      .task(id: [filter] + ids + [Language.shared.code]) {
        await model.load(session, filter: filter)
      }
      .fullScreenCover(
        item: $opened,
        onDismiss: {
          if let pending {
            path = [pending]
            self.pending = nil
          }
        }
      ) { pile in
        if let chat = pile.chat(in: session), let media = session.media {
          LibraryViewer(pile: pile, chat: chat, media: media) { message in
            if let message { jump(pile, message) }
            opened = nil
          }
        }
      }
      .onChange(of: opened?.chat(in: session)) {
        if let opened, opened.chat(in: session) == nil {
          self.opened = nil
          missing = true
        }
      }
      .alert(t("Could not open message"), isPresented: $missing) { Button(t("OK")) {} }
    }
    .tint(Tokens.primary)
    .onChange(of: taps) { if path.isEmpty { position.scrollTo(edge: .top) } else { path = [] } }
  }

  private func retry(_ id: String?) -> some View {
    Button(t("Retry")) { Task { await model.load(session, filter: filter, retry: id) } }
      .buttonStyle(.glass).controlSize(.large)
  }

  private func jump(_ pile: LibraryPile, _ message: String) {
    guard let chat = pile.chat(in: session) else {
      missing = true
      return
    }
    session.select(pile.space)
    let hit = Match(
      id: pile.id, kind: "file", title: "", snippet: "", chat: chat, messageId: message)
    if opened == nil { path = [hit] } else { pending = hit }
  }
}

private struct LibraryCard: View {
  let session: Session
  let pile: LibraryPile
  let file: Artifact
  @State private var photo: UIImage?
  @State private var excerpt = [[String]]()
  private var count: Int { pile.versions.count }
  private var meta: String {
    count > 1 ? t("{count} versions", ["count": count]) : pile.author ?? file.when ?? ""
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      let paper = RoundedRectangle(cornerRadius: Tokens.thumbRadius)
      ZStack {
        paper.fill(pile.family == "paper" || pile.family == "grid" ? Tokens.paper : Tokens.card)
        if pile.family == "widget", let chat = pile.chat(in: session), let media = session.media {
          Widget(file: file, chat: chat, media: media, mode: .preview)
            .frame(
              width: Tokens.widgetWidth,
              height: Tokens.libraryPreview * Tokens.widgetWidth / Tokens.libraryCard
            )
            .scaleEffect(Tokens.libraryCard / Tokens.widgetWidth).allowsHitTesting(false)
        } else if let photo {
          Image(uiImage: photo).resizable().scaledToFill()
        } else if pile.family == "grid", !excerpt.isEmpty {
          VStack(spacing: 0) {
            ForEach(excerpt.indices, id: \.self) { i in
              HStack(spacing: 2) {
                ForEach(excerpt[i].indices, id: \.self) { j in
                  Text(verbatim: excerpt[i][j]).lineLimit(1).frame(
                    maxWidth: .infinity, alignment: .leading)
                }
              }.fontWeight(i == 0 ? .bold : nil).padding(.vertical, 4)
              Tokens.paperRule.frame(height: Tokens.hairline)
            }
          }.font(.caption2).foregroundStyle(Tokens.paperText).padding(8)
            .frame(maxHeight: .infinity, alignment: .top)
        } else if pile.family == "paper" {
          VStack(alignment: .leading, spacing: 5) {
            Text(excerpt.first?.first ?? (file.name as NSString).deletingPathExtension)
              .font(.caption.bold()).lineLimit(3).foregroundStyle(Tokens.paperInk)
            if excerpt.count > 1 {
              ForEach(excerpt.indices.dropFirst(), id: \.self) { i in
                Text(verbatim: excerpt[i][0]).font(.caption2).lineLimit(1).foregroundStyle(
                  Tokens.paperText)
              }
            } else {
              ForEach([92, 78, 86, 64, 40], id: \.self) { width in
                Capsule().fill(Tokens.paperRule).frame(width: CGFloat(width), height: 4)
              }
            }
          }.multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(10)
        } else {
          Image(
            systemName: pile.family == "grid"
              ? "tablecells" : pile.family == "photo" ? "photo" : "doc"
          )
          .font(.largeTitle).foregroundStyle(.secondary)
        }
      }
      .frame(width: Tokens.libraryCard, height: Tokens.libraryPreview)
      .clipShape(paper).overlay(paper.strokeBorder(Tokens.border))
      .background {
        if count > 1 { paper.fill(Tokens.muted).offset(y: -5).padding(.horizontal, 5) }
      }
      .accessibilityHidden(true)
      Text(file.name).font(.subheadline.weight(.medium)).lineLimit(2).multilineTextAlignment(
        .leading)
      Text(meta).font(.caption).foregroundStyle(.secondary).lineLimit(1)
    }
    .frame(width: Tokens.libraryCard, alignment: .leading)
    .task(id: file) {
      guard let media = session.media, let chat = pile.chat(in: session) else { return }
      if pile.family == "photo" {
        photo = try? await media.picture(
          file, in: chat, filling: CGSize(width: 450, height: 555), .middle)
      } else if pile.family != "widget", file.kind != nil,
        let url = try? await media.file(file, in: chat)
      {
        excerpt = (try? await Document.excerpt(url, file.kind)) ?? []
      }
    }
  }
}

private struct FileMenu<Label: View>: View {
  let session: Session
  let pile: LibraryPile
  let latest: Artifact
  let jump: () -> Void
  @ViewBuilder let label: () -> Label
  @State private var choice: Artifact?
  @State private var share: Artifact?
  @State private var failed = false

  var body: some View {
    Menu {
      Button(t("Open")) { choice = latest }
      if pile.versions.count > 1 {
        Menu(t("Versions")) {
          ForEach(pile.versions.indices, id: \.self) { i in
            Button(pile.label(i)) { choice = pile.versions[i].file }
          }
        }
      }
      Button(t("Show in conversation"), action: jump)
    } label: {
      label()
    }
    .overlay { if choice != nil { ProgressView() } }
    .task(id: choice) {
      guard let choice else { return }
      do {
        guard let media = session.media, let chat = pile.chat(in: session) else {
          throw Failure.invalid
        }
        _ = try await media.file(choice, in: chat)
        try Task.checkCancellation()
        share = choice
      } catch {
        if Task.isCancelled { return }
        failed = true
      }
      self.choice = nil
    }
    .sheet(item: $share) { file in
      if let media = session.media { ShareFile(url: media.place(file)) }
    }
    .alert(t("Could not open file"), isPresented: $failed) { Button(t("OK")) {} }
  }
}

private struct ShareFile: UIViewControllerRepresentable {
  let url: URL
  func makeUIViewController(context: Context) -> UIActivityViewController {
    UIActivityViewController(activityItems: [url], applicationActivities: nil)
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
