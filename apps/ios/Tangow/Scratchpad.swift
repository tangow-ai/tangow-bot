import SwiftUI

struct Scratchpad: View {
  struct Item: Decodable, Identifiable {
    let id, title, status: String
    let notes: String?
  }
  let page: BotModel
  @State private var items: [Item]?

  @State private var busy = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    @Bindable var page = page
    Section(t("Open work")) {
      if let items {
        if items.isEmpty { Text(t("None yet")).foregroundStyle(.secondary) }
        ForEach(items) { item in
          HStack {
            VStack(alignment: .leading) {
              Text(item.title)
              if let notes = item.notes, !notes.isEmpty {
                Text(notes).font(.footnote).foregroundStyle(.secondary)
              }
            }
            Spacer()
            if item.status == "parked" { Text(t("Paused")).foregroundStyle(.secondary) }
            if !page.locked {
              Menu(item.title, systemImage: "ellipsis") {
                Button(t("Complete")) { change(item, "done") }
                if item.status == "parked" {
                  Button(t("Reopen")) { change(item, "open") }
                } else {
                  Button(t("Park")) { change(item, "parked") }
                }
                Button(t("Remove"), role: .destructive) { change(item, "") }
              }.labelStyle(.iconOnly).tint(Tokens.primary).disabled(busy)
            }
          }
        }
        if !page.locked {
          TextField(t("Add item"), text: $page.scratchDraft).submitLabel(.done).onSubmit {
            let title = page.scratchDraft.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !busy, !title.isEmpty else { return }
            page.scratchDraft = ""
            busy = true
            Task {
              defer { busy = false }
              do {
                let item: Item = try await page.rpc("scratchpad/create", ["title": title])
                self.items?.insert(item, at: 0)
              } catch {
                if page.scratchDraft.isEmpty { page.scratchDraft = title }
                page.issue = t("Could not save")
              }
            }
          }
        }
      } else if failed {
        Button(t("Try again.")) { attempt += 1 }
      } else {
        ProgressView(t("Loading…"))
      }
    }.task(id: attempt) {
      do { items = try await page.rpc("scratchpad/list") } catch { failed = true }
    }
  }

  private func change(_ item: Item, _ status: String) {
    guard !busy, !page.locked else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        if status.isEmpty {
          let _: [String: Bool] = try await page.rpc("scratchpad/remove", ["itemId": item.id])
        } else {
          let updated: Item = try await page.rpc(
            "scratchpad/update", ["itemId": item.id, "status": status])
          if updated.status != "done" {
            items = items?.map { $0.id == item.id ? updated : $0 }
            return
          }
        }
        items?.removeAll { $0.id == item.id }
      } catch { page.issue = t("Could not save") }
    }
  }
}
