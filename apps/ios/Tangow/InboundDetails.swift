import SwiftUI

struct InboundDetails: View {
  let page: BotModel
  let kind: String
  let saved: Bool
  @Environment(\.scenePhase) private var phase
  @State private var state: InboundState
  @State private var asking = false
  @State private var copied = ""
  init(page: BotModel, kind: String, saved: Bool) {
    self.page = page
    self.kind = kind
    self.saved = saved
    _state = State(initialValue: InboundState(page))
  }
  private var active: Bool { phase == .active && !page.locked }

  var body: some View {
    VStack(alignment: .leading) {
      let address = page.session.server + "/api/v1/bots/" + page.id + "/" + kind
      detail(t("POST to"), address, address)
      if active, let key = state.value {
        let masked = state.shown ? key : String(repeating: "•", count: 16)
        detail(t("key"), masked, key)
        Button(state.shown ? t("Hide key") : t("Show key")) { state.shown.toggle() }
        if kind == "github" {
          detail(t("header"), "X-Hub-Signature-256: sha256=…", nil)
        } else {
          let prefix = "Authorization: Bearer "
          detail(t("header"), prefix + masked, prefix + key)
        }
      }
      if state.failed {
        Text(t("Couldn't create")).foregroundStyle(.red)
        Button(t("Retry")) { Task { await state.open() } }
      }
      if saved {
        Button(t("Rotate key"), role: .destructive) {
          state.confirm = true
          asking = true
        }.disabled(state.rotating || !active)
          .alert(t("Rotate key?"), isPresented: $asking) {
            Button(t("Rotate"), role: .destructive) { state.confirmRotation() }
            Button(t("Cancel"), role: .cancel) { state.confirm = false }
          }
      }
    }.buttonStyle(.borderless).privacySensitive()
      .task(id: active) { if active { await state.open() } }
      .onChange(of: active) {
        if !active {
          state.close()
          asking = false
          copied = ""
        }
      }
      .onDisappear { state.close() }
  }

  private func detail(_ label: String, _ display: String, _ value: String?) -> some View {
    VStack(alignment: .leading) {
      Text(label).font(.caption).foregroundStyle(.secondary)
      Text(verbatim: display).font(.body.monospaced())
      if let value {
        Button(copied == label ? t("Copied") : t("Copy {what}", ["what": label])) {
          if label == t("POST to") {
            UIPasteboard.general.string = value
          } else {
            UIPasteboard.general.setItems(
              [["public.utf8-plain-text": value]],
              options: [.expirationDate: Date().addingTimeInterval(120)])
          }
          copied = label
        }.buttonStyle(.borderless)
      }
    }
  }
}

@MainActor @Observable final class InboundState {
  private let page: BotModel
  private var generation = 0
  private var visible = false
  private var held: String?
  var value: String? { visible && !page.locked ? held : nil }
  var shown = false
  var confirm = false
  var failed = false
  private(set) var rotating = false

  init(_ page: BotModel) { self.page = page }

  func close() {
    generation += 1
    visible = false
    held = nil
    shown = false
    confirm = false
  }

  func open() async {
    visible = true
    guard !rotating else { return }
    failed = false
    await fetch()
  }

  private func fetch() async {
    generation += 1
    let ticket = generation
    let result = try? await page.webhook()
    guard visible, ticket == generation, !page.locked else { return }
    held = result
    if result == nil { failed = true }
  }

  @discardableResult func confirmRotation() -> Task<Void, Never>? {
    guard confirm, visible, !rotating else { return nil }
    confirm = false
    rotating = true
    generation += 1
    let ticket = generation
    held = nil
    shown = false
    failed = false
    return Task { [self] in
      let result = try? await page.webhook(rotate: true)
      rotating = false
      guard visible, !page.locked else { return }
      if result == nil || generation != ticket {
        failed = result == nil
        await fetch()
      } else {
        held = result
      }
    }
  }
}
