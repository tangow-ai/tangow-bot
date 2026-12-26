import SwiftUI

struct RoutineRow: Decodable, Identifiable {
  let id, name, cadence, source: String
  let active, failed: Bool
}

struct RoutineList: Decodable {
  let rows: [RoutineRow]
  let summary: String
}

struct RoutineForm: Decodable {
  struct Option: Decodable, Identifiable { let id, label: String }
  struct Trigger: Decodable, Identifiable {
    let id, title, edit: String
    let detail: String?
  }
  let draft, triggerVersion: String
  let fields: [String: String]
  let zone, message: String?
  let webhook, github: Bool
  let triggers: [Trigger]
  let frequencies: [Option]
  var inbound: Bool { webhook || github || message != nil }
}

struct RoutineChange: Decodable {
  let error, patch: String?
  let needsKey: Bool?
  let form: RoutineForm?
}

@MainActor @Observable final class RoutineStore {
  var list: RoutineList?
  var failed = false
  private var latest: Task<Bool, Never>?
  private var version = 0
  var running = Set<String>()
  var deleting = Set<String>()
  var attempts = [String: String]()
  var issues = [String: String]()
  var originals = [String: String]()
  var conflicts = Set<String>()
  var saving = Set<String>()
  var creating = false

  func row(_ id: String) -> RoutineRow? { list?.rows.first { $0.id == id } }

  @discardableResult func read(_ page: BotModel) async -> Bool {
    version += 1
    let ticket = version
    let request = Task<Bool, Never> { [self] in
      do {
        let next: RoutineList = try await page.rpc("routines/list")
        guard ticket == version else { return await latest?.value ?? !failed }
        list = next
        failed = false
        return true
      } catch {
        guard ticket == version else { return await latest?.value ?? !failed }
        if page.current { failed = true }
        return false
      }
    }
    latest = request
    return await request.value
  }

  func save(_ page: BotModel, id: String, field: String, value: String) async {
    let key = id + ":" + field
    guard !page.locked, !deleting.contains(id), saving.insert(key).inserted else { return }
    defer { saving.remove(key) }
    attempts[key] = value
    issues[key] = nil
    do {
      let text = field == "name" || field == "prompt"
      let patch = try JSONSerialization.data(
        withJSONObject: text ? [field: value] as Any : [field: value == "true"])
      let _: RoutineRow = try await page.rpc(
        "routines/update", ["routineId": id, "patch": String(decoding: patch, as: UTF8.self)])
      guard page.current else { return }
      originals[key] = nil
    } catch {
      guard page.current else { return }
      issues[key] = settingsFailure(error, t("Could not save"))
    }
    await read(page)
    if issues[key] == nil { attempts[key] = nil }
  }
}

extension BotModel {
  var routines: RoutineStore { drafts.routines }

  func routineValue<T: Decodable & Sendable>(
    _ path: String, _ source: String, _ args: [String: String] = [:]
  ) async throws -> T {
    guard current, let engine = session.engine else { throw CancellationError() }
    let value: T = try await engine.botReply("routines/" + path, source, args)
    guard current else { throw CancellationError() }
    return value
  }

  func webhook(rotate: Bool = false) async throws -> String {
    struct Response: Decodable {
      struct Value: Decodable { let secret: String }
      let json: Value
    }
    guard !locked, viewerLoaded, viewerPrimary != id, session.primary?.id != id else {
      throw CancellationError()
    }
    let body = try JSONEncoder().encode(["json": ["botId": id]])
    let path = rotate ? "rpc/bots/rotateWebhookSecret" : "rpc/bots/webhookSecret"
    do {
      let result = try await session.ask(
        for: chat, { _ in Read(path: path, body: String(decoding: body, as: UTF8.self)) }
      ) { _, raw in
        try JSONDecoder().decode(Response.self, from: Data(raw.utf8)).json.secret
      }
      guard !locked, !result.isEmpty else { throw Failure.server }
      return result
    } catch { throw Failure.server }
  }
}

@MainActor @Observable final class RoutineModel {
  let page: BotModel
  var id: String
  var form: RoutineForm?
  var source = ""
  var fields = [String: String]()
  var providers = [String]()
  var retryChoices = false
  var error: String?
  var runError: String?
  var missing = false
  var uncertain = false
  var removed = false
  var store: RoutineStore { page.routines }
  var locked: Bool {
    page.locked || store.deleting.contains(id) || (id.isEmpty && (store.creating || uncertain))
  }
  var inbound: Bool {
    page.viewerLoaded && page.viewerPrimary != page.id && page.session.primary?.id != page.id
      && !locked
  }
  init(_ page: BotModel, id: String) {
    self.page = BotModel(page.session, id: page.id, chat: page.chat)
    self.id = id
    self.page.routineFilter = id
  }

  func load() async {
    if page.profile == nil { await page.read() }
    guard page.current, page.profile != nil else {
      error = t("Try again.")
      return
    }
    if id.isEmpty && form != nil { return }
    if !id.isEmpty {
      guard await store.read(page) else {
        if !Task.isCancelled { error = t("Try again.") }
        return
      }
      guard let row = store.row(id) else {
        missing = true
        return
      }
      source = row.source
    }
    do {
      let fresh: RoutineForm = try await page.routineValue("form", source)
      fields = fresh.fields
      form = fresh
      missing = false
      error = nil
    } catch { self.error = t("Try again.") }
  }

  func choices() async {
    struct Status: Decodable { let providers: [String] }
    await page.readViewer()
    let status: Status? = try? await page.rpc("messaging/status")
    retryChoices = !page.viewerLoaded || status == nil
    if let status { providers = status.providers }
  }

  func value(_ field: String) -> String {
    let key = id + ":" + field
    if store.issues[key] != nil && field != "name" && field != "prompt" {
      return fields[field] ?? ""
    }
    if store.conflicts.contains(key) { return fields[field] ?? "" }
    return store.attempts[key] ?? fields[field] ?? ""
  }

  func change(_ field: String, _ value: String) {
    if id.isEmpty {
      fields[field] = value
      return
    }
    let key = id + ":" + field
    if store.conflicts.remove(key) != nil { store.originals[key] = fields[field] }
    if store.originals[key] == nil { store.originals[key] = fields[field] }
    store.attempts[key] = value
    store.issues[key] = nil
  }

  func commit(_ field: String, restore: Bool = false) async {
    let key = id + ":" + field
    guard !id.isEmpty, !locked, let raw = store.attempts[key], !store.saving.contains(key) else {
      return
    }
    let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if value.isEmpty || value == fields[field] {
      store.attempts[key] = nil
      store.originals[key] = nil
      store.issues[key] = nil
      return
    }
    if field == "prompt" || field == "name" {
      guard let list: RoutineList = try? await page.rpc("routines/list"),
        let row = list.rows.first(where: { $0.id == id }),
        let fresh: RoutineForm = try? await page.routineValue("form", row.source)
      else {
        store.issues[key] = t("Could not save")
        return
      }
      guard store.attempts[key] == raw else { return }
      if restore {
        store.conflicts.remove(key)
        store.originals[key] = fresh.fields[field]
        store.issues[key] = nil
        return
      }
      if fresh.fields[field] != store.originals[key] {
        store.conflicts.insert(key)
        fields[field] = fresh.fields[field]
        store.issues[key] = t("Restore unsaved text")
        return
      }
    }
    guard store.attempts[key] == raw else { return }
    await store.save(page, id: id, field: field, value: value)
    if store.issues[key] == nil { fields[field] = value }
  }

  func create() async {
    guard !locked, id.isEmpty, let form else { return }
    store.creating = true
    defer { store.creating = false }
    var sent = false
    do {
      var args = fields
      args["draft"] = form.draft
      let result: RoutineChange = try await page.routineValue("validate", "", args)
      guard let patch = result.patch else {
        error = result.error
        return
      }
      if (form.webhook || form.github) && page.profile?.configured == false {
        _ = try await page.webhook()
      }
      sent = true
      let row: RoutineRow = try await page.rpc(
        "routines/create", ["patch": patch, "zone": TimeZone.current.identifier])
      id = row.id
      page.routineFilter = id
      self.form = nil
      await load()
      await page.loadActivity()
    } catch {
      if case Failure.rejected = error { sent = false }
      uncertain = sent
      self.error =
        sent
        ? t("Check the routines list before creating another routine.")
        : settingsFailure(error, t("Could not save routine"))
      if sent { await store.read(page) }
    }
  }

  /// A false result means the editor's indices no longer belong to this version.
  func saveTriggers(_ frozen: RoutineForm, _ patch: String, _ needsKey: Bool) async throws -> Bool {
    guard !locked, await store.read(page), let row = store.row(id) else { throw Failure.server }
    let current: RoutineForm = try await page.routineValue("form", row.source)
    guard current.triggerVersion == frozen.triggerVersion else { return false }
    if needsKey && page.profile?.configured == false { _ = try await page.webhook() }
    do {
      let _: RoutineRow = try await page.rpc("routines/update", ["routineId": id, "patch": patch])
    } catch Failure.rejected(let reason) { throw Failure.rejected(reason) } catch {
      guard await store.read(page), let refreshed = store.row(id) else { throw error }
      let applied: Bool = try await page.routineValue("applied", refreshed.source, ["patch": patch])
      if !applied {
        let next: RoutineForm = try await page.routineValue("form", refreshed.source)
        if next.triggerVersion != frozen.triggerVersion { return false }
        throw error
      }
    }
    await load()
    return true
  }

  func test() async {
    struct Started: Decodable { let runId: String }
    guard !locked, store.running.insert(id).inserted else { return }
    runError = nil
    defer { store.running.remove(id) }
    do {
      let _: Started = try await page.rpc(
        "routines/testRun", ["routineId": id, "clientNonce": UUID().uuidString])
      await page.loadActivity()
    } catch { runError = settingsFailure(error, t("Could not run routine")) }
  }

  func delete() async {
    guard !locked, !store.running.contains(id), store.deleting.insert(id).inserted else { return }
    defer { store.deleting.remove(id) }
    do {
      let _: [String: Bool] = try await page.rpc("routines/remove", ["routineId": id])
      removed = true
    } catch { self.error = settingsFailure(error, t("Could not delete routine")) }
    if await store.read(page), store.row(id) == nil { removed = true }
  }
}
