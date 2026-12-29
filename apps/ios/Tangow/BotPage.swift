import SwiftUI

struct BotPage: View {
  enum Tab: Int, CaseIterable { case activity, routines, knowledge, settings }
  @State private var page: BotModel
  @State private var tab: Tab
  private let fromThread: Bool
  @State private var destination: Chat?
  @State private var pending: Chat?
  @State private var jump = ""
  @State private var report: BotActivity.Item?
  @State private var editor: BotSettings.Editor?
  @State private var appearance = false
  @State private var document: MemoryTarget?
  @State private var memorySource: MemoryRecord.Source?
  @State private var revision = 0
  @State private var sharing = false
  @State private var clearing = false
  @State private var deleting = false
  @FocusState private var field: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @Environment(\.dynamicTypeSize) private var size

  init(_ session: Session, _ chat: Chat, settings: Bool = false, fromThread: Bool = false) {
    self.fromThread = fromThread
    _page = State(initialValue: BotModel(session, id: chat.id, chat: chat))
    _tab = State(initialValue: settings ? .settings : .activity)
  }

  var body: some View {
    List {
      if let bot = page.profile {
        VStack(spacing: 4) {
          Button {
            appearance = true
          } label: {
            Portrait(
              character: bot.avatar, status: bot.status, working: bot.working, size: 88, live: true)
          }.buttonStyle(.plain).disabled(page.locked).accessibilityLabel(t("Appearance"))
          ChoiceStatus(page: page, field: "avatarCharacter").buttonStyle(.borderless)
          edit("name", t("Name")).font(.title2.bold())
          edit("title", t("What it does, in one line")).foregroundStyle(.secondary)
          if size.isAccessibilitySize {
            tabs.pickerStyle(.menu).labelsHidden().tint(Tokens.primary)
          } else {
            BotSegments(selection: $tab, labels: labels).padding(.top)
          }
        }
        .multilineTextAlignment(.center)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
        switch tab {
        case .activity: BotHistory(page: page, report: $report, write: { editor = .instructions })
        case .routines: Routines(page: page).tint(Tokens.primary)
        case .knowledge: Knowledge(page: page, document: $document).id(revision)
        case .settings:
          BotSettings(page: page, editor: $editor)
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
        editor = nil
        sharing = false
        appearance = false
        dismiss()
      }
    }
    .onChange(of: page.session.primary?.id) { _, id in page.viewerPrimary = id }
    .task { await page.routines.read(page) }
    .task(id: tab == .knowledge ? page.memoryVersion + revision : nil) {
      if tab == .knowledge { await page.memories.load(page) }
    }
    .task(id: tab == .knowledge && page.supportsRemoved ? page.memoryVersion + revision : nil) {
      if tab == .knowledge { await page.memories.removed.load(page) }
    }
    .task(id: tab) {
      if tab == .activity && page.profile != nil { await page.loadActivity() }
    }
    .task(id: phase) {
      guard phase == .active else { return }
      var first = true
      var tick = false
      while !Task.isCancelled {
        let status = page.profile?.status
        await page.read()
        if !page.viewerLoaded { await page.readViewer() }
        let changed = status != page.profile?.status
        if changed && status != nil {
          revision += 1
          await page.routines.read(page)
        }
        let active = page.profile?.working == true || page.activity?.days.first?.id == ""
        if tab == .activity && page.profile != nil && (first || changed || (tick && active)) {
          await page.loadActivity()
          tick = false
        } else {
          tick.toggle()
        }
        first = false
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }

    .sheet(
      item: Binding(get: { page.selectedSkill }, set: { page.selectedSkill = $0 }),
      onDismiss: { revision += 1 }
    ) { BotSkillEditor(page: page, id: $0.id) }
    .sheet(item: $editor) { FreshText(page: page, field: $0.rawValue) }
    .sheet(isPresented: $appearance) {
      NavigationStack {
        BotAppearance(page: page).navigationTitle(t("Appearance")).navigationBarTitleDisplayMode(
          .inline
        )
        .toolbar { Button(t("Done")) { appearance = false } }
      }.presentationDetents([.large])
    }
    .memoryDestination(page)
    .navigationDestination(item: $destination) { chat in
      ThreadView(conversation: page.session.conversation(with: chat), entry: jump)
    }
    .sheet(
      item: $report,
      onDismiss: {
        guard let chat = pending, page.current, !page.gone else { return }
        pending = nil
        if fromThread && chat.id == page.id {
          dismiss()
          Task { await page.session.conversation(with: chat).locate(jump) }
        } else {
          destination = chat
        }
      }
    ) { item in
      RunReport(page: page, item: item) { chat, entry in
        pending = chat
        jump = entry
        report = nil
      }
    }
    .sheet(item: $document, onDismiss: {
      revision += 1
      if page.current { page.memories.source = memorySource }
      memorySource = nil
    }) { target in
      FreshMemory(page: page, target: target) { memorySource = $0 }
    }
    .sheet(isPresented: $sharing, onDismiss: { revision += 1 }) { BotShare(page: page) }
    .toolbar {
      if !page.locked {
        Menu(t("Actions for {name}", ["name": page.value("name")]), systemImage: "ellipsis") {
          if page.canShare { Button(t("Share")) { sharing = true } }
          if !page.isPrimary && page.personal && page.profile?.topLevel == true {
            Button(t("Set as primary bot")) { Task { await page.makePrimary() } }
          }
          Button(t("Clear conversation"), role: .destructive) { clearing = true }
          if !page.isPrimary {
            Button(t("Archive"), systemImage: "archivebox") {
              Task { await page.remove(memories: nil) }
            }
            Button(t("Delete…"), systemImage: "trash", role: .destructive) { deleting = true }
          }
        }.disabled(page.busy)
      }
    }
    .confirmClear($clearing) {
      guard let chat = page.chat, !page.locked else { return }
      let conversation = page.session.conversation(with: chat)
      page.busy = true
      Task {
        defer { page.busy = false }
        await conversation.clearConversation()
        page.issue = conversation.refusal
      }
    }
    .confirmBotRemoval(page.value("name"), deleting: $deleting) { memories in
      Task { await page.remove(memories: memories) }
    }
    .alert(t("Set {name} as primary bot?", ["name": page.value("name")]),
      isPresented: Bindable(page).confirmPrimary) {
      Button(t("Cancel"), role: .cancel) {}
      Button(t("Set as primary")) { Task { await page.makePrimary(stopSharing: true) } }
    } message: {
      Text(t("{name} will no longer be shared. Other people will lose access.",
        ["name": page.value("name")]))
    }
    .alert(
      page.issue ?? "",
      isPresented: Binding(get: { page.issue != nil }, set: { _ in page.issue = nil })
    ) {
      if let consent = page.retryConsent {
        Button(t("Cancel"), role: .cancel) { page.retryConsent = nil }
        Button(t("Retry")) { Task { await page.makePrimary(stopSharing: consent) } }
      }
    }
  }

  private var labels: [String] {
    [
      t("Activity") + (page.routines.list?.rows.contains(where: { $0.failed }) == true ? " •" : ""),
      t("Routines"), t("Knowledge"), t("Settings"),
    ]
  }

  private var tabs: some View {
    Picker(t("Bot settings"), selection: $tab) {
      ForEach(Tab.allCases, id: \.self) { Text(labels[$0.rawValue]).tag($0) }
    }
  }

  @ViewBuilder private func edit(_ key: String, _ prompt: String) -> some View {
    if page.locked {
      Text(page.value(key))
    } else {
      TextField(
        prompt,
        text: Binding(
          get: { page.value(key) },
          set: {
            page.edit(key, $0)
            if $0.contains(where: \.isNewline) { field = nil }
          }),
        axis: .vertical
      )
      .submitLabel(.done).onSubmit { field = nil }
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

/// SwiftUI gives every segment the same width, truncating longer translations.
private struct BotSegments: UIViewRepresentable {
  @Binding var selection: BotPage.Tab
  let labels: [String]

  func makeUIView(context: Context) -> UISegmentedControl {
    let control = UISegmentedControl(items: labels)
    control.apportionsSegmentWidthsByContent = true
    control.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    control.addAction(
      UIAction { [weak control, binding = $selection] _ in
        if let control, let tab = BotPage.Tab(rawValue: control.selectedSegmentIndex) {
          binding.wrappedValue = tab
        }
      }, for: .valueChanged)
    return control
  }

  func updateUIView(_ control: UISegmentedControl, context: Context) {
    for (index, label) in labels.enumerated() where control.titleForSegment(at: index) != label {
      control.setTitle(label, forSegmentAt: index)
    }
    if let segment = control.accessibilityElement(at: 0) as? NSObject {
      segment.accessibilityLabel =
        labels[0].hasSuffix(" •") ? t("Activity, last run failed") : t("Activity")
    }
    control.selectedSegmentIndex = selection.rawValue
  }
}

extension View {
  func confirmBotRemoval(_ name: String, deleting: Binding<Bool>, remove: @escaping (Bool) -> Void) -> some View {
    alert(t("Delete {name}?", ["name": name]), isPresented: deleting) {
      Button(t("Keep memories")) { remove(false) }
      Button(t("Delete memories too"), role: .destructive) {
        remove(true)
      }
      Button(t("Cancel"), role: .cancel) {}
    } message: {
      Text(
        t(
          "Its conversation, files, and routines will be permanently deleted. What should happen to its memories?"
        ))
    }
  }
}
