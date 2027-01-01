import SwiftUI

enum FormKind: Hashable {
  case bot, space, group
  case edit(String)
  var id: String {
    if case .edit(let id) = self { return id }
    return ""
  }
  var title: String {
    switch self {
    case .bot: t("New bot")
    case .space: t("New space")
    case .group: t("New channel")
    case .edit: t("Channel settings")
    }
  }
}

struct FormKey: Hashable {
  let kind: FormKind
  let space: String
}
struct Candidate: Decodable {
  let id: String
  let raw: String?
}
struct Created: Decodable {
  let id, name: String
  let chat: Chat?
}
struct GroupLimits: Decodable { let min, max, description: Int }
struct MemberOption: Decodable, Identifiable {
  let id, name: String
  let avatar, status: String?
  let person: BotShare.Person?

  init(_ person: BotShare.Person) {
    id = person.userId
    name = person.name
    self.person = person
    avatar = nil
    status = nil
  }

  init(from decoder: Decoder) throws {
    struct Option: Decodable {
      let id, name: String
      let avatar, status, image: String?
    }
    let row = try Option(from: decoder)
    id = row.id
    name = row.name
    avatar = row.avatar
    status = row.status
    person =
      avatar == nil
      ? BotShare.Person(userId: id, name: name, photo: row.image.flatMap(AccountState.decode)) : nil
  }
}
struct GroupDetails: Decodable {
  let id, name, description, snapshot: String
  let manage: Bool
  let lead: String?
  let bots, people: [MemberOption]
}

@MainActor @Observable final class GroupForm: Identifiable {
  let key: FormKey
  var kind: FormKind { key.kind }
  var name = ""
  var description = ""
  var bots = [String]()
  var people = [String]()
  var lead = ""
  var original: GroupDetails?
  var limits: GroupLimits?
  var availableBots = [MemberOption]()
  var availablePeople = [MemberOption]()
  var busy = false
  var finished = false
  var error: String?
  var loadError: String?
  var botError: String?
  var peopleError: String?
  private var generation = 0
  // A retry first checks for a late arrival against the original list.
  private struct Attempt {
    let name, description: String
    let bots, people: [String]
    let ids: Set<String>?
    let expires = ContinuousClock.now.advanced(by: .seconds(60))
  }
  private var attempt: Attempt?
  var checking = false
  var failedAction = ""

  init(_ key: FormKey) { self.key = key }

  var valid: Bool {
    guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
    if kind == .space { return true }
    guard let limits else { return false }
    return (limits.min...limits.max).contains(bots.count)
  }

  private func engine(_ session: Session) throws -> Engine {
    guard let engine = session.engine, session.forms[key] === self else {
      throw CancellationError()
    }
    return engine
  }

  private func fields(_ id: String, _ latest: String) -> [String: String] {
    [
      "id": id, "space": key.space, "name": name, "description": description,
      "lead": lead, "original": original?.snapshot ?? "", "latest": latest,
    ]
  }

  private func raw(_ session: Session, _ path: String, id: String = "", latest: String = "")
    async throws -> String
  {
    let engine = try engine(session)
    guard let request = try await engine.creationRequest(path, fields(id, latest), bots, people)
    else {
      return "{}"
    }
    guard session.engine === engine else { throw CancellationError() }
    return try await session.ask(in: key.space, { _ in request }) { _, raw in raw }
  }

  private func read<T: Decodable & Sendable>(_ session: Session, _ path: String, id: String = "")
    async throws -> T
  {
    let reply = try await raw(session, path, id: id)
    return try await engine(session).creationReply(path, reply, id)
  }

  private func candidates(_ session: Session, _ path: String, _ expected: String) async throws
    -> [Candidate]
  {
    let list = try await raw(session, path.replacingOccurrences(of: "/create", with: "/list"))
    return try await engine(session).candidates(path, list, expected)
  }

  func create(_ session: Session, open: (Chat) -> Void) async {
    guard !busy, !finished, session.selected == key.space, kind == .bot || valid else { return }
    busy = true
    defer { busy = false }
    error = nil
    let revision = session.revision
    let path = kind == .bot ? "bots/create" : kind == .space ? "spaces/create" : "groups/create"
    let fallback =
      kind == .bot
      ? t("Could not create bot")
      : kind == .space ? t("Could not create space") : t("Could not create channel")
    do {
      let engine = try engine(session)
      var result: Created?
      let expected = kind == .bot ? "New Bot" : name.trimmingCharacters(in: .whitespacesAndNewlines)
      let unknown = t("The request timed out. Check the result before trying again.")
      if let pending = attempt, pending.expires <= .now {
        attempt = nil
        checking = false
      }
      func reconcile(_ pending: Attempt) async throws -> Created? {
        let rows = try await candidates(session, path, pending.name)
        guard pending.expires > .now, let ids = pending.ids else {
          attempt = nil
          throw Failure.rejected(unknown)
        }
        let matches = rows.filter { !ids.contains($0.id) }.compactMap(\.raw)
        guard !matches.isEmpty else { return nil }
        guard matches.count == 1 else {
          attempt = nil
          throw Failure.rejected(unknown)
        }
        guard expected == pending.name, description == pending.description,
          bots == pending.bots, people == pending.people
        else {
          attempt = nil
          Task { await session.refresh(again: true) }
          throw Failure.rejected(
            t(
              "A matching item appeared. Your edits are still here. Check Home before creating another."
            ))
        }
        return try await engine.created(path, matches[0], key.space)
      }
      if let pending = attempt {
        let onlyCheck = checking
        checking = true
        result = try await reconcile(pending)
        checking = false
        if result == nil && onlyCheck { throw Failure.rejected(unknown) }
      }
      if result == nil {
        let recent = session.rosterDate.map { $0.duration(to: .now) < .seconds(60) } ?? false
        let ids = kind == .space ? Set(session.pages.map(\.id)) : Set(session.roster.keys)
        let pending = Attempt(
          name: expected, description: description, bots: bots, people: people,
          ids: recent ? ids : nil)
        attempt = nil
        do {
          let reply = try await raw(session, path)
          result = try await engine.created(path, reply, key.space)
        } catch Failure.rejected(let reason) {
          throw Failure.rejected(reason)
        } catch is CancellationError { return } catch {
          attempt = pending
          checking = true
          result = try await reconcile(pending)
          checking = false
          guard result != nil else { throw Failure.rejected(unknown) }
        }
      }
      guard let result, session.engine === engine else { return }
      attempt = nil
      finished = true
      session.forms[key] = nil
      if let chat = result.chat {
        if session.revision == revision { open(chat) }
        Task { await session.refresh(again: true) }
        if kind == .bot {
          for step in ["onboarding/start", "onboarding/promptFocus"] {
            guard session.engine === engine else { break }
            do {
              _ = try await session.ask(
                for: chat,
                { api in
                  guard let request = try await api.creationRequest(step, ["id": chat.id], [], [])
                  else { throw Failure.invalid }
                  return request
                }
              ) { _, _ in () }
            } catch { break }
          }
        }
      } else {
        await session.refresh(again: true)
        if session.engine === engine, session.revision == revision {
          session.select(result.id)
          if session.selected != result.id {
            session.updateError =
              t("Space created") + "\n" + t("It could not be opened. Try again from the sidebar.")
          }
        }
      }
    } catch is CancellationError {} catch {
      checking = checking && attempt != nil
      self.error =
        checking
        ? t("The request timed out. Check the result before trying again.")
        : settingsFailure(error, fallback)
    }
  }

  func checkMissing(_ session: Session) async {
    guard !busy, !finished, original != nil else { return }
    let ticket = generation
    do {
      let group: GroupDetails? = try await read(session, "groups/list", id: kind.id)
      if group == nil, !busy, ticket == generation { close(session) }
    } catch {}
  }

  private func close(_ session: Session) {
    finished = true
    if session.forms[key] === self {
      session.forms[key] = nil
      session.closeGroup(kind.id)
      Task { await session.refresh(again: true) }
    }
  }

  private var unchanged: Bool {
    guard let original else { return true }
    return name == original.name && description == original.description
      && bots == original.bots.map(\.id) && people == original.people.map(\.id)
      && lead == (original.lead ?? "")
  }

  func load(_ session: Session) async {
    guard !busy, !finished, kind != .space else { return }
    generation += 1
    let ticket = generation
    loadError = nil
    do {
      limits = try await engine(session).limits()
      if !kind.id.isEmpty {
        let group: GroupDetails? = try await read(session, "groups/list", id: kind.id)
        guard generation == ticket, !Task.isCancelled, !busy else { return }
        guard let group else {
          close(session)
          return
        }
        if original == nil || !group.manage || original?.manage != group.manage || unchanged {
          original = group
          name = group.name
          description = group.description
          bots = group.bots.map(\.id)
          people = group.people.map(\.id)
          lead = group.lead ?? ""
        }
        if !group.manage { return }
      }
      async let choices: Void = loadBots(session, ticket)
      await loadPeople(session, ticket)
      await choices
    } catch is CancellationError {} catch {
      if generation == ticket { loadError = settingsFailure(error, t("Could not load channel")) }
    }
  }

  private func loadBots(_ session: Session, _ ticket: Int) async {
    do {
      let rows: [MemberOption] = try await read(session, "bots/list")
      guard generation == ticket else { return }
      availableBots = rows
      botError = nil
    } catch is CancellationError {} catch {
      if generation == ticket { botError = settingsFailure(error, t("Try again.")) }
    }
  }

  private func loadPeople(_ session: Session, _ ticket: Int) async {
    do {
      let viewer: BotShare.Viewer = try await read(session, "me")
      let reply = try await raw(session, "spaces/members")
      let rows = try await Task.detached {
        try BotShare.members(reply, excluding: viewer.userId).map(MemberOption.init)
      }.value
      guard generation == ticket, session.forms[key] === self else { return }
      availablePeople = rows
      peopleError = nil
    } catch is CancellationError {} catch {
      if generation == ticket { peopleError = settingsFailure(error, t("Try again.")) }
    }
  }

  func save(_ session: Session) async {
    guard !busy, !finished, valid, original?.manage == true else { return }
    busy = true
    defer { busy = false }
    error = nil
    failedAction = "save"
    do {
      guard let latest: GroupDetails = try await read(session, "groups/list", id: kind.id) else {
        close(session)
        return
      }
      do {
        _ = try await raw(session, "groups/update", id: kind.id, latest: latest.snapshot)
      } catch Failure.rejected(let reason) { throw Failure.rejected(reason) } catch {
        let checked: GroupDetails?
        do { checked = try await read(session, "groups/list", id: kind.id) } catch {
          throw Failure.rejected(t("The request timed out. Check the result before trying again."))
        }
        guard let now = checked else {
          close(session)
          return
        }
        if try await engine(session).creationRequest(
          "groups/update", fields(kind.id, now.snapshot), bots, people) != nil
        {
          throw Failure.rejected(t("The request timed out. Check the result before trying again."))
        }
      }
      guard session.forms[key] === self else { return }
      finished = true
      session.forms[key] = nil
      Task { await session.refresh(again: true) }
    } catch is CancellationError {} catch {
      self.error = settingsFailure(error, t("Could not save channel"))
    }
  }

  func remove(_ session: Session, path: String) async {
    guard !busy, !finished, let original, original.manage == (path != "groups/leave") else {
      return
    }
    busy = true
    defer { busy = false }
    error = nil
    failedAction = path
    do {
      let _: Bool = try await read(session, path, id: kind.id)
      close(session)
    } catch is CancellationError {} catch {
      if case Failure.rejected = error {
        self.error = settingsFailure(error, t("Try again."))
      } else {
        do {
          let current: GroupDetails? = try await read(session, "groups/list", id: kind.id)
          if current == nil {
            close(session)
            return
          }
        } catch {}
        self.error = t("The request timed out. Check the result before trying again.")
      }
    }
  }
}
