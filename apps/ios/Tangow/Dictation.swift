import SwiftUI

/// What dictation asks of the phone. Tests speak in its place.
struct Speech {
  enum Heard {
    /// The words since the last `final` ones, which may still change until they are.
    case words(String, final: Bool)
    /// How loud it is, from 0 to 1.
    case level(Float)
  }
  enum Access { case granted, refused, refusedBefore }
  /// Whether the phone can turn speech into text by itself.
  var available: () async -> Bool
  var locales: () -> [String]
  /// Asks the person, the first time.
  var access: () async -> Access
  /// Listens in the first of these locales the phone knows by itself, until the stream is dropped.
  /// It throws when the sound or the recognizer is lost.
  var listen: ([String]) -> AsyncThrowingStream<Heard, Error>
  var wait: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
}

/// Speaking a message instead of typing it. The draft waits untouched underneath until the words are
/// inserted, so leaving gives it back exactly.
@MainActor @Observable final class Dictation {
  private(set) var available = false
  private(set) var on = false
  /// The words that are done, and those that may still change.
  private(set) var settled = ""
  private(set) var guess = ""
  /// Read by the waveform alone, ten times a second.
  private(set) var level: Float?
  /// The microphone was already refused before this tap.
  var refused = false
  /// Count the taps on the microphone and the insertions, for the haptics.
  private(set) var started = 0
  private(set) var inserted = 0
  @ObservationIgnored private weak var talk: Conversation?
  @ObservationIgnored private var listening = false
  @ObservationIgnored private var work: Task<Void, Never>?
  @ObservationIgnored private var limit: Task<Void, Never>?
  @ObservationIgnored private var silence: Task<Void, Never>?

  init(_ talk: Conversation) { self.talk = talk }

  /// The draft, and the space before the first word.
  var prefix: String {
    let draft = talk?.draft ?? ""
    return settled.isEmpty && guess.isEmpty ? draft : draft + Self.gap(after: draft)
  }

  private static func gap(after text: String) -> String {
    text.last.map { !$0.isWhitespace } == true ? " " : ""
  }
  private static func join(_ text: String, _ more: String) -> String {
    more.isEmpty ? text : text + gap(after: text) + more
  }

  func check() async { available = await talk?.session?.speech.available() == true }

  func start() {
    guard available, !on, let talk, !talk.sending, !talk.gone, let session = talk.session else { return }
    session.playback.stop()
    on = true
    started += 1
    talk.mentions.close()
    AccessibilityNotification.Announcement(t("Dictating")).post()
    work = Task { await listen(session.speech, session.engine, for: talk) }
  }

  private func listen(_ speech: Speech, _ engine: Engine?, for talk: Conversation) async {
    let access = await speech.access()
    guard !Task.isCancelled else { return }
    guard access == .granted else {
      finish()
      refused = access == .refusedBefore
      return
    }
    listening = true
    var last: String?
    let locales = try? await engine?.spokenIn(
      talk.id, draft: talk.draft, supported: speech.locales())
    guard !Task.isCancelled else { return }
    limit = stop(after: .seconds(300), speech)
    silence = stop(after: .seconds(60), speech)
    do {
      for try await heard in speech.listen(locales ?? []) {
        guard !Task.isCancelled else { return }
        switch heard {
        case .level(let value): level = value
        case .words(let text, let final):
          silence?.cancel()
          silence = stop(after: .seconds(60), speech)
          let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
          // The same end told twice. Said again, the words are first a guess.
          if final, guess.isEmpty, words == last { continue }
          guess = final ? "" : words
          if final { settled = Self.join(settled, words) }
          last = final ? words : nil
        }
      }
    } catch {}
    if !Task.isCancelled { keep() }
  }

  /// Sixty seconds without a word, or five minutes in all.
  private func stop(after duration: Duration, _ speech: Speech) -> Task<Void, Never> {
    Task {
      try? await speech.wait(duration)
      if !Task.isCancelled { keep() }
    }
  }

  /// It ended by itself: what was said stays, as in Expo.
  private func keep() {
    guard on, let talk else { return }
    let (words, end) = added(to: talk.draft)
    finish()
    talk.edit(end, words)
  }

  /// What was said, as it goes on from the draft, and where.
  private func added(to draft: String) -> (String, NSRange) {
    let words = Self.join(settled, guess)
    return (
      words.isEmpty ? "" : Self.gap(after: draft) + words,
      NSRange(location: draft.utf16.count, length: 0)
    )
  }

  func insert() {
    guard on, let talk else { return }
    let (words, end) = added(to: talk.draft)
    finish()
    inserted += 1
    talk.place(words, over: end)
  }

  func cancel() { if on { finish() } }

  /// The app is no longer in front. The permission prompt does that too, and ends nothing.
  func away(_ phase: ScenePhase) {
    if phase == .background || (phase == .inactive && listening) { cancel() }
  }

  private func finish() {
    for task in [work, limit, silence] { task?.cancel() }
    (work, limit, silence) = (nil, nil, nil)
    on = false
    listening = false
    settled = ""
    guess = ""
    level = nil
  }
}

/// What the field shows while the person speaks. The words that may still change are muted.
struct DictationPreview: View {
  let dictation: Dictation
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.dynamicTypeSize) private var size
  @State private var height: CGFloat = 0
  private var line: CGFloat { Field.font(size).lineHeight }

  var body: some View {
    var text = AttributedString(dictation.prefix + dictation.settled)
    text.foregroundColor = Tokens.foreground
    var guess = AttributedString(
      (dictation.settled.isEmpty || dictation.guess.isEmpty ? "" : " ") + dictation.guess)
    guess.foregroundColor = Tokens.mutedForeground
    text += guess
    return ScrollView {
      Text(text).contentTransition(.interpolate)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .animation(reduced ? nil : Tokens.morph, value: text)
    }
    .defaultScrollAnchor(.bottom).scrollBounceBehavior(.basedOnSize).scrollIndicators(.hidden)
    .frame(height: min(max(height, line), 5 * line, Field.room(size)))
  }
}

/// Cancel, the waveform, Stop when a reply is running, and Insert.
struct DictationBar: View {
  let conversation: Conversation

  var body: some View {
    let dictation = conversation.dictation
    HStack(spacing: 0) {
      Button(t("Cancel dictation"), systemImage: "xmark") { dictation.cancel() }
        .buttonStyle(ComposerPress(size: 16))
      Waveform(dictation: dictation).frame(maxWidth: .infinity)
      if conversation.stoppable { StopButton(conversation: conversation) }
      Button(t("Insert dictation"), systemImage: "checkmark") { dictation.insert() }
        .buttonStyle(ComposerPress(size: 16, filled: true))
    }
  }
}

struct MicrophoneButton: View {
  let conversation: Conversation
  var body: some View {
    if conversation.dictation.available {
      Button(t("Dictate"), systemImage: "mic") { conversation.dictation.start() }
        .buttonStyle(ComposerPress(size: 16)).disabled(conversation.sending)
    }
  }
}

/// What the composer adds for dictation: whether the phone can, the haptics, and the way out of a
/// refusal the system no longer asks about.
struct Dictates: ViewModifier {
  @Bindable var dictation: Dictation
  @Environment(\.openURL) private var open

  func body(content: Content) -> some View {
    content
      .task { await dictation.check() }
      .sensoryFeedback(.impact(weight: .light), trigger: dictation.started)
      .sensoryFeedback(.success, trigger: dictation.inserted)
      .alert(t("Microphone access is off"), isPresented: $dictation.refused) {
        Button(t("Cancel"), role: .cancel) {}
        Button(t("Open Settings")) { open(URL(string: UIApplication.openSettingsURLString)!) }
      }
  }
}

/// Four bars that follow the voice, and pulse until its level is known.
private struct Waveform: View {
  let dictation: Dictation
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    let level = dictation.level.map(Double.init)
    TimelineView(.animation(paused: reduced || level != nil)) { frame in
      HStack(spacing: 3) {
        ForEach(0..<4, id: \.self) { index in
          let height = level ?? (reduced ? 0.7 : Self.pulse(frame.date, index))
          Capsule().fill(Tokens.foreground).frame(width: 3, height: 14)
            .scaleEffect(y: 0.4 + height * 0.6).opacity(height)
        }
      }
      .animation(reduced ? nil : .easeInOut(duration: 0.1), value: level)
    }
    .accessibilityHidden(true)
  }
  /// From 0.3 to 1 and back in 840 ms, each bar 140 ms behind the one before.
  private static func pulse(_ date: Date, _ index: Int) -> Double {
    let turn = date.timeIntervalSinceReferenceDate / 0.84 - Double(index) / 6
    return 0.65 - 0.35 * cos(turn * 2 * .pi)
  }
}

/// Expo's round composer button: its icon settles under the thumb, on ink or on a fill that fades in.
struct ComposerPress: ButtonStyle {
  let size: CGFloat
  var filled = false
  @Environment(\.isEnabled) private var enabled
  @Environment(\.accessibilityReduceMotion) private var reduced

  func makeBody(configuration: Configuration) -> some View {
    let pressed = configuration.isPressed
    configuration.label.labelStyle(.iconOnly)
      .font(.system(size: size, weight: filled ? .semibold : .regular))
      .foregroundStyle(filled ? Tokens.primaryForeground : Tokens.foreground)
      .frame(width: Tokens.composerAction, height: Tokens.composerAction)
      .background {
        if filled {
          Circle().fill(Tokens.primary)
        } else {
          Circle().fill(Tokens.pressed).opacity(pressed ? 1 : 0)
        }
      }
      .scaleEffect(pressed && !reduced ? 0.9 : 1)
      .animation(reduced ? nil : pressed ? Tokens.fill : Tokens.press, value: pressed)
      .frame(width: Tokens.composerTarget, height: Tokens.composerTarget).contentShape(.rect)
      .opacity(enabled ? 1 : 0.5)
  }
}
