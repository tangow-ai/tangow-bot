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
  private struct Attempt {
    let key, message: String
    let pending: ([Row]) -> Bool
  }
  private var attempt: Attempt?

  init(_ path: String) { self.path = path }

  func load(_ page: BotModel) async {
    guard !saving else { return }
    if await read(page), Row.self == Finding.self {
      await page.session.account.memories.load(page)
    }
  }

  // True only when this read confirms a pending item is gone or changed.
  @discardableResult private func read(_ page: BotModel) async -> Bool {
    guard page.current, !Task.isCancelled else { return false }
    generation += 1
    let start = generation
    do {
      let fresh: [Row]
      do { fresh = try await page.rpc(path) }
      catch Failure.missingRoute { fresh = [] }
      guard start == generation, page.current, !Task.isCancelled else { return false }
      rows = fresh
      failed = false
      if let attempt {
        if attempt.pending(fresh) {
          error = (attempt.key, attempt.message)
        } else {
          error = nil
          self.attempt = nil
          return true
        }
      }
    } catch {
      if start == generation && page.current && !Task.isCancelled { failed = true }
    }
    return false
  }

  @discardableResult private func reconcile(
    _ failure: Error, _ fallback: String, key: String, on page: BotModel,
    pending: @escaping ([Row]) -> Bool
  ) async -> Bool {
    let missing: Bool
    if case Failure.rejected("Resource not found") = failure { missing = true } else { missing = false }
    let message = missing ? t("Could not save") : settingsFailure(failure, fallback)
    attempt = Attempt(key: key, message: message, pending: pending)
    if missing || !NightReview.refused(failure) {
      await read(page)
      return false
    }
    error = (key, message)
    return true
  }

  func toggle(_ app: NightSpace.App, on page: BotModel, to enabled: Bool) async where Row == NightSpace {
    guard page.current, !saving, !failed,
      let group = rows.firstIndex(where: { $0.apps.contains { $0.key == app.key } }),
      let index = rows[group].apps.firstIndex(where: { $0.key == app.key }),
      rows[group].apps[index].nightRead != enabled else { return }
    generation += 1
    saving = true
    error = nil
    attempt = nil
    rows[group].apps[index].nightRead = enabled
    do {
      let receipt: NightReceipt = try await page.rpc("memory/setNightRead", [
        "id": app.id, "kind": app.kind, "nightRead": String(enabled),
      ])
      guard receipt.ok else { throw Failure.server }
    } catch {
      let refused = await reconcile(error, t("Could not save"), key: app.key, on: page) { spaces in
        spaces.contains { $0.apps.contains { $0.key == app.key && $0.nightRead != enabled } }
      }
      if failed { rows = [] }
      else if refused { rows[group].apps[index].nightRead = !enabled }
    }
    saving = false
    if page.current { await page.session.account.memories.night.findings.load(page) }
  }

  func resolve(_ id: String, save: Bool, on page: BotModel) async where Row == Finding {
    guard page.current, !saving, rows.contains(where: { $0.id == id }) else { return }
    generation += 1
    saving = true
    error = nil
    attempt = nil
    do {
      let receipt: NightReceipt = try await page.rpc(
        save ? "memory/promoteObservation" : "memory/dismissObservation", ["id": id])
      guard receipt.ok else { throw Failure.server }
      rows.removeAll { $0.id == id }
    } catch {
      await reconcile(error, save ? t("Could not save") : t("Could not delete memory"), key: id, on: page) {
        $0.contains { $0.id == id }
      }
    }
    saving = false
    guard !rows.contains(where: { $0.id == id }) else { return }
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
        NightAppsPage(page: page, list: list)
      } label: {
        LabeledContent(t("Apps"), value: enabled == apps.count ? t("All") :
          t("{enabled} of {total}", ["enabled": enabled.formatted(format), "total": apps.count.formatted(format)]))
      }
    }
    NightAppsRetry(page: page, list: list)
  }
}

private struct NightAppsPage: View {
  let page: BotModel
  let list: NightRows<NightSpace>
  @Environment(\.dismiss) private var dismiss

  var body: some View {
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
      NightAppsRetry(page: page, list: list)
    }.aboveBar().navigationTitle(t("Apps read at night")).tint(Tokens.primary)
      .task { await list.load(page) }
      .onChange(of: list.rows.isEmpty && !list.failed, initial: true) {
        if list.rows.isEmpty && !list.failed { dismiss() }
      }
  }
}

private struct NightAppsRetry: View {
  let page: BotModel
  let list: NightRows<NightSpace>

  var body: some View {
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
