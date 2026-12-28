import SwiftUI

struct NightSpace: Decodable, Identifiable {
  struct App: Decodable, Identifiable {
    let id, name, kind, label: String
    let accountName: String?
    var nightRead: Bool
    var key: String { kind + "/" + id }
  }
  let id: String
  let label: String?
  var apps: [App]
}

struct Finding: Decodable, Identifiable {
  let id, text, names, date: String
}

private struct NightReceipt: Decodable { let ok: Bool }

@MainActor @Observable final class NightRows<Row: Decodable & Sendable> {
  private let path: String
  private(set) var rows = [Row]()
  private(set) var failed = false
  private(set) var saving = false
  private(set) var error: (key: String, message: String)?
  private var generation = 0
  private var stillPending: (([Row]) -> Bool)?

  init(_ path: String) { self.path = path }

  func load(_ page: BotModel) async {
    if !saving { await read(page) }
  }

  private func read(_ page: BotModel) async {
    guard page.current, !Task.isCancelled else { return }
    generation += 1
    let start = generation
    do {
      let fresh: [Row]
      do { fresh = try await page.rpc(path) }
      catch Failure.missingRoute { fresh = [] }
      guard start == generation, page.current, !Task.isCancelled else { return }
      rows = fresh
      failed = false
      if stillPending?(fresh) == false { error = nil; stillPending = nil }
    } catch {
      if start == generation && page.current && !Task.isCancelled { failed = true }
    }
  }

  func toggle(_ app: NightSpace.App, on page: BotModel, to enabled: Bool) async where Row == NightSpace {
    guard page.current, !saving, !failed,
      let group = rows.firstIndex(where: { $0.apps.contains { $0.key == app.key } }),
      let index = rows[group].apps.firstIndex(where: { $0.key == app.key }),
      rows[group].apps[index].nightRead != enabled else { return }
    generation += 1
    saving = true
    defer { saving = false }
    error = nil
    stillPending = nil
    rows[group].apps[index].nightRead = enabled
    do {
      let receipt: NightReceipt = try await page.rpc("memory/setNightRead", [
        "id": app.id, "kind": app.kind, "nightRead": String(enabled),
      ])
      guard receipt.ok else { throw Failure.server }
    } catch {
      guard page.current else { return }
      rows[group].apps[index].nightRead = !enabled
      stillPending = { spaces in
        spaces.contains { $0.apps.contains { $0.key == app.key && $0.nightRead != enabled } }
      }
      if !NightReview.refused(error) {
        await read(page)
        if failed { rows = []; return }
      }
      if stillPending?(rows) == true {
        self.error = (app.key, settingsFailure(error, t("Could not save")))
      }
    }
  }

  func resolve(_ id: String, save: Bool, on page: BotModel) async where Row == Finding {
    guard page.current, !saving, rows.contains(where: { $0.id == id }) else { return }
    generation += 1
    saving = true
    defer { saving = false }
    error = nil
    stillPending = nil
    do {
      let receipt: NightReceipt = try await page.rpc(
        save ? "memory/promoteObservation" : "memory/dismissObservation", ["id": id])
      guard receipt.ok else { throw Failure.server }
      rows.removeAll { $0.id == id }
    } catch {
      guard page.current else { return }
      await read(page)
      if rows.contains(where: { $0.id == id }) {
        stillPending = { $0.contains { $0.id == id } }
        if !failed {
          self.error = (id, settingsFailure(error, save ? t("Could not save") : t("Could not delete memory")))
        }
        return
      }
    }
    await page.session.account.memories.load(page)
  }
}

struct NightAppsLink: View {
  let page: BotModel
  let list: NightRows<NightSpace>

  var body: some View {
    let apps = list.rows.flatMap(\.apps)
    if !apps.isEmpty {
      let enabled = apps.count(where: \.nightRead)
      let format = IntegerFormatStyle<Int>.number.locale(Language.shared.locale)
      NavigationLink {
        List {
          ForEach(list.rows) { space in
            Section {
              ForEach(space.apps, id: \.key) { app in
                Toggle(isOn: Binding(get: { app.nightRead }, set: { value in
                  Task { await list.toggle(app, on: page, to: value) }
                })) {
                  VStack(alignment: .leading) {
                    Text(verbatim: app.name)
                    if let account = app.accountName {
                      Text(verbatim: account).font(.footnote).foregroundStyle(.secondary)
                    }
                  }
                }.accessibilityLabel(app.label).disabled(list.saving || list.failed)
                if let error = list.error, error.key == app.key {
                  SettingsError(message: error.message)
                  if !list.failed {
                    Button(t("Retry")) { Task { await list.toggle(app, on: page, to: !app.nightRead) } }
                  }
                }
              }
            } header: {
              if let label = space.label { Text(verbatim: label) }
            }
          }
          retry
        }.aboveBar().navigationTitle(t("Apps read at night")).tint(Tokens.primary)
          .task { await list.load(page) }
      } label: {
        LabeledContent(t("Apps"), value: enabled == apps.count ? t("All") :
          t("{enabled} of {total}", ["enabled": enabled.formatted(format), "total": apps.count.formatted(format)]))
      }
    }
    retry
  }

  @ViewBuilder private var retry: some View {
    if list.failed {
      Button(t("Could not load · Retry")) { Task { await list.load(page) } }
    }
  }
}

struct Findings: View {
  let page: BotModel
  let list: NightRows<Finding>
  @State private var open = false
  @State private var deleting: Finding?

  var body: some View {
    if list.failed || !list.rows.isEmpty {
      Section {
        if list.failed {
          Button(t("Could not load · Retry")) { Task { await list.load(page) } }
        }
        if !list.rows.isEmpty {
          let count = list.rows.count.formatted(.number.locale(Language.shared.locale))
          DisclosureGroup(isExpanded: $open) {
            ForEach(list.rows) { row in
              VStack(alignment: .leading) {
                Text(verbatim: row.text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Text(verbatim: row.names + " · " + t("since {date}", ["date": row.date]))
                  .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                HStack {
                  Button {
                    Task { await list.resolve(row.id, save: true, on: page) }
                  } label: {
                    Text(t("Save to memory")).fontWeight(.semibold).frame(minHeight: 44)
                  }.accessibilityLabel(t("Save to memory") + " " + row.text)
                  Spacer()
                  Button(role: .destructive) { deleting = row } label: {
                    Text(t("Delete")).frame(minHeight: 44)
                  }.accessibilityLabel(t("Delete {name}", ["name": row.text]))
                }.buttonStyle(.borderless).disabled(list.saving)
                if let error = list.error, error.key == row.id { SettingsError(message: error.message) }
              }
            }
          } label: {
            Text(t("Noticed in your apps {count}", ["count": count])).foregroundStyle(.secondary)
          }
        }
      }.alert(t("Delete this memory?"), isPresented: Binding(
        get: { deleting != nil }, set: { if !$0 { deleting = nil } }
      ), presenting: deleting) { row in
        Button(t("Cancel"), role: .cancel) {}
        Button(t("Delete"), role: .destructive) {
          Task { await list.resolve(row.id, save: false, on: page) }
        }
      }
    }
  }
}
