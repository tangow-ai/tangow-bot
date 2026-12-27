import SwiftUI

struct LiveStatus: Decodable {
  let state, mode, key, title, label, placeholder: String
  let renew: Double
  let control, requested, update, takeControl, modePicker: Bool
}

@MainActor @Observable final class LiveComputer {
  enum Action: Equatable {
    case boot, watch, take
    case release(String?)
    case mode(String)
    case retry
  }
  let api: Services
  let chat: Chat
  private(set) var status: LiveStatus?
  private(set) var screen: URL?
  private(set) var attempt = UUID()
  private(set) var busy: Action?
  private(set) var error: String?
  private var readAt: ContinuousClock.Instant?
  private var revision = 0
  private var failedSince: ContinuousClock.Instant?
  private var reloadPending = false
  private var started = false
  private var visible = false
  private var ping: Task<Void, Never>?
  private var read: Task<Void, Never>?
  private var write: Task<Void, Never>?
  var full = false

  init(_ session: Session, _ chat: Chat) {
    self.chat = chat
    api = Services(session, chat: chat)
    withObservationTracking {
      _ = session.revision
      _ = session.engine
    } onChange: { [weak self] in
      Task { @MainActor in self?.leave() }
    }
  }

  var title: String { status?.title ?? t("Team Computer") }
  var running: Bool { visible && status?.state == "running" }
  private var fields: [String: String] { ["botId": chat.id] }

  func leave() {
    visible = false
    syncHeartbeat()
    revision += 1
    read?.cancel()
    write?.cancel()
    busy = nil
    clear()
    status = nil
    started = false
    failedSince = nil
    reloadPending = false
    full = false
  }

  private func clear() {
    screen = nil
    readAt = nil
    attempt = UUID()
  }

  private func syncHeartbeat() {
    if !running {
      ping?.cancel()
      ping = nil
    } else if ping == nil {
      ping = Task { await heartbeat() }
    }
  }

  private func heartbeat() async {
    while running && !Task.isCancelled {
      _ = try? await api.raw("computer/heartbeat", fields)
      do { try await Task.sleep(for: .seconds(60)) } catch { return }
    }
  }

  func show(_ active: Bool) {
    guard active != visible else { return }
    visible = active
    syncHeartbeat()
    read?.cancel()
    if active { poll() }
  }

  func poll(force: Bool = false) {
    reloadPending = reloadPending || force
    guard visible, busy == nil else { return }
    read?.cancel()
    read = Task {
      while !Task.isCancelled {
        do {
          try await refresh(force: reloadPending)
          reloadPending = false
          if !started, status?.state != "booting", status?.state != "suspended" {
            act(.boot)
            return
          }
        } catch is CancellationError {
          if !Task.isCancelled { leave() }
          return
        } catch {
          if !Task.isCancelled {
            let refused: Bool
            switch error {
            case Failure.rejected, Failure.unauthorized, is AccessRefusal: refused = true
            default: refused = false
            }
            let since = failedSince ?? .now
            failedSince = since
            if refused
              || (status?.control == true && since.duration(to: .now) >= .seconds(10))
            {
              clear()
              status = nil
              syncHeartbeat()
            }
            if status == nil { self.error = t("Could not open computer") }
          }
        }
        do { try await Task.sleep(for: .seconds(2)) } catch { return }
      }
    }
  }

  private func refresh(force: Bool, attempts: Int = 1) async throws {
    let raw = try await api.raw("computer/status", fields)
    guard let engine = api.session.engine else { throw CancellationError() }
    let next = try await engine.liveStatus(raw, chat)
    try api.check()
    if next.key != status?.key { clear() }
    failedSince = nil
    if status == nil || next.state == "booting"
      || (next.state == "running" && status?.state != "running")
    {
      self.error = nil
    }
    status = next
    syncHeartbeat()
    guard next.state == "running" else {
      clear()
      return
    }
    if !force, let readAt, readAt.duration(to: .now) < .milliseconds(next.renew) { return }
    let start = ContinuousClock.now
    for i in 1...attempts {
      do {
        let value: String? = try await api.read("computer/screenUrl", fields)
        let url = value.flatMap { screenURL($0, server: api.session.endpoint?.origin) }
        if url != nil || i == attempts {
          if url != screen { clear() }
          screen = url
          readAt = start
          return
        }
      } catch {
        try api.check()
        if i == attempts { return }
      }
      try await Task.sleep(for: .milliseconds(400))
    }
  }

  func act(_ action: Action) {
    guard visible, busy == nil else { return }
    if action == .take && status?.takeControl != true { return }
    read?.cancel()
    busy = action
    error = nil
    let current = revision
    let wasFull = full
    if action == .watch { full = true }
    write = Task {
      defer {
        if current == revision {
          busy = nil
          poll()
        }
      }
      do {
        switch action {
        case .boot, .watch, .take:
          if action == .boot || screen == nil || status?.state != "running" {
            started = true
            _ = try await api.raw("computer/boot", fields)
          }
          if action == .take {
            try await transfer(taking: true)
            if !wasFull { full = true }
          } else {
            try await refresh(force: action != .boot || screen == nil, attempts: 5)
          }
        case .release(let reason):
          try await transfer(taking: false, reason: reason)
          full = false
        case .mode(let mode):
          guard status?.modePicker == true, mode != status?.mode else { return }
          if status?.control == true {
            try await transfer(taking: false, reason: status?.requested == true ? "skipped" : nil)
          }
          clear()
          do { _ = try await api.raw("computer/mode", ["botId": chat.id, "mode": mode]) } catch {
            try api.check()
          }
          try await refresh(force: true)
          guard status?.mode == mode else { throw Failure.server }
          started = false
        case .retry:
          try await refresh(force: true, attempts: 5)
          attempt = UUID()
        }
      } catch {
        guard current == revision, !Task.isCancelled else { return }
        let fallback =
          switch action {
          case .release: t("Could not continue")
          case .mode: t("Could not switch computer")
          default: t("Could not open computer")
          }
        let reason = settingsFailure(error, fallback)
        self.error = reason.contains("/novnc/") || reason.contains("://") ? fallback : reason
      }
    }
  }

  private func transfer(taking: Bool, reason: String? = nil) async throws {
    var values = fields
    values["reason"] = reason
    clear()
    var refusal: Error?
    do { _ = try await api.raw(taking ? "computer/takeover" : "computer/release", values) } catch {
      try api.check()
      refusal = error
    }
    do { try await refresh(force: true, attempts: taking ? 5 : 1) } catch {
      try api.check()
      status = nil
      syncHeartbeat()
      throw error
    }
    guard status?.control == taking else { throw refusal ?? Failure.server }
  }
}

func screenURL(_ value: String, server: URL?) -> URL? {
  guard var parts = URLComponents(string: value, encodingInvalidCharacters: false),
    let host = parts.host?.lowercased(), !host.isEmpty, parts.user == nil, parts.password == nil,
    ["https", "http"].contains(parts.scheme?.lowercased()),
    !parts.percentEncodedPath.lowercased().contains("%2e"),
    !parts.path.split(separator: "/").contains("..")
  else { return nil }
  let loopback = ["localhost", "127.0.0.1", "[::1]"]
  if loopback.contains(host), let other = server?.host(), !loopback.contains(other) {
    parts.host = other
  }
  if parts.port == (parts.scheme == "https" ? 443 : 80) { parts.port = nil }
  return parts.url
}
