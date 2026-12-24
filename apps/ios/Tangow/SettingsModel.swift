import SwiftUI

struct Archived: Decodable, Identifiable {
  let id, name: String
  let canManage: Bool?
  var bot: Bool { canManage == nil }
  var leave: Bool { canManage == false }
}

@MainActor @Observable final class SettingsModel {
  struct Profile: Decodable {
    let name, email: String?
    var displayName: String {
      guard let name, !name.isEmpty else { return "Your account" }
      return name
    }
    var initials: String {
      let letters = (name ?? "").split(whereSeparator: { $0.isWhitespace }).prefix(2).compactMap(
        \.first)
      return letters.isEmpty ? "?" : String(letters).uppercased()
    }
  }
  struct Review: Decodable { let enabled, checkerAvailable: Bool }
  struct Issue: Identifiable {
    let id, message: String
  }
  let session: Session
  var profile: Profile?
  var review: Review?
  var bots = [Archived]()
  var groups = [Archived]()
  var hint = false
  var failed = false
  var busy = false
  var loading = false
  var confirmation: Archived?
  var issue: Issue?

  init(_ session: Session) { self.session = session }

  private func rpc<T: Decodable & Sendable>(_ path: String, id: String = "", value: Bool = false)
    async throws -> T
  {
    try await session.ask(
      { try await $0.setting(path, id, value) }, then: { try await $0.reply(path, $1) })
  }

  func load() async {
    guard !busy else { return }
    busy = true
    loading = true
    defer {
      busy = false
      loading = false
    }
    failed = false
    do { profile = try await rpc("me") as Profile } catch { failed = true }
    do { review = try await rpc("autoReview/get") as Review } catch { failed = true }
    do { bots = try await rpc("bots/listArchived") } catch { failed = true }
    do { groups = try await rpc("groups/listArchived") } catch { failed = true }
    await updateHint()
  }

  private func updateHint() async {
    hint = false
    guard let review, review.enabled, review.checkerAvailable,
      (try? await rpc("spaces/list") as Bool) == true
    else { return }
    hint = (try? await rpc("decision/providerConfig") as Bool) == true
  }

  private func report(_ title: String, _ error: Error) {
    if case Failure.rejected(let message) = error {
      issue = Issue(id: title, message: message)
    } else {
      issue = Issue(id: title, message: "Try again.")
    }
  }

  func save(_ enabled: Bool) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      review = try await rpc("autoReview/set", value: enabled) as Review
      await updateHint()
    } catch { report("Could not save Auto Review", error) }
  }

  @discardableResult func submit(_ memories: Bool) -> Task<Void, Never>? {
    guard let item = confirmation else { return nil }
    confirmation = nil
    return Task { await change(item, restore: false, memories: memories) }
  }

  func change(_ item: Archived, restore: Bool = true, memories: Bool = false) async {
    guard !busy, !(restore && item.leave) else { return }
    busy = true
    defer { busy = false }
    let kind = item.bot ? "bot" : "group"
    let verb = restore ? "restore" : item.leave ? "leave" : "remove"
    do {
      let result: [String: Bool] = try await rpc("\(kind)s/\(verb)", id: item.id, value: memories)
      guard result["ok"] == true else { throw Failure.server }
      if item.bot {
        bots.removeAll { $0.id == item.id }
      } else {
        groups.removeAll { $0.id == item.id }
      }
      if restore { await session.refresh(again: true) }
    } catch { report("Could not \(verb == "remove" ? "delete" : verb) \(kind)", error) }
  }
}
