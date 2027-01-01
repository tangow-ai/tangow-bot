import SwiftUI

struct MemoryGroup: Decodable, Identifiable {
  struct Line: Decodable, Identifiable {
    let id: String
    let record: MemoryRecord?
    let note: MemoryDoc?
  }
  let spaceId, spaceName, legacySpace: String?
  let preview: Int
  var lines: [Line]
  var id: String? { spaceId }
}

extension BotModel {
  func accountGroups(in fixedSpace: String? = nil) async throws -> [MemoryGroup] {
    guard current, let engine = session.engine else { throw CancellationError() }
    if let channel {
      return try await rpc("memory/listRecords", context: ["groupId": channel.kind.id])
    }
    do {
      return try await rpc("memory/account")
    } catch Failure.missingRoute {
      let space = fixedSpace ?? self.space ?? session.selected
      @Sendable @MainActor func legacy(_ path: String) async throws -> String {
        guard current else { throw CancellationError() }
        do {
          return try await session.ask(
            in: space, { try await $0.botRequest(path, "", [:]) }, then: { _, raw in raw })
        } catch Failure.missingRoute where path == "memory/listRecords" {
          return #"{"json":[]}"#
        }
      }
      async let spaces = legacy("spaces/list")
      async let records = legacy("memory/listRecords")
      async let notes = legacy("memory/list")
      return try await engine.botReply("memory/account", spaces, ["records": records, "notes": notes])
    }
  }
}

@MainActor final class MemoryDeletion {
  private var uncertain: String?

  func reconcile(_ records: [MemoryRecord]) {
    if records.contains(where: { $0.id == uncertain }) { uncertain = nil }
  }

  func send(_ id: String, on page: BotModel, in space: String? = nil) async throws {
    struct Reply: Decodable { let ok: Bool }
    do {
      let reply: Reply = try await page.rpc("memory/delete", ["id": id], in: space)
      guard reply.ok else { throw Failure.rejected("") }
    } catch Failure.rejected("Resource not found") {
      guard uncertain == id else { throw Failure.rejected(t("Could not delete memory")) }
    } catch {
      if !NightReview.refused(error) { uncertain = id }
      throw error
    }
    uncertain = nil
  }
}

@MainActor @Observable final class AccountMemory {
  private let deletion = MemoryDeletion()
  let night = NightReview()
  private(set) var groups: [MemoryGroup]?
  private(set) var failed = false
  private(set) var deleting = false
  private(set) var errors = [String: String]()
  private var generation = 0

  func record(_ id: String) -> MemoryRecord? {
    for group in groups ?? [] {
      if let row = group.lines.first(where: { $0.record?.id == id }) { return row.record }
    }
    return nil
  }

  func load(_ page: BotModel, in space: String? = nil) async {
    guard !deleting else { return }
    await read(page, in: space)
  }

  private func read(_ page: BotModel, in space: String?) async {
    guard page.current else { return }
    generation += 1
    let start = generation
    do {
      let fresh = try await page.accountGroups(in: space)
      guard page.current, generation == start, !Task.isCancelled else { return }
      groups = fresh
      deletion.reconcile(fresh.flatMap { $0.lines.compactMap(\.record) })
      failed = false
      errors = errors.filter { record($0.key) != nil }
    } catch {
      if page.current && generation == start && !Task.isCancelled {
        if page.channel != nil, case Failure.rejected = error { groups = nil }
        failed = true
      }
    }
  }

  @discardableResult func forget(_ id: String, on page: BotModel) async -> Bool {
    guard page.current, !deleting else { return false }
    generation += 1
    deleting = true
    errors[id] = nil
    let accepted: Bool?
    let previous = groups
    if let index = groups?.firstIndex(where: { $0.lines.contains { $0.record?.id == id } }) {
      groups?[index].lines.removeAll { $0.record?.id == id }
    }
    do {
      try await deletion.send(id, on: page, in: previous?.first?.legacySpace)
      accepted = true
    } catch {
      accepted = NightReview.refused(error) ? false : nil
      if accepted == false { groups = previous }
      errors[id] = settingsFailure(error, t("Could not delete memory"))
    }
    await read(page, in: previous?.first?.legacySpace)
    deleting = false
    return accepted ?? (page.current && !Task.isCancelled && !failed && record(id) == nil)
  }
}

@MainActor final class NoteSave {
  private var uncertain = false

  func save(_ doc: MemoryDoc, _ draft: String, on page: BotModel) async throws {
    func matches(_ text: String) async throws -> Bool {
      let groups = try await page.accountGroups(in: doc.legacySpace)
      return groups.contains { $0.lines.contains { $0.note?.id == doc.id && $0.note?.content == text } }
    }
    if uncertain {
      let saved = try await matches(draft)
      uncertain = false
      if saved { return }
    }
    do {
      let _: MemoryDoc = try await page.rpc(
        "memory/update", ["documentId": doc.id, "content": draft, "revision": String(doc.revision)],
        in: doc.legacySpace)
    } catch {
      guard page.id.isEmpty, page.current else { throw error }
      uncertain = true
      guard let saved = try? await matches(draft) else { throw error }
      uncertain = false
      if !saved { throw error }
    }
  }
}

@MainActor final class RecordSave {
  private var currentID: String?
  private var uncertain: String?

  func deletionID(_ original: String, target: MemoryTarget, on page: BotModel) async throws -> String {
    do { if let uncertain { try await save(target, uncertain, on: page) } }
    catch Failure.missingRoute {}
    return currentID ?? original
  }

  func save(_ target: MemoryTarget, _ text: String, on page: BotModel) async throws {
    struct Reply: Decodable { let id: String }
    let space: String?
    var spaceId: String?
    switch target {
    case .note: throw Failure.server
    case .record(let id, let legacy):
      currentID = currentID ?? id
      space = legacy
    case .add(let group, let legacy):
      spaceId = group
      space = legacy
    }
    func send(_ value: String) async throws {
      var args = ["text": value]
      if let currentID { args["id"] = currentID } else { args["spaceId"] = spaceId }
      let reply: Reply = try await page.rpc("memory/save", args, in: space)
      currentID = reply.id
      uncertain = nil
    }
    func recover(_ sent: String) async throws -> Bool {
      if currentID != nil {
        try await send(sent)
      } else {
        let groups = try await page.accountGroups(in: space)
        currentID = groups.first { $0.id == spaceId }?.lines.first { $0.record?.text == sent }?.id
        uncertain = nil
      }
      return currentID != nil
    }
    if let uncertain {
      do {
        if try await recover(uncertain), uncertain == text { return }
      } catch {
        if currentID != nil { throw error }
        if uncertain != text { try await send(uncertain) }
      }
    }
    do {
      try await send(text)
    } catch {
      guard page.current, !NightReview.refused(error) else { throw error }
      uncertain = text
      guard try await recover(text) else { throw error }
    }
  }
}
