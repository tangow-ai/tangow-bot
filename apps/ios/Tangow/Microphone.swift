import AVFAudio
import Speech
import os

extension Speech {
  /// Apple's recognizer, held to this phone: no sound and no words go to Apple's servers.
  static let phone = Speech(
    available: {
      await Task.detached {
        guard let recognizer = SFSpeechRecognizer() else { return false }
        return recognizer.isAvailable && recognizer.supportsOnDeviceRecognition
      }.value
    },
    locales: { SFSpeechRecognizer.supportedLocales().map(\.identifier).sorted() },
    access: { await Microphone.access() },
    listen: { locales in
      AsyncThrowingStream { feed in
        let microphone = Microphone(feed)
        feed.onTermination = { _ in microphone.close() }
        microphone.open(locales)
      }
    })
}

/// The microphone and the recognizer of one dictation. All its work is done on `line`, in order, so
/// neither starting nor stopping holds the screen, and one dictation has let go before the next.
private final class Microphone: @unchecked Sendable {
  private static let line = DispatchQueue(label: "dictation")
  private let feed: AsyncThrowingStream<Speech.Heard, Error>.Continuation
  private var engine: AVAudioEngine?
  private var recognizer: SFSpeechRecognizer?
  private var task: SFSpeechRecognitionTask?
  /// When the recognizer last started.
  private var began = DispatchTime(uptimeNanoseconds: 0)
  private var watches: [NSObjectProtocol] = []
  /// Read by the audio thread, which must not wait for `line`.
  private let request = OSAllocatedUnfairLock<SFSpeechAudioBufferRecognitionRequest?>(
    uncheckedState: nil)

  init(_ feed: AsyncThrowingStream<Speech.Heard, Error>.Continuation) { self.feed = feed }

  static func access() async -> Speech.Access {
    let speech = SFSpeechRecognizer.authorizationStatus()
    let sound = AVAudioApplication.shared.recordPermission
    if speech == .denied || speech == .restricted || sound == .denied { return .refusedBefore }
    let recognizes = await withCheckedContinuation { answer in
      SFSpeechRecognizer.requestAuthorization { answer.resume(returning: $0 == .authorized) }
    }
    guard recognizes, await AVAudioApplication.requestRecordPermission() else { return .refused }
    return .granted
  }

  func open(_ locales: [String]) {
    Self.line.async { [self] in
      recognizer = locales.lazy.compactMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) }
        .first { $0.supportsOnDeviceRecognition }
      guard recognizer != nil else { return feed.finish(throwing: Lost()) }
      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: .allowBluetoothHFP)
        try session.setActive(true)
        watch(session)
        try record()
        recognize()
      } catch { feed.finish(throwing: error) }
    }
  }

  func close() {
    Self.line.async { [self] in
      watches.forEach(NotificationCenter.default.removeObserver)
      watches = []
      hush()
      request.withLock { $0 = nil }
      task?.cancel()
      task = nil
      if recognizer != nil {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      }
      recognizer = nil
    }
  }

  private struct Lost: Error {}

  /// A call or another app takes the sound: over. Another input: goes on with it, or over.
  private func watch(_ session: AVAudioSession) {
    func on(_ name: Notification.Name, _ object: Any?, _ act: @escaping (Notification) -> Void) {
      watches.append(
        NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { note in
          act(note)
        })
    }
    on(AVAudioSession.interruptionNotification, session) { [feed] note in
      let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      if type == AVAudioSession.InterruptionType.began.rawValue { feed.finish(throwing: Lost()) }
    }
    on(AVAudioSession.mediaServicesWereResetNotification, session) { [feed] _ in
      feed.finish(throwing: Lost())
    }
    on(.AVAudioEngineConfigurationChange, nil) { [weak self] note in
      let changed = note.object as? AVAudioEngine
      Self.line.async {
        guard let self, let engine = self.engine, engine === changed else { return }
        self.hush()
        do { try self.record() } catch { self.feed.finish(throwing: error) }
      }
    }
  }

  private func record() throws {
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // A tap on an input that has no sound ends the app instead of throwing.
    for format in [input.inputFormat(forBus: 0), format] {
      guard format.sampleRate > 0, format.channelCount > 0 else { throw Lost() }
    }
    var measured = Date.distantPast
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [feed, request] buffer, _ in
      request.withLockUnchecked { $0 }?.append(buffer)
      guard measured.timeIntervalSinceNow < -0.1 else { return }
      measured = .now
      if let level = Self.level(buffer) { feed.yield(.level(level)) }
    }
    self.engine = engine
    engine.prepare()
    try engine.start()
  }

  private func hush() {
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
  }

  /// Expo's scale: from its silence, 10 decibels above -60, to the loudest.
  private static func level(_ buffer: AVAudioPCMBuffer) -> Float? {
    guard let sound = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return nil }
    let peak = UnsafeBufferPointer(start: sound, count: Int(buffer.frameLength)).max() ?? 0
    let decibels = 20 * log10(max(peak, 1e-7))
    return min(max((decibels + 50) / 50, 0), 1)
  }

  /// Once a second at most, for a recognizer that gives up at once. The sound made meanwhile waits
  /// in the request.
  private func recognize() {
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.requiresOnDeviceRecognition = true
    self.request.withLockUnchecked { $0 = request }
    let start = max(.now(), began + 1)
    began = start
    Self.line.asyncAfter(deadline: start) { [self] in
      guard self.request.withLockUnchecked({ $0 }) === request else { return }
      task = recognizer?.recognitionTask(with: request) { [weak self] result, error in
        Self.line.async { self?.take(result, error, for: request) }
      }
    }
  }

  private func take(
    _ result: SFSpeechRecognitionResult?, _ error: Error?, for request: SFSpeechRecognitionRequest
  ) {
    guard self.request.withLockUnchecked({ $0 }) === request else { return }
    if let result {
      let words = result.bestTranscription.formattedString
      // After a pause the recognizer starts over without calling the result final, but it then says
      // how long the person spoke.
      let final = result.isFinal || (result.speechRecognitionMetadata?.speechDuration ?? 0) > 0
      if !words.isEmpty { feed.yield(.words(words, final: final)) }
    }
    if let error = error as NSError? {
      // It heard nobody for a while, or not a word: that is a pause, and it listens again.
      let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError
      let quiet =
        error.code == 1110
        || (error.code == 203 && underlying?.domain == "SiriSpeechErrorDomain"
          && underlying?.code == 1)
      if quiet { recognize() } else { feed.finish(throwing: error) }
    } else if result?.isFinal == true {
      recognize()
    }
  }
}
