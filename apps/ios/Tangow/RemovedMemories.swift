import SwiftUI

@MainActor @Observable final class RemovedMemories {
  struct Row: Decodable, Identifiable {
    let id, text, date: String
  }
  var open = false
  private(set) var rows = [Row]()
  private(set) var failed = false
  private(set) var restoring = false
  private(set) var errors = [String: String]()
  private var generation = 0

  func load(_ page: BotModel) async {
    guard !restoring else { return }
    await read(page)
  }

  private func read(_ page: BotModel) async {
    generation += 1
    let start = generation
    guard page.supportsRemoved, page.current else {
      rows = []
      errors = [:]
      failed = false
      return
    }
    let fresh: [Row]? = try? await page.rpc(
      "memory/listRecords", ["removed": "true"], context: ["removed": "true"])
    guard start == generation, page.current, page.supportsRemoved, !Task.isCancelled else { return }
    failed = fresh == nil
    if let fresh {
      rows = fresh
      errors = errors.filter { id, _ in fresh.contains { $0.id == id } }
    }
  }

  func restore(_ id: String, on page: BotModel) async {
    struct Reply: Decodable { let ok: Bool }
    guard page.current, page.supportsRemoved, !restoring, rows.contains(where: { $0.id == id })
    else { return }
    generation += 1
    restoring = true
    defer { restoring = false }
    errors[id] = nil
    do {
      let receipt: Reply = try await page.rpc("memory/restore", ["id": id])
      guard receipt.ok else { throw Failure.server }
      rows.removeAll { $0.id == id }
    } catch {
      guard page.current else { return }
      await read(page)
      if rows.contains(where: { $0.id == id }) && !failed {
        errors[id] = settingsFailure(error, t("Could not save"))
      }
    }
    await page.memories.readRecords(page)
  }
}

struct RemovedRows: View {
  let page: BotModel
  @Bindable var list: RemovedMemories

  var body: some View {
    if list.failed {
      Button(t("Could not load · Retry")) { Task { await list.load(page) } }
    }
    if !list.rows.isEmpty {
      let count = list.rows.count.formatted(.number.locale(Language.shared.locale))
      DisclosureGroup(isExpanded: $list.open) {
        ForEach(list.rows) { row in
          VStack(alignment: .leading) {
            Text(verbatim: row.text).foregroundStyle(.secondary).textSelection(.enabled)
              .fixedSize(horizontal: false, vertical: true)
            HStack {
              Text(t("Removed {date}", ["date": row.date])).font(.footnote).foregroundStyle(.secondary)
              Spacer()
              Button {
                Task { await list.restore(row.id, on: page) }
              } label: {
                Text(t("Restore")).fontWeight(.semibold).frame(minHeight: 44)
              }.buttonStyle(.borderless).disabled(list.restoring || list.failed)
                .accessibilityLabel(t("Restore {name}", ["name": row.text]))
            }
            if let error = list.errors[row.id] { SettingsError(message: error) }
          }
        }
      } label: {
        Text(t("Removed {count}", ["count": count])).foregroundStyle(.secondary)
      }
    }
  }
}
