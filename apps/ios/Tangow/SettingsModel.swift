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
    let isDeploymentOwner: Bool?
    let initials: String
    var displayName: String {
      guard let name, !name.isEmpty else { return t("Your account") }
      return name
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
  /// The switch or an archive action waits for the server.
  var busy = false
  private var loadedBots = false
  private var loadedGroups = false
  private var hintRevision = 0
  var loading = false
  var confirmation: Archived?
  var issue: Issue?

  private let space: String?
  private weak var engine: Engine?

  init(_ session: Session) {
    self.session = session
    space = session.selected
    engine = session.engine
  }

  private func rpc<T: Decodable & Sendable>(_ path: String, id: String = "", value: Bool = false)
    async throws -> T
  {
    guard engine === session.engine, space == session.selected else { throw CancellationError() }
    return try await session.ask(
      { try await $0.setting(path, id, value) }, then: { try await $0.reply(path, $1) })
  }

  func load() async {
    guard !loading else { return }
    loading = true
    failed = false
    async let account: Void = loadProfile()
    async let actions: Void = loadReview()
    async let archivedBots: Void = loadBots()
    async let archivedGroups: Void = loadGroups()
    _ = await (account, actions, archivedBots, archivedGroups)
    loading = false
    await updateHint()
  }

  private func loadProfile() async {
    guard profile == nil else { return }
    do { profile = try await rpc("me") as Profile } catch { failed = true }
  }

  private func loadReview() async {
    guard review == nil else { return }
    do { review = try await rpc("autoReview/get") as Review } catch { failed = true }
  }

  private func loadBots() async {
    guard !loadedBots else { return }
    do {
      bots = try await rpc("bots/listArchived")
      loadedBots = true
    } catch { failed = true }
  }

  private func loadGroups() async {
    guard !loadedGroups else { return }
    do {
      groups = try await rpc("groups/listArchived")
      loadedGroups = true
    } catch { failed = true }
  }

  private func updateHint() async {
    hintRevision += 1
    let revision = hintRevision
    hint = false
    guard let review, review.enabled, review.checkerAvailable,
      (try? await rpc("spaces/list") as Bool) == true
    else { return }
    let missing = try? await rpc("decision/providerConfig") as Bool
    if revision == hintRevision { hint = missing == true }
  }

  private func report(_ title: String, _ error: Error) {
    guard session.signedIn, !(error is CancellationError) else { return }
    if case Failure.rejected(let message) = error {
      issue = Issue(id: title, message: message)
    } else {
      issue = Issue(id: title, message: t("Try again."))
    }
  }

  func save(_ enabled: Bool) async {
    guard !busy else { return }
    busy = true
    do {
      review = try await rpc("autoReview/set", value: enabled) as Review
    } catch {
      busy = false
      report(t("Could not save Auto Review"), error)
      return
    }
    busy = false
    await updateHint()
  }

  @discardableResult func submit(_ memories: Bool) -> Task<Void, Never>? {
    guard let item = confirmation else { return nil }
    confirmation = nil
    return Task { await change(item, restore: false, memories: memories) }
  }

  func change(_ item: Archived, restore: Bool = true, memories: Bool = false) async {
    guard !busy, !(restore && item.leave) else { return }
    busy = true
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
    } catch {
      busy = false
      report(item.bot ? (restore ? t("Could not restore bot") : t("Could not delete bot")) : (restore ? t("Could not restore channel") : item.leave ? t("Could not leave channel") : t("Could not delete channel")), error)
      return
    }
    busy = false
    if restore { await session.refresh(again: true) }
  }
}
