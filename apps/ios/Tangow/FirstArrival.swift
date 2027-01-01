import SwiftUI

@MainActor @Observable final class FirstArrival: Identifiable {
  enum Step {
    case loading, model, picker
    case setup(ServiceSetup)
    case integrations, chat, retry
  }
  struct Viewer: Decodable {
    let needsModel: Bool
    let primaryBotId: String?
    let isDeploymentOwner: Bool?
  }
  struct Profile: Decodable {
    let name: String
    let avatarCharacter: String
    let original: Bool
  }
  struct Messages: Decodable { let empty: Bool }
  let bot: Chat
  let models: ModelStore
  var api: Services { models.api }
  var session: Session { api.session }
  var step = Step.loading
  var busy = false
  var failed = false
  var awake = false
  var owner = false
  var source: String?
  private var original: Endpoint.Look?
  private var sent: Endpoint.Look?
  private var fields: [String: String] { ["botId": bot.id] }

  init(session: Session, bot: Chat) {
    self.bot = bot
    models = ModelStore(session)
    source = session.endpoint?.starting == .registered ? "signup" : nil
  }

  private func check() throws {
    try api.check()
    guard session.onboarding === self, session.primary?.id == bot.id else {
      throw CancellationError()
    }
  }

  func load() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try check()
      if session.endpoint?.starting == .dressed(bot.id) {
        try await finish()
        return
      }
      if case .choosing(let id, let saved, let attempted) = session.endpoint?.starting, id == bot.id
      {
        original = saved
        sent = attempted
      }
      original = original ?? Endpoint.Look(name: bot.name, avatarCharacter: bot.avatar)
      try session.saveArrival(.choosing(bot.id, original: original, sent: sent))
      let viewer: Viewer = try await api.read("me")
      try check()
      owner = viewer.isDeploymentOwner == true
      guard viewer.primaryBotId == bot.id else {
        close()
        return
      }
      if viewer.needsModel {
        await models.refresh()
        try check()
        step = .model
      } else {
        try await chooseOrFinish()
      }
    } catch { if !Task.isCancelled { step = .retry } }
  }

  func connected() async throws {
    let viewer: Viewer
    do { viewer = try await api.read("me") } catch {
      try check()
      viewer = try await api.read("me")
    }
    try check()
    guard viewer.primaryBotId == bot.id, !viewer.needsModel else { throw Failure.server }
    awake = true
  }

  func afterAnimation() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    source = "model"
    do { try await chooseOrFinish() } catch { if !Task.isCancelled { step = .retry } }
  }

  private func candidate() async throws -> Endpoint.Look? {
    let profile: Profile = try await api.read("bots/get", fields)
    guard profile.original else { return nil }
    let thread: Messages = try await api.read("threads/messages", fields)
    return thread.empty
      ? Endpoint.Look(name: profile.name, avatarCharacter: profile.avatarCharacter) : nil
  }

  private func chooseOrFinish() async throws {
    let look = try? await candidate()
    try check()
    if let look, look == original || look == sent {
      step = .picker
    } else {
      try await finish()
    }
  }

  func dress(name: String, character: String) async {
    guard !busy else { return }
    busy = true
    failed = false
    defer { busy = false }
    do {
      try check()
      if let current = try await candidate(), current == original || current == sent {
        try check()
        let id = bot.id
        let args = ["name": name, "avatarCharacter": character]
        sent = Endpoint.Look(name: name, avatarCharacter: character)
        try session.saveArrival(.choosing(id, original: original, sent: sent))
        let start = ContinuousClock.now
        _ = try await session.ask(
          { try await $0.botRequest("bots/update", id, args) }, then: { _, raw in raw })
        try await Task.sleep(
          until: start.advanced(by: .milliseconds(Tokens.dressing)), clock: .continuous)
      }
      try await finish()
    } catch { if !Task.isCancelled { failed = true } }
  }

  private func finish() async throws {
    try check()
    try session.saveArrival(.dressed(bot.id))
    if (try? await api.raw("onboarding/start", fields)) != nil {
      try check()
      _ = try? await api.raw("onboarding/promptFocus", fields)
    }
    try check()
    let setup: ServiceSetup? = try? await api.read("integrationSetup/get")
    try check()
    if let setup, setup.needsSetup == true {
      step = setup.canConfigure ? .setup(setup) : .integrations
    } else {
      await session.refresh(again: true)
      try check()
      step = .chat
    }
  }

  func close() {
    guard session.onboarding === self else { return }
    do {
      try session.saveArrival(nil)
      session.onboarding = nil
    } catch { step = .retry }
  }
}

struct FirstSteps: View {
  let arrival: FirstArrival
  let open: () -> Void
  @State private var selectedProvider: String?
  @State private var character = 0
  @State private var typed: String?
  private var bot: [String] { Tokens.firstBots[character] }
  private var name: String {
    let clean = typed?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return clean.isEmpty ? bot[1] : clean
  }

  var body: some View {
    Group {
      switch arrival.step {
      case .loading: ProgressView()
      case .retry:
        VStack {
          Button(t("Skip")) { arrival.close() }
          Button(t("Try again")) { Task { await arrival.load() } }
          Button(t("Sign out")) { Task { await arrival.session.logout() } }
        }.disabled(arrival.busy)
      case .model: model
      case .picker: picker
      case .setup(let setup):
        NavigationStack {
          SetupForm(
            api: arrival.api, setup: setup, completed: { arrival.step = .integrations },
            skipped: { arrival.close() })
        }
      case .integrations:
        NavigationStack {
          Integrations(session: arrival.session, owner: arrival.owner)
            .toolbar { Button(t("Done")) { arrival.close() } }
        }
      case .chat:
        ProgressView().onAppear {
          open()
          arrival.close()
        }
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity).tint(Tokens.primary)
      .task { if case .loading = arrival.step { await arrival.load() } }
  }

  @ViewBuilder private var model: some View {
    let store = arrival.models
    if let data = store.data, !data.emptyCatalog {
      let id = selectedProvider ?? (data.harnessAvailable ? "" : data.initialProvider)
      ProviderForm(
        store: store, provider: data.providers.first { $0.id == id },
        arrival: arrival, selection: $selectedProvider
      ).id(id)
    } else {
      StartFrame(
        title: t("Plug in a brain."), scene: Clay(scene: "model", from: arrival.source),
        label: t("Try again"), status: store.error ?? t("Could not load model settings"),
        busy: store.busy, submit: { Task { await arrival.load() } }
      ) {
        EmptyView()
      } links: {
        Button(t("Skip")) { arrival.close() }
      } corner: {
        Button(t("Sign out")) { Task { await arrival.session.logout() } }.frame(minHeight: 44)
      }.disabled(store.busy)
    }
  }

  private func submit() {
    let name = name
    let id = bot[0]
    Task { await arrival.dress(name: name, character: id) }
  }

  private var picker: some View {
    let title =
      arrival.busy
      ? t("{name} is stretching", ["name": name]) + "…"
      : t("Meet {name}.", ["name": name]) + "\n"
        + Language.shared.template(bot[2]).replacingOccurrences(of: "-", with: "‑")
    return StartFrame(
      title: title,
      scene: Clay(
        scene: "picker", character: bot[0], from: arrival.source,
        swipe: { direction in
          let count = Tokens.firstBots.count
          character = (character + direction + count) % count
        }),
      label: arrival.failed ? t("Try again") : t("Continue"),
      status: arrival.failed ? t("Couldn't set up {name}.", ["name": name]) : nil,
      busy: arrival.busy, submit: submit
    ) {
      if !arrival.busy {
        ScrollViewReader { reader in
          ScrollView(.horizontal) {
            HStack(spacing: Tokens.onboardingGap) {
              ForEach(Tokens.firstBots.indices, id: \.self) { i in
                let option = Tokens.firstBots[i]
                Button {
                  character = i
                } label: {
                  ClayPicture(name: option[0] + "-mini").frame(
                    width: Tokens.onboardingBot, height: Tokens.onboardingBot
                  )
                  .clipShape(Circle()).padding(4)
                  .overlay {
                    if i == character {
                      Circle().strokeBorder(Tokens.primary, lineWidth: Tokens.selectedRing)
                    }
                  }
                }.accessibilityLabel(option[1]).accessibilityAddTraits(
                  i == character ? .isSelected : [])
              }
            }
          }.scrollIndicators(.hidden).onChange(of: character) {
            reader.scrollTo(character, anchor: .center)
          }
        }
        TextField(
          t("Bot name"),
          text: Binding(
            get: { typed ?? bot[1] },
            set: {
              typed = limited($0, old: typed ?? bot[1], limit: Tokens.nameLimit)
            })
        ).autocorrectionDisabled().submitLabel(.go).onSubmit(submit)
      }
    } links: {
      EmptyView()
    } corner: {
      EmptyView()
    }
    .disabled(arrival.busy)
    .sensoryFeedback(.selection, trigger: character)
  }
}
