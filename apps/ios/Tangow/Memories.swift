import SwiftUI

struct MemoryRecord: Decodable, Identifiable {
  struct Source: Decodable, Hashable {
    let botId: String
    let messageId, spaceId, botName: String?
  }
  let id, text, scope, createdAt: String
  let origin: String?
  let source: Source?
  let canDelete: Bool
}

@MainActor @Observable final class MemoryList {
  let removed = RemovedMemories()
  private(set) var records: [MemoryRecord]?
  private(set) var notes: [MemoryDoc]?
  private(set) var emptyTeam = false
  private(set) var deleting = false
  private(set) var error: String?
  private(set) var failed = false
  private(set) var notesFailed = false
  var source: MemoryRecord.Source?
  private var generation = 0
  private var recordRead = 0

  func load(_ page: BotModel) async {
    generation += 1
    let start = generation
    async let rows: Void = readRecords(page)
    async let sharing: Void = readSharing(page, start)
    notesFailed = false
    let result: [MemoryDoc]? = try? await page.rpc("memory/list")
    if page.current && generation == start && !Task.isCancelled {
      if let result { notes = result }
      notesFailed = result == nil
    }
    _ = await (rows, sharing)
  }

  private func readSharing(_ page: BotModel, _ start: Int) async {
    struct Sharing: Decodable { let showEmptyTeam: Bool }
    guard !page.id.isEmpty else { return }
    let result: Sharing? = try? await page.rpc("bots/sharing")
    if page.current && generation == start && !Task.isCancelled {
      emptyTeam = result?.showEmptyTeam == true
    }
  }

  func readRecords(_ page: BotModel) async {
    guard !Task.isCancelled, page.current else { return }
    recordRead += 1
    let start = recordRead
    failed = false
    let result: [MemoryRecord]? = try? await page.rpc("memory/listRecords")
    guard page.current, start == recordRead, !Task.isCancelled else { return }
    if let result { records = result }
    failed = result == nil
    if let pending, let result {
      error = result.contains { $0.id == pending } ? refusal : nil
      if error == nil { self.pending = nil }
    }
  }

  private var pending: String?
  private var refusal = ""

  func forget(_ id: String, on page: BotModel) async {
    struct Reply: Decodable { let ok: Bool }
    guard page.current, !deleting, records?.contains(where: { $0.id == id && $0.canDelete }) == true
    else { return }
    deleting = true
    defer { deleting = false }
    error = nil
    pending = nil
    do {
      let _: Reply = try await page.rpc("memory/delete", ["id": id])
      recordRead += 1
      records?.removeAll { $0.id == id }
    } catch {
      guard page.current else { return }
      pending = id
      refusal = settingsFailure(error, t("Could not delete memory"))
      records = nil
      await readRecords(page)
    }
  }
}

struct PersonalMemory: View {
  @State private var page: BotModel
  @State private var document: MemoryDoc?
  @State private var expanded = Set<String?>()
  let list: AccountMemory
  @Environment(\.scenePhase) private var phase
  @State private var detail: String?
  @Environment(\.dismiss) private var dismiss
  @State private var models: ModelStore
  @State private var saved: ModelChoice?
  let open: (MemoryRecord.Source) -> Void
  init(session: Session, open: @escaping (MemoryRecord.Source) -> Void) {
    list = session.account.memories
    _page = State(initialValue: BotModel(session, id: ""))
    _models = State(initialValue: ModelStore(session, accountOnly: true))
    self.open = open
  }
  var body: some View {
    List {
      if page.current {
        NightSettings(page: page, night: list.night, choices: models.data?.night)
        if let memory = models.data?.memory {
          Section {
            NavigationLink {
              ModelPicker(
                title: t("Search model"), options: memory.options,
                selection: saved?.value ?? memory.value
              ) { key in
                _ = try await models.api.raw("preferences/update", ["memoryModel": key])
                saved = memory.options.first { $0.value == key }
              }
            } label: {
              LabeledContent(t("Search model"), value: saved?.label ?? memory.label)
            }
          }
        }
        if let error = models.error { SettingsError(message: error) }
        if list.failed {
          Button(t("Retry")) { Task { await list.load(page) } }
        } else if list.groups == nil {
          ProgressView(t("Loading…"))
        }
        ForEach(list.groups ?? []) { group in
          Section(group.spaceName.map { t("About {spaceName}", ["spaceName": $0]) } ?? t("About you")) {
            let count = group.lines.count
            let limit = expanded.contains(group.id) ? count : group.preview
            if count == 0 { Text(t("Nothing yet")).foregroundStyle(.secondary) }
            ForEach(group.lines.prefix(limit)) { line in
              Button {
                if let row = line.record { detail = row.id } else { document = line.note }
              } label: {
                HStack {
                  VStack(alignment: .leading) {
                    Text(verbatim: line.record?.text ?? line.note?.path ?? "")
                      .fixedSize(horizontal: false, vertical: true)
                    if let reason = list.errors[line.id] { SettingsError(message: reason) }
                  }
                  Spacer()
                  Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                }.frame(minHeight: 44).contentShape(Rectangle())
              }.buttonStyle(.plain)
            }
            if limit < count {
              Button(t("Show all {count}", ["count": String(count)])) { expanded.insert(group.id) }
            }
          }
        }
        if list.night.displayed { Findings(page: page, list: list.night.findings) }
      }
    }.aboveBar().navigationTitle(t("Memory")).tint(Tokens.primary)
      .task(id: list.night.status?.enabled == true && phase == .active) {
        if list.night.status?.enabled == true && phase == .active {
          async let apps: Void = list.night.apps.load(page)
          await list.night.findings.load(page)
          await apps
        }
      }
      .navigationDestination(item: $detail) { id in
        MemoryDetail(page: page, list: list, id: id, open: open)
      }
      .onChange(of: page.current) {
        if !page.current {
          document = nil
          dismiss()
        }
      }
      .task(id: phase == .active && document == nil) {
        if phase == .active && document == nil { await list.night.read(page) }
      }
      .task(id: phase == .active && document == nil && list.night.status?.running == true) {
        while phase == .active && document == nil && list.night.status?.running == true && page.current {
          do { try await Task.sleep(for: .seconds(5)) } catch { return }
          await list.night.read(page)
        }
      }
      .task { if models.data == nil { await models.refresh() } }
      .task(id: page.memoryVersion) { await list.load(page) }
      .sheet(item: $document, onDismiss: { page.memoryVersion += 1 }) {
        FreshMemory(page: page, id: $0.id, legacySpace: $0.legacySpace)
      }
  }
}

private struct MemoryDetail: View {
  let page: BotModel
  let list: AccountMemory
  let id: String
  let open: (MemoryRecord.Source) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var confirm = false
  @State private var closing: MemoryRecord?

  var body: some View {
    List {
      if list.failed {
        Button(t("Retry")) { Task { await list.load(page) } }
      }
      if let row = closing ?? list.record(id) {
        Section {
          VStack(alignment: .leading) {
            Text(verbatim: row.text).textSelection(.enabled)
            memoryDate(row.createdAt, origin: row.origin)
          }
          if let source = row.source {
            Button(t("Open in chat")) {
              open(source)
              if let space = source.spaceId { page.session.select(space) }
            }.accessibilityLabel(t("Open in chat") + " " + row.text)
          }
          if row.canDelete {
            Button(t("Delete"), role: .destructive) { confirm = true }
              .disabled(list.deleting)
              .accessibilityLabel(t("Delete {name}", ["name": row.text]))
              .alert(t("Delete this memory?"), isPresented: $confirm) {
                Button(t("Cancel"), role: .cancel) {}
                Button(t("Delete"), role: .destructive) {
                  closing = row
                  Task { await list.forget(id, on: page) }
                  dismiss()
                }
              }
          }
        }
      } else if !list.failed {
        Text(t("Nothing yet")).foregroundStyle(.secondary)
      }
    }.aboveBar().navigationTitle(t("Memory")).tint(Tokens.primary)
      .task { await list.load(page) }
  }
}

struct MemoryGroups: View {
  let page: BotModel
  @Binding var document: MemoryDoc?
  private var list: MemoryList { page.memories }

  var body: some View {
    if list.failed || list.notesFailed {
      Button(t("Retry")) {
        Task {
          if list.notesFailed { await list.load(page) } else { await list.readRecords(page) }
        }
      }
    } else if list.records == nil || list.notes == nil {
      ProgressView(t("Loading…"))
    }
    if let error = list.error { SettingsError(message: error) }
    section("bot", t("Memory"), notes: notes("bot"), empty: true)
    section("team", t("Team memory"), notes: notes("team"), empty: list.emptyTeam)
  }

  private func notes(_ scope: String) -> [MemoryDoc] {
    list.notes?.filter { $0.scope == scope } ?? []
  }

  @ViewBuilder private func section(
    _ scope: String, _ title: String, notes: [MemoryDoc] = [], empty: Bool = false
  ) -> some View {
    let rows = list.records?.filter { $0.scope == scope } ?? []
    let removed = scope == "bot" && page.supportsRemoved
    let hasRemoved = removed && (list.removed.failed || !list.removed.rows.isEmpty)
    if hasRemoved || !rows.isEmpty || !notes.isEmpty || (empty && list.records != nil && list.notes != nil) {
      Section(title) {
        if rows.isEmpty && notes.isEmpty && !hasRemoved {
          Text(t("Nothing remembered yet")).foregroundStyle(.secondary)
        }
        ForEach(rows) { row in MemoryRow(page: page, row: row) }
        ForEach(notes) { doc in
          Button {
            document = doc
          } label: {
            HStack {
              VStack(alignment: .leading) {
                Text(doc.path)
                memoryDate(doc.updatedAt)
              }
              Spacer()
              Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
            }.frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain)
        }
        if removed { RemovedRows(page: page, list: list.removed).tint(Tokens.primary) }
      }
    }
  }
}

@ViewBuilder private func memoryDate(_ raw: String, origin: String? = nil) -> some View {
  let date = botDate(raw) ?? (try? Date(raw, strategy: .iso8601))
  let stamp = date?.formatted(.dateTime.day().month().year().locale(Language.shared.locale))
  let parts = [origin, stamp].compactMap { $0 }.filter { !$0.isEmpty }
  if !parts.isEmpty {
    Text(verbatim: parts.joined(separator: ", "))
      .font(.footnote).foregroundStyle(.secondary)
  }
}

private struct MemoryRow: View {
  let page: BotModel
  let row: MemoryRecord
  @State private var confirm = false

  var body: some View {
    VStack(alignment: .leading) {
      Text(verbatim: row.text).lineLimit(nil).fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
      memoryDate(row.createdAt, origin: row.origin)
      HStack {
        if let source = row.source {
          Button {
            page.memories.source = source
          } label: {
            Text(t("Open in chat")).frame(minHeight: 44)
          }
          .accessibilityLabel(t("Open in chat") + " " + row.text)
        }
        if row.canDelete {
          Spacer()
          Button {
            confirm = true
          } label: {
            Text(t("Delete")).fontWeight(row.scope == "bot" ? .semibold : .regular).frame(minHeight: 44)
          }
          .disabled(page.memories.deleting)
          .accessibilityLabel(t("Delete {name}", ["name": row.text]))
          .alert(t("Delete this memory?"), isPresented: $confirm) {
            Button(t("Cancel"), role: .cancel) {}
            Button(t("Delete"), role: .destructive) {
              Task { await page.memories.forget(row.id, on: page) }
            }
          }
        }
      }.buttonStyle(.borderless).tint(Tokens.primary).controlSize(.large)
    }
  }
}

extension View {
  func memoryDestination(_ page: BotModel) -> some View {
    @Bindable var list = page.memories
    return navigationDestination(item: $list.source) { source in
      MemoryChat(session: page.session, source: source)
    }
  }
}

struct MemoryChat: View {
  let session: Session
  let source: MemoryRecord.Source
  var body: some View {
    if let chat = session.roster[source.botId], !chat.isGroup, chat.spaceId == (source.spaceId ?? session.selected) {
      ThreadView(conversation: session.conversation(with: chat), entry: source.messageId)
    } else {
      Text(t("Could not load this chat"))
    }
  }
}
