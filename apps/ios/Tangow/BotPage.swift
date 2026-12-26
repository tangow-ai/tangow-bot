import SwiftUI

struct BotPage: View {
  enum Tab { case activity, knowledge, settings }
  @State private var page: BotModel
  @State private var tab: Tab
  @State private var report: BotActivity.Item?
  @State private var descriptionOpen = false
  @State private var document: MemoryDoc?
  @State private var revision = 0
  @State private var deleting = false
  @FocusState private var field: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @Environment(\.dynamicTypeSize) private var size

  init(_ session: Session, _ chat: Chat, settings: Bool = false) {
    _page = State(initialValue: BotModel(session, id: chat.id, chat: chat))
    _tab = State(initialValue: settings ? .settings : .activity)
  }

  var body: some View {
    List {
      if let bot = page.profile {
        VStack(spacing: 4) {
          Portrait(
            character: bot.avatar, status: bot.status, working: bot.working, size: 88, live: true)
          edit("name", t("Name")).font(.title2.bold())
          edit("title", t("What it does, in one line")).foregroundStyle(.secondary)
          if size.isAccessibilitySize {
            tabs.pickerStyle(.menu).labelsHidden()
          } else {
            tabs.pickerStyle(.segmented).padding(.top)
          }
        }
        .multilineTextAlignment(.center)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
        switch tab {
        case .activity: BotHistory(page: page, report: $report)
        case .knowledge: Knowledge(page: page, document: $document).id(revision)
        case .settings:
          Section(t("Description")) {
            Button {
              descriptionOpen = true
            } label: {
              HStack {
                Text(bot.description.isEmpty ? t("Description") : bot.description).lineLimit(4)
                Spacer()
                Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
              }.contentShape(Rectangle())
            }.buttonStyle(.plain)
          }
        }
      } else if page.failed {
        Button(t("Try again.")) { Task { await page.read() } }
      } else {
        ProgressView(t("Loading…"))
      }
    }
    .aboveBar()
    .contentMargins(.top, 0, for: .scrollContent)
    .scrollContentBackground(.hidden).background(Ambient())
    .scrollDismissesKeyboard(.immediately)
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: field) { old, _ in if let old { Task { await page.save(old) } } }
    .onDisappear { if let field { Task { await page.save(field) } } }
    .onChange(of: page.gone || !page.current) {
      if page.gone || !page.current {
        document = nil
        report = nil
        descriptionOpen = false
        dismiss()
      }
    }
    .task(id: tab) {
      if tab == .activity && page.profile != nil { await page.loadActivity() }
    }
    .task(id: phase) {
      guard phase == .active else { return }
      while !Task.isCancelled {
        let working = page.profile?.working
        await page.read()
        if working == true && page.profile?.working == false { revision += 1 }
        if tab == .activity && page.profile != nil { await page.loadActivity() }
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }
    .sheet(isPresented: $descriptionOpen) { BotEditor(page: page, doc: nil) }
    .sheet(item: $report) { RunReport(page: page, item: $0) }
    .sheet(item: $document, onDismiss: { revision += 1 }) { BotEditor(page: page, doc: $0) }
    .toolbar {
      if !page.locked, page.session.primary?.id != page.id {
        Menu(t("Actions for {name}", ["name": page.value("name")]), systemImage: "ellipsis") {
          Button(t("Archive"), systemImage: "archivebox") {
            Task { await page.remove(memories: nil) }
          }
          Button(t("Delete…"), systemImage: "trash", role: .destructive) { deleting = true }
        }.disabled(page.busy)
      }
    }
    .alert(t("Delete {name}?", ["name": page.value("name")]), isPresented: $deleting) {
      Button(t("Keep memories")) { Task { await page.remove(memories: false) } }
      Button(t("Delete memories too"), role: .destructive) {
        Task { await page.remove(memories: true) }
      }
      Button(t("Cancel"), role: .cancel) {}
    } message: {
      Text(
        t(
          "Its conversation, files, and routines will be permanently deleted. What should happen to its memories?"
        ))
    }
    .alert(
      page.issue ?? "",
      isPresented: Binding(get: { page.issue != nil }, set: { _ in page.issue = nil })
    ) {}
  }

  private var tabs: some View {
    Picker(t("Bot settings"), selection: $tab) {
      Text(t("Activity")).tag(Tab.activity)
      Text(t("Knowledge")).tag(Tab.knowledge)
      Text(t("Settings")).tag(Tab.settings)
    }
  }

  @ViewBuilder private func edit(_ key: String, _ prompt: String) -> some View {
    if page.locked {
      Text(page.value(key))
    } else {
      TextField(
        prompt, text: Binding(get: { page.value(key) }, set: { page.edit(key, $0) }),
        axis: .vertical
      )
      .focused($field, equals: key)
      .disabled(page.saving.contains(key))
      .frame(minHeight: 44)
      .accessibilityLabel(key == "title" ? t("Title") : prompt)
      if page.errors.contains(key) {
        Button(t("Try again.")) { Task { await page.save(key) } }.buttonStyle(.borderless)
      }
    }
  }
}
