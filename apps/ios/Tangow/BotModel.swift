import SwiftUI

struct BotProfile: Decodable {
  let name, title, description, avatar, status: String
  let working, readOnly: Bool
  let limits: [String: Int]
  let memoryScope: String
}

struct BotActivity: Decodable {
  struct Day: Decodable, Identifiable {
    let id, time: String
    let rows: [Item]
  }
  struct Item: Decodable, Identifiable {
    let id, title: String
    let time, state, detail, reason, source, group: String?
    let stop, helper: Bool?
    let runs: [Item]?
  }
  let days: [Day]
  let previous: String
  let cursor: String?
}

@MainActor @Observable final class BotModel {
  let session: Session
  let id: String
  let chat: Chat?
  private weak var engine: Engine?
  private let space: String?
  private let generation: Int
  var current: Bool {
    session.engine === engine && engine != nil && session.selected == space
      && session.revision == generation
  }
  var profile: BotProfile?
  var locked: Bool { profile?.readOnly != false || !current || gone }
  var gone = false
  var failed = false
  var issue: String?
  var edits = [String: String]()
  var errors = Set<String>()
  var saving = Set<String>()
  private var version = 0
  var activity: BotActivity?
  var loading = false
  var activityFailed = false
  var stopping = Set<String>()
  var busy = false
  var scratchDraft = ""

  init(_ session: Session, id: String, chat: Chat? = nil) {
    self.session = session
    self.id = id
    self.chat = chat
    engine = session.engine
    space = session.selected
    generation = session.revision
  }

  func rpc<T: Decodable & Sendable>(
    _ path: String, _ args: [String: String] = [:],
    context: [String: String] = [:]
  ) async throws -> T {
    guard current, !gone else { throw CancellationError() }
    let result: T = try await session.ask(
      for: chat, { try await $0.botRequest(path, id, args) },
      then: { try await $0.botReply(path, $1, context) })
    guard current, !gone else { throw CancellationError() }
    return result
  }

  func read() async {
    let start = version
    do {
      let fresh: BotProfile = try await rpc("bots/get")
      guard start == version else { return }
      profile = fresh
      failed = false
      if fresh.readOnly {
        scratchDraft = ""
        edits.removeAll()
        errors.removeAll()
      }
    } catch Failure.rejected {
      if current {
        gone = true
        if let chat { session.conversation(with: chat).leave() }
      }
    } catch { failed = true }
  }

  func value(_ field: String) -> String {
    edits[field] ?? stored(field)
  }

  private func stored(_ field: String) -> String {
    switch field {
    case "name": profile?.name ?? ""
    case "title": profile?.title ?? ""
    case "memoryScope": profile?.memoryScope ?? ""
    default: profile?.description ?? ""
    }
  }

  func edit(_ field: String, _ text: String) {
    guard !locked, text.utf16.count <= (profile?.limits[field] ?? Int.max) else { return }
    edits[field] = text
    errors.remove(field)
  }

  func save(_ field: String) async {
    guard !locked, let draft = edits[field], saving.insert(field).inserted else { return }
    defer { saving.remove(field) }
    errors.remove(field)
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text != stored(field), field != "name" || !text.isEmpty else {
      edits[field] = nil
      return
    }
    do {
      let updated: BotProfile = try await rpc("bots/update", [field: text])
      version += 1
      guard !locked else { return }
      profile = updated
      if edits[field] == draft { edits[field] = nil }
      await session.refresh(again: true)
    } catch { if !locked { errors.insert(field) } }
  }

  func loadActivity(earlier: Bool = false) async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    do {
      let args = earlier ? ["cursor": activity?.cursor ?? ""] : [:]
      activity = try await rpc(
        "bots/activity", args,
        context: [
          "previous": activity?.previous ?? "", "zone": TimeZone.current.identifier,
          "earlier": earlier ? "1" : "",
        ])
      activityFailed = false
    } catch { if !Task.isCancelled { activityFailed = true } }
  }

  func stop(_ item: BotActivity.Item) async {
    guard !locked, item.stop == true, stopping.insert(item.id).inserted else { return }
    defer { stopping.remove(item.id) }
    do {
      let _: [String: Bool] = try await rpc("runs/stop", ["runId": item.id])
      await loadActivity()
    } catch { issue = t("Failed to stop work") }
  }

  func remove(memories: Bool?) async {
    guard !locked, !busy, session.primary?.id != id else { return }
    busy = true
    defer { busy = false }
    do {
      if let memories {
        let _: [String: Bool] = try await session.ask(
          for: chat,
          { try await $0.setting("bots/remove", id, memories) },
          then: { try await $0.reply("bots/remove", $1) })
      } else {
        let _: [String: Bool] = try await rpc("bots/archive")
      }
      guard current else { return }
      gone = true
      if let chat { session.conversation(with: chat).leave() }
      await session.refresh(again: true)
    } catch { issue = memories == nil ? t("Could not archive bot") : t("Could not delete bot") }
  }
}
