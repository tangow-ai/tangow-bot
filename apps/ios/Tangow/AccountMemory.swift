import SwiftUI

struct MemoryGroup: Decodable, Identifiable {
  struct Line: Decodable, Identifiable {
    let id: String
    let record: MemoryRecord?
    let note: MemoryDoc?
  }
  let spaceId, spaceName: String?
  let preview: Int
  var lines: [Line]
  var id: String? { spaceId }
}

extension BotModel {
  func accountGroups() async throws -> [MemoryGroup] {
    guard current, let engine = session.engine else { throw CancellationError() }
    do {
      return try await rpc("memory/account")
    } catch Failure.missingRoute {
      let space = session.selected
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

  func load(_ page: BotModel) async {
    guard !deleting, page.current else { return }
    generation += 1
    let start = generation
    do {
      let fresh = try await page.accountGroups()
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
      let reply: Reply = try await page.rpc("memory/delete", ["id": id])
      if !reply.ok { throw Failure.server }
    } catch {
      if case Failure.rejected = error { groups = previous }
      errors[id] = settingsFailure(error, t("Could not delete memory"))
    }
    deleting = false
    await load(page)
  }
}
