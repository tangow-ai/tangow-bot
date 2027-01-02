import AVFoundation
import ExpoModulesCore
import UIKit
import WebRTC

public class TangowLiveVoiceModule: Module {
  private let line = DispatchQueue(label: "tangow.voice", qos: .userInteractive)
  private let audio = DispatchQueue(label: "tangow.voice.audio", qos: .userInitiated)
  private var observers: [NSObjectProtocol] = []
  private var timer: DispatchSourceTimer?
  private var generation = 0
  private var activated = false
  private var wasAwake: Bool?

  public func definition() -> ModuleDefinition {
    Name("TangowLiveVoice")
    Events("onStop")

    OnCreate { self.observe() }
    OnDestroy {
      self.observers.forEach(NotificationCenter.default.removeObserver)
      self.stop("destroyed")
    }

    Function("start") { () -> Int in
      RTCAudioSession.sharedInstance().useManualAudio = true
      return self.line.sync {
        guard self.timer == nil else { return self.generation }
        self.generation += 1
        let id = self.generation
        let timer = DispatchSource.makeTimerSource(queue: self.line)
        timer.setEventHandler { [weak self] in self?.silence("timeout") }
        self.timer = timer
        self.arm()
        timer.resume()
        DispatchQueue.main.async {
          guard UIApplication.shared.applicationState != .background else {
            self.stop("background", id: id)
            return
          }
          guard self.isLive(id) else { return }
          self.wasAwake = UIApplication.shared.isIdleTimerDisabled
          UIApplication.shared.isIdleTimerDisabled = true
          self.audio.async { self.openAudio(id) }
        }
        return id
      }
    }

    Function("signal") { self.line.async { self.arm() } }
    Function("stop") { self.stop("button") }
  }

  private func isLive(_ id: Int) -> Bool {
    line.sync { generation == id && timer != nil }
  }

  private func arm() {
    timer?.schedule(deadline: .now() + .seconds(30))
  }

  private func stop(_ reason: String, id: Int? = nil) {
    line.async {
      if id == nil || id == self.generation { self.silence(reason) }
    }
  }

  private func silence(_ reason: String) {
    guard let timer else { return }
    RTCAudioSession.sharedInstance().isAudioEnabled = false
    timer.cancel()
    self.timer = nil
    let id = generation
    audio.async { self.releaseAudio() }
    DispatchQueue.main.async {
      if let wasAwake = self.wasAwake {
        UIApplication.shared.isIdleTimerDisabled = wasAwake
        self.wasAwake = nil
      }
      self.sendEvent("onStop", ["id": id, "reason": reason])
    }
  }

  private func openAudio(_ id: Int) {
    guard isLive(id) else { return }
    let session = RTCAudioSession.sharedInstance()
    let config = RTCAudioSessionConfiguration.webRTC()
    config.category = AVAudioSession.Category.playAndRecord.rawValue
    config.mode = AVAudioSession.Mode.voiceChat.rawValue
    config.categoryOptions = [.allowBluetoothHFP]
    RTCAudioSessionConfiguration.setWebRTC(config)

    session.lockForConfiguration()
    defer { session.unlockForConfiguration() }
    do {
      let headphones = Self.external(session.currentRoute)
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: config.categoryOptions)
      try session.session.setAllowHapticsAndSystemSoundsDuringRecording(true)
      try session.setActive(true)
      activated = true
      if !Self.external(session.currentRoute) {
        guard !headphones else { return stop(Self.lostOutput(), id: id) }
        try session.overrideOutputAudioPort(.speaker)
      }
      line.sync {
        if generation == id && timer != nil { session.isAudioEnabled = true }
      }
    } catch {
      stop("audio", id: id)
    }
  }

  private func releaseAudio() {
    let session = RTCAudioSession.sharedInstance()
    session.lockForConfiguration()
    defer { session.unlockForConfiguration() }
    try? session.session.setAllowHapticsAndSystemSoundsDuringRecording(false)
    if activated {
      try? session.setActive(false)
      activated = false
    }
  }

  private static func external(_ route: AVAudioSessionRouteDescription?) -> Bool {
    route?.outputs.contains { ![.builtInSpeaker, .builtInReceiver].contains($0.portType) } ?? false
  }

  /// The sound left for the phone's speaker: lost at every start when the output has no microphone.
  private static func lostOutput() -> String {
    let inputs = AVAudioSession.sharedInstance().availableInputs ?? []
    return inputs.allSatisfy { $0.portType == .builtInMic } ? "speaker" : "headphones"
  }

  private func observe() {
    func on(_ name: Notification.Name, _ handle: @escaping (Notification) -> Void) {
      observers.append(
        NotificationCenter.default.addObserver(
          forName: name, object: nil, queue: nil, using: handle))
    }
    on(AVAudioSession.routeChangeNotification) { [weak self] note in
      let info = note.userInfo
      let reason = info?[AVAudioSessionRouteChangeReasonKey] as? UInt
      if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
        self?.stop("headphones")
        return
      }
      let previous =
        info?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
      if Self.external(previous) && !Self.external(AVAudioSession.sharedInstance().currentRoute) {
        let ours = reason == AVAudioSession.RouteChangeReason.categoryChange.rawValue
        self?.stop(ours ? Self.lostOutput() : "headphones")
      }
    }
    on(AVAudioSession.interruptionNotification) { [weak self] note in
      if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        == AVAudioSession.InterruptionType.began.rawValue
      {
        self?.stop("interruption")
      }
    }
    on(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in self?.stop("reset") }
    on(UIApplication.didEnterBackgroundNotification) { [weak self] _ in self?.stop("background") }
  }
}
