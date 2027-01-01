import AVFoundation
import SwiftUI

struct VoiceService: Decodable, Identifiable {
  let id, name: String
  let transcribe: Bool
  var label: String { transcribe ? t("Speak + transcribe") : t("Speak only") }
}
struct VoiceAccount: Decodable { let provider, voiceId: String }
private struct VoiceStatus: Decodable {
  let provider: String?
  let ready: Bool
}
private struct PreparedVoice: Decodable {
  let ready: Bool
  let utterances: [String]
}
struct VoiceOption: Decodable, Identifiable { let id, label: String }

struct VoicePicker: View {
  let options: [VoiceOption]
  let selected: String
  let choose: (String) -> Void
  var body: some View {
    ForEach(options) { voice in
      Button {
        choose(voice.id)
      } label: {
        HStack {
          Text(voice.label)
          Spacer()
          if selected == voice.id { Image(systemName: "checkmark").foregroundStyle(Tokens.primary) }
        }.contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityAddTraits(selected == voice.id ? .isSelected : [])
    }
  }
}

@MainActor @Observable final class Voices {
  var catalog: [VoiceService] = []
  var accounts: [VoiceAccount] = []
  var options: [VoiceOption] = []
  var provider = ""
  var loaded = false
  var ready = false
  var busy = false
  var error: String?
  var account: VoiceAccount? { accounts.first { $0.provider == provider } }
  func load(_ api: Services, select: String? = nil, connections: Bool = false) async throws {
    let list: [VoiceService] = try await api.read("voice/catalog")
    let keys: [VoiceAccount] = try await api.read("voice/credentials")
    catalog = list
    accounts = keys
    if !connections {
      let status: VoiceStatus = try await api.read("voice/status")
      let id = select ?? status.provider ?? keys.first?.provider ?? ""
      provider = id
      ready = status.ready
      options = []
      loaded = true
      let voices: [VoiceOption] =
        keys.contains(where: { $0.provider == id })
        ? try await api.read("voice/voices", ["provider": id]) : []
      options = voices
    }
  }
  func perform(
    _ message: String = t("Could not load voice settings"), secret: String = "",
    _ work: () async throws -> Void
  ) async {
    guard !busy else { return }
    busy = true
    error = nil
    defer { busy = false }
    do { try await work() } catch is CancellationError {} catch {
      self.error = settingsFailure(error, message, secret: secret)
    }
  }
}

struct VoiceProviders: View {
  let api: Services
  @State private var voices = Voices()
  var body: some View {
    Section(t("Voice")) {
      if let error = voices.error { SettingsError(message: error) }
      ForEach(voices.catalog) { service in
        NavigationLink {
          VoiceKey(api: api, voices: voices, service: service).id(service.id)
        } label: {
          LabeledContent {
            if voices.accounts.contains(where: { $0.provider == service.id }) {
              Text(t("Connected"))
            }
          } label: {
            Text(service.name)
            Text(service.label)
          }
        }
      }
    }.task { await voices.perform { try await voices.load(api, connections: true) } }
  }
}

private struct VoiceKey: View {
  let api: Services
  let voices: Voices
  let service: VoiceService
  @State private var key = ""
  var connected: Bool { voices.accounts.contains { $0.provider == service.id } }
  var body: some View {
    Form {
      if let error = voices.error { SettingsError(message: error) }
      SecureField(t("API key"), text: $key).textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      Button(connected ? t("Replace key") : t("Connect")) { save(true) }.disabled(
        key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      if connected { Button(t("Disconnect"), role: .destructive) { save(false) } }
      if voices.busy { ProgressView() }
    }.tint(Tokens.primary).disabled(voices.busy).navigationTitle(service.name)
  }
  func save(_ connect: Bool) {
    let secret = connect ? key : ""
    key = ""
    Task {
      await voices.perform(
        connect ? t("Could not connect") : t("Could not disconnect"), secret: secret
      ) {
        _ = try await api.raw(
          connect ? "voice/connect" : "voice/disconnect", ["provider": service.id], secret: secret)
        try await voices.load(api, connections: true)
      }
    }
  }
}

struct VoiceSettings: View {
  @State private var voices = Voices()
  @State private var api: Services
  @State private var sample: Task<Void, Never>?
  init(session: Session) { _api = State(initialValue: Services(session)) }
  var body: some View {
    Form {
      if let error = voices.error {
        SettingsError(message: error)
        Button(t("Try again")) { Task { await reload() } }
      }
      if voices.busy { ProgressView() }
      if voices.loaded && voices.accounts.isEmpty {
        NavigationLink(t("Connect a voice provider")) {
          Models(session: api.session, connections: true)
        }
      } else {
        Section {
          ForEach(
            voices.catalog.filter { service in
              voices.accounts.contains { $0.provider == service.id }
            }
          ) { service in
            Button {
              Task { await reload(service.id) }
            } label: {
              HStack {
                LabeledContent(service.name, value: service.label)
                if voices.provider == service.id {
                  Image(systemName: "checkmark").foregroundStyle(Tokens.primary)
                }
              }
            }.buttonStyle(.plain).accessibilityAddTraits(
              voices.provider == service.id ? .isSelected : []
            )

          }
        }
        VoicePicker(options: voices.options, selected: voices.account?.voiceId ?? "") { id in
          let provider = voices.provider
          Task {
            await voices.perform(t("Could not save that voice")) {
              _ = try await api.raw("voice/setVoice", ["provider": provider, "voiceId": id])
              try await voices.load(api, select: provider)
            }
          }
        }
        if voices.ready {
          Button(t("Hear a sample")) {
            sample = Task {
              await voices.perform(t("Could not play a sample")) { try await preview() }
            }
          }
        }
      }
    }.navigationTitle(t("Voice")).tint(Tokens.primary).disabled(voices.busy).task { await reload() }
      .onDisappear {
        sample?.cancel()
        if sample != nil && api.session.playback.message == nil { api.session.playback.stop() }
      }
  }
  func reload(_ id: String? = nil) async {
    await voices.perform { try await voices.load(api, select: id) }
  }
  func preview() async throws {
    try await api.session.playback.play(api)
  }
}

/// One audio session for samples and messages. A stopped request can finish but cannot play.
@MainActor @Observable final class Playback {
  private var generation = 0
  private var player: AVAudioPlayer?
  private var interruption: NSObjectProtocol?
  private(set) var message: String?

  func stop() {
    generation += 1
    message = nil
    if let interruption { NotificationCenter.default.removeObserver(interruption) }
    interruption = nil
    release()
  }

  private func release() {
    guard let player else { return }
    player.stop()
    self.player = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  func play(_ api: Services, reading: Row.Reading? = nil, id: String? = nil) async throws {
    try api.check()
    stop()
    let mine = generation
    message = id
    interruption = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] notification in
      guard notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        == AVAudioSession.InterruptionType.began.rawValue else { return }
      Task { @MainActor in
        if self?.generation == mine { self?.stop() }
      }
    }
    defer { if mine == generation { stop() } }
    func check() throws {
      try api.check()
      guard mine == generation else { throw CancellationError() }
    }
    do {
      var fields = [String: String]()
      fields["text"] = reading?.text
      fields["botId"] = reading?.botId
      let speech: PreparedVoice = try await api.read("voice/prepare", fields)
      try check()
      guard speech.ready else { throw Failure.rejected(t("Add a voice provider in Voice settings.")) }
      for text in speech.utterances {
        let bytes = try await api.session.sample(text, botId: reading?.botId, space: api.chat?.spaceId)
        try check()
        let next = try AVAudioPlayer(data: bytes)
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playback, mode: .default, options: .mixWithOthers)
        try audio.setActive(true)
        player = next
        guard next.play() else { throw Failure.invalid }
        while next.isPlaying {
          try await Task.sleep(for: .milliseconds(100))
          try check()
        }
        try check()
        release()
      }
    } catch {
      try check()
      throw error
    }
  }
}
