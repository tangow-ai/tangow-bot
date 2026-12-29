import SwiftUI

struct BotProfile: Decodable {
  var name, title, description: String
  struct CharacterOption: Decodable, Identifiable { let id, name: String }
  var avatar: String
  let status: String
  let topLevel, owner: Bool
  var access: BotAccess
  let spaceId: String
  let characters: [CharacterOption]
  var settings: [String: String]
  let working, readOnly, configured, archived: Bool
  let limits: [String: Int]
}

struct BotActivity: Decodable {
  struct Day: Decodable, Identifiable {
    let id, time: String
    let rows: [Item]
  }
  struct Item: Decodable, Identifiable {
    let id, title: String
    let time, state, status, detail, reason, source, group: String?
    let routineId: String?
    let stop, helper, creation: Bool?
    let runs: [Item]?
  }
  let days: [Day]
  let previous: String
  let cursor: String?
}

@MainActor @Observable final class BotDrafts {
  let routines = RoutineStore()
  var edits = [String: String]()
  var errors = Set<String>()
  var saving = Set<String>()
  var version = 0
  var failures = [String: String]()
  var pending = [String: String]()
  var originals = [String: String]()
}

@MainActor @Observable final class BotModel {
  let session: Session
  let id: String
  let chat: Chat?
  let channel: GroupForm?
  let accountMemory: AccountMemory
  private weak var engine: Engine?
  let space: String?
  private let generation: Int
  var current: Bool {
    guard session.engine === engine, engine != nil else { return false }
    if let channel { return !channel.finished && session.revision == generation }
    return id.isEmpty || (session.selected == space && session.revision == generation)
  }
  var supportsRemoved: Bool { !locked && profile?.owner == true && nightAvailable }
  var nightAvailable = false
  var viewerLoaded = false
  var viewerPrimary: String?
  var isPrimary: Bool { viewerPrimary == id || session.primary?.id == id }
  var canShare: Bool { !isPrimary || profile?.access.canShareAsPrimary == true }
  var confirmPrimary = false
  var retryConsent: Bool?
  var personal = false
  var profile: BotProfile?
  var locked: Bool { profile?.readOnly != false || !current || gone }
  var gone = false
  var failed = false
  var issue: String?
  let drafts: BotDrafts
  var edits: [String: String] {
    get { drafts.edits }
    set { drafts.edits = newValue }
  }
  var errors: Set<String> {
    get { drafts.errors }
    set { drafts.errors = newValue }
  }
  var saving: Set<String> {
    get { drafts.saving }
    set { drafts.saving = newValue }
  }
  var routineFilter = ""
  var activity: BotActivity?
  var loading = false
  var paging = false
  var activityFailed = false
  var failedEarlier = false
  var expanded = Set<String>()
  var stopping = Set<String>()
  var busy = false
  var selectedSkill: BotSkills.Skill?
  let memories = MemoryList()
  var memoryVersion = 0
  var scratchDraft = ""

  init(_ session: Session, id: String, chat: Chat? = nil, channel: GroupForm? = nil) {
    self.channel = channel
    accountMemory = channel == nil ? session.account.memories : AccountMemory()
    self.session = session
    self.id = id
    drafts = session.botDrafts[id] ?? BotDrafts()
    session.botDrafts[id] = drafts
    self.chat = chat
    engine = session.engine
    space = session.selected
    generation = session.revision
  }

  func rpc<T: Decodable & Sendable>(
    _ path: String, _ args: [String: String] = [:],
    context: [String: String] = [:], in fixedSpace: String? = nil
  ) async throws -> T {
    guard current, !gone else { throw CancellationError() }
    var input = args
    if let channel {
      guard !channel.kind.id.isEmpty else { throw CancellationError() }
      input["groupId"] = channel.kind.id
    }
    let result: T = try await session.ask(
      for: chat, in: channel?.key.space ?? fixedSpace, accountOnly: id.isEmpty && channel == nil,
      { try await $0.botRequest(path, id, input) },
      then: { try await $0.botReply(path, $1, context) })
    guard current, !gone else { throw CancellationError() }
    return result
  }

  func read() async {
    let start = drafts.version
    do {
      let fresh: BotProfile = try await rpc("bots/get")
      guard start == drafts.version || profile == nil else { return }
      profile = fresh
      failed = false
      if fresh.readOnly {
        scratchDraft = ""
        edits.removeAll()
        errors.removeAll()
        drafts.failures.removeAll()
        drafts.pending.removeAll()
        drafts.originals.removeAll()
      }
    } catch Failure.rejected {
      if current {
        session.botDrafts[id] = nil
        gone = true
        if let chat, !chat.isGroup, chat.id == id { session.conversation(with: chat).leave() }
      }
    } catch { failed = true }
  }

  func value(_ field: String) -> String {
    edits[field] ?? stored(field)
  }

  func stored(_ field: String) -> String {
    switch field {
    case "name": profile?.name ?? ""
    case "title": profile?.title ?? ""
    case "description": profile?.description ?? ""
    default: profile?.settings[field] ?? ""
    }
  }

  func edit(_ field: String, _ text: String) {
    guard !locked else { return }
    let input =
      field == "description" || field == "instructions"
      ? text : String(text.prefix { !$0.isNewline })
    let limit = profile?.limits[field] ?? Int.max
    let value = limited(input, old: self.value(field), limit: limit)
    if (field == "description" || field == "instructions") && drafts.originals[field] == nil {
      drafts.originals[field] = stored(field)
    }
    edits[field] = value
    drafts.failures[field] = nil
    errors.remove(field)
  }

  func save(_ field: String) async {
    guard !locked, let draft = edits[field], saving.insert(field).inserted else { return }
    defer { saving.remove(field) }
    if let original = drafts.originals[field], original != stored(field) { return }
    errors.remove(field)
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text != stored(field), field != "name" || !text.isEmpty else {
      edits[field] = nil
      drafts.originals[field] = nil
      return
    }
    do {
      let updated: BotProfile = try await rpc("bots/update", [field: text])
      drafts.version += 1
      guard !locked else { return }
      switch field {
      case "name": profile?.name = updated.name
      case "title": profile?.title = updated.title
      case "description": profile?.description = updated.description
      default: profile?.settings[field] = updated.settings[field]
      }
      if edits[field] == draft { edits[field] = nil }
      Task { await session.refresh(again: true) }
      drafts.originals[field] = nil
    } catch {
      if !locked {
        errors.insert(field)
        drafts.failures[field] = settingsFailure(error, t("Could not save"))
      }
    }
  }

  func loadActivity(earlier: Bool = false) async {
    if loading {
      if earlier { paging = true }
      return
    }
    loading = true
    paging = earlier
    defer {
      loading = false
      let queued = paging && !earlier && activity?.cursor != nil
      paging = false
      if queued { Task { await loadActivity(earlier: true) } }
    }
    do {
      var args = earlier ? ["cursor": activity?.cursor ?? ""] : [:]
      if !routineFilter.isEmpty { args["routineId"] = routineFilter }
      let next: BotActivity = try await rpc(
        "bots/activity", args,
        context: [
          "routineId": routineFilter, "previous": activity?.previous ?? "",
          "zone": TimeZone.current.identifier,
          "earlier": earlier ? "1" : "",
        ])
      activity = next
      if earlier || !failedEarlier {
        activityFailed = false
        failedEarlier = false
      }
    } catch {
      guard current, !gone, !Task.isCancelled else { return }
      activityFailed = true
      failedEarlier = earlier
    }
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
    guard !locked, session.primary?.id != id else { return }
    await removeOwned(memories: memories)
  }

  func removeOwned(memories: Bool?) async {
    guard !busy, current, !gone, chat?.shared != true, chat?.isGroup != true else { return }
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
      session.botDrafts[id] = nil
      gone = true
      if let chat, !chat.isGroup, chat.id == id { session.conversation(with: chat).leave() }
      await session.refresh(again: true)
    } catch { issue = memories == nil ? t("Could not archive bot") : t("Could not delete bot") }
  }
}

func limited(_ input: String, old: String, limit: Int) -> String {
  var value = input
  if input.utf16.count > limit {
    let head = old.commonPrefix(with: input)
    let tail = String(
      zip(old.dropFirst(head.count).reversed(), input.dropFirst(head.count).reversed()).prefix {
        $0 == $1
      }.map { $0.0 }.reversed())
    var remaining = limit - head.utf16.count - tail.utf16.count
    value =
      head
      + String(
        input.dropFirst(head.count).dropLast(tail.count).prefix {
          remaining -= $0.utf16.count
          return remaining >= 0
        }) + tail
  }
  return value
}
