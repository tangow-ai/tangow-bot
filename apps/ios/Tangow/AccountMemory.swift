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

@MainActor @Observable final class AccountMemory {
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
    guard !deleting, page.current else { return }
    generation += 1
    let start = generation
    do {
      let fresh = try await page.accountGroups(in: space)
      guard page.current, generation == start, !Task.isCancelled else { return }
      groups = fresh
      failed = false
      errors = errors.filter { record($0.key) != nil }
    } catch {
      if page.current && generation == start && !Task.isCancelled { failed = true }
    }
  }

  func forget(_ id: String, on page: BotModel) async {
    struct Reply: Decodable { let ok: Bool }
    guard page.current, !deleting, record(id)?.canDelete == true else { return }
    generation += 1
    deleting = true
    errors[id] = nil
    let previous = groups
    if let index = groups?.firstIndex(where: { $0.lines.contains { $0.record?.id == id } }) {
      groups?[index].lines.removeAll { $0.record?.id == id }
    }
    do {
      let reply: Reply = try await page.rpc("memory/delete", ["id": id], in: previous?.first?.legacySpace)
      if !reply.ok { throw Failure.server }
    } catch {
      if case Failure.rejected = error { groups = previous }
      errors[id] = settingsFailure(error, t("Could not delete memory"))
    }
    deleting = false
    await load(page, in: previous?.first?.legacySpace)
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
