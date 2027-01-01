import SwiftUI

@MainActor @Observable final class NightReview {
  let apps = NightRows<NightSpace>("memory/nightApps")
  let findings = NightRows<Finding>("memory/observations")

  struct Status: Decodable {
    let enabled: Bool?
    let running, failed: Bool
    let date: String?
    let model: String
  }

  enum Change {
    case toggle(Bool)
    case model(String)

    var fields: [String: String] {
      switch self {
      case .toggle(let enabled): ["dreamOn": String(enabled)]
      case .model(let key): ["nightModel": key]
      }
    }

    func matches(_ status: Status) -> Bool {
      switch self {
      case .toggle(let enabled): status.enabled == enabled && !status.failed
      case .model(let key): status.model == key
      }
    }
  }

  private(set) var status: Status?
  private(set) var pending: Change?
  var displayed: Bool {
    if saving, case .toggle(let enabled) = pending { return enabled }
    return status?.enabled == true
  }
  private(set) var saving = false
  private(set) var error: String?
  private(set) var unreadable = false
  private var generation = 0

  func read(_ page: BotModel) async {
    guard !saving, page.current else { return }
    generation += 1
    let start = generation
    do {
      let fresh: Status = try await page.rpc("me", context: ["review": "true"])
      guard start == generation, !Task.isCancelled else { return }
      status = fresh
      unreadable = false
      if pending?.matches(fresh) == true { error = nil; pending = nil }
    } catch {
      if start == generation && !Task.isCancelled && status == nil { unreadable = true }
    }
  }

  static func refused(_ error: Error) -> Bool {
    if case Failure.rejected = error { return true }
    guard let network = error as? URLError else { return false }
    return [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed]
      .contains(network.code)
  }

  func save(_ page: BotModel, _ change: Change) async throws {
    guard page.current, !saving, let engine = page.session.engine else {
      throw CancellationError()
    }
    generation += 1
    saving = true
    defer { saving = false }
    error = nil
    if case .toggle = change { pending = change } else { pending = nil }
    do {
      let raw = try await Services(page.session, accountOnly: true).raw("preferences/update", change.fields)
      let next: Status = try await engine.botReply("me", raw, ["review": "true"])
      guard next.enabled != nil else { throw Failure.server }
      unreadable = false
      status = next
      pending = nil
    } catch {
      guard page.current else { throw CancellationError() }
      let fresh: Status? = try? await page.rpc("me", context: ["review": "true"])
      if let fresh {
        status = fresh
        if change.matches(fresh) { pending = nil; return }
      } else if !Self.refused(error) {
        status = nil
        unreadable = true
      }
      if case .toggle = change { self.error = settingsFailure(error, t("Could not save")) }
      throw error
    }
  }
}

struct NightSettings: View {
  let page: BotModel
  let night: NightReview
  let choices: ModelSettings.Memory?

  private func change(_ enabled: Bool) {
    Task { try? await night.save(page, .toggle(enabled)) }
  }

  var body: some View {
    if let status = night.status, status.enabled != nil {
      Section(t("At night")) {
        Toggle(isOn: Binding(get: { night.displayed }, set: change)) {
          VStack(alignment: .leading) {
            Text(t("Review every night"))
            if status.running {
              Text(t("Reviewing now")).font(.footnote).foregroundStyle(.secondary)
            } else if status.failed {
              Text(t("Last review failed")).font(.footnote).foregroundStyle(Tokens.destructive)
            } else if let date = status.date {
              Text(t("Last review {date}", ["date": date])).font(.footnote).foregroundStyle(.secondary)
            }
          }
        }
        if let error = night.error { SettingsError(message: error) }
        if status.failed || night.error != nil {
          Button(t("Retry")) {
            Task { try? await night.save(page, night.pending ?? .toggle(true)) }
          }.fontWeight(.semibold)
        }
        if night.displayed, let choices {
          NavigationLink {
            ModelPicker(title: t("Model"), options: choices.options, selection: status.model) { key in
              try await night.save(page, .model(key))
            }
          } label: {
            LabeledContent(t("Model"), value: choices.options.first { $0.value == status.model }?.label ?? choices.label)
          }
        }
        if night.displayed { NightAppsLink(page: page, list: night.apps) }
      }.disabled(night.saving)
    } else if night.unreadable {
      Section(t("At night")) {
        if let error = night.error { SettingsError(message: error) }
        Button(t("Retry")) { Task { await night.read(page) } }
      }
    }
  }
}
