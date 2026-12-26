import SwiftUI

struct InboundDetails: View {
  let page: BotModel
  let kind: String
  let saved: Bool
  @Environment(\.scenePhase) private var phase
  @State private var key: String?
  @State private var shown = false
  @State private var confirm = false
  @State private var rotating = false
  @State private var failed = false
  @State private var generation = 0
  @State private var copied = ""
  private var active: Bool { phase == .active && !page.locked }

  var body: some View {
    Section {
      let address = page.session.server + "/api/v1/bots/" + page.id + "/" + kind
      detail(t("POST to"), address, address)
      if active, let key {
        let masked = shown ? key : String(repeating: "•", count: 16)
        detail(t("key"), masked, key)
        Button(shown ? t("Hide key") : t("Show key")) { shown.toggle() }
        if kind == "github" {
          detail(t("header"), "X-Hub-Signature-256: sha256=…", nil)
        } else {
          let prefix = "Authorization: Bearer "
          detail(t("header"), prefix + masked, prefix + key)
        }
      }
      if failed {
        Text(t("Couldn't create")).foregroundStyle(.red)
        Button(t("Retry")) { Task { await read(false) } }
      }
      if saved {
        Button(t("Rotate key"), role: .destructive) { confirm = true }.disabled(rotating || !active)
          .alert(t("Rotate key?"), isPresented: $confirm) {
            Button(t("Rotate"), role: .destructive) { Task { await read(true) } }
            Button(t("Cancel"), role: .cancel) {}
          }
      }
    }.privacySensitive()
      .task(id: active) { if active { await read(false) } else { clear() } }
      .onDisappear { clear() }
  }

  private func clear() {
    generation += 1
    key = nil
    shown = false
    copied = ""
  }
  private func read(_ rotate: Bool) async {
    guard active, !rotating else { return }
    clear()
    let ticket = generation
    rotating = rotate
    failed = false
    defer { rotating = false }
    do {
      let value = try await page.webhook(rotate: rotate)
      if active && ticket == generation && !Task.isCancelled { key = value }
    } catch {
      guard active, ticket == generation else { return }
      failed = true
      if rotate {
        let value = try? await page.webhook()
        if active && ticket == generation { key = value }
      }
    }
  }
  private func detail(_ label: String, _ display: String, _ value: String?) -> some View {
    VStack(alignment: .leading) {
      Text(label).font(.caption).foregroundStyle(.secondary)
      Text(verbatim: display).font(.body.monospaced())
      if let value {
        Button(copied == label ? t("Copied") : t("Copy {what}", ["what": label])) {
          UIPasteboard.general.setItems(
            [["public.utf8-plain-text": value]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
          copied = label
        }.buttonStyle(.borderless)
      }
    }
  }
}
