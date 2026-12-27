import SwiftUI

struct Prompt: Decodable, Hashable {
  struct Option: Decodable, Hashable, Identifiable {
    let id, label: String
    let detail: String?
  }
  struct Field: Decodable, Hashable, Identifiable {
    let id, label, value: String
    let editable: Bool
  }
  struct Channel: Decodable, Hashable {
    let name, bots, brief: String
    let section, space: String?
  }
  struct Destination: Decodable, Hashable {
    let id, label: String
    let spaceId: String?
  }
  var channel: Channel?
  var destination: Destination?
  var reconnect: Bool?
  struct Routine: Decodable, Hashable {
    let name, schedule, prompt: String
    let notify: Bool
  }
  let kind, key, title, detail, status: String
  var connector: Connector? = nil
  let line, bubble, reference: String?
  var requestID: String { reference ?? key }
  func receiptBody(_ request: Read) -> String {
    secret == nil ? request.body : #"{"json":{}}"#
  }
  let secret, sentTo, sentAt, account, app, sentLine, readonly: String?
  let owner, created, routineId, routineBot: String?
  let chat, checked, settled: Bool?
  let undo: Int?
  let routine: Routine?
  let actions: [Option]
  let fields: [Field]
}

struct QuestionView: Decodable {
  struct Line: Decodable, Identifiable { let id, label, value: String }
  struct Field: Decodable {
    let text: String
    let canSend: Bool
  }
  struct Timer: Decodable { let id, delay: Int }
  let lines: [Line]
  let heading, progress: String?
  enum FieldAction: String, Decodable { case send, next }
  let header: String
  let fieldAction: FieldAction
  let id, text, primary, error: String?
  let options: [Prompt.Option]
  let selected: [String]
  let skip, busy, submit: Bool
  let field: Field?
  let timer: Timer?
  var markdown: [Block] = []
  enum CodingKeys: String, CodingKey {
    case lines, heading, progress, header, fieldAction, id, text, primary, error, options, selected,
      skip, busy,
      submit, field, timer
  }
}

/// A row can leave the collection while the answer remains in progress. Never keep
/// a credential here. Only the protected field owns it.
@MainActor @Observable final class Decision {
  @ObservationIgnored lazy var authorization = Authorization()
  let prompt: Prompt
  let row: String
  let space: String?
  var edited: Bool { prompt.fields.contains { fields[$0.id] != $0.value } }
  @Observable final class Edits {
    var values: [String: String] = [:]
  }
  private let edits: Edits
  var fields: [String: String] {
    get {
      Dictionary(
        uniqueKeysWithValues: prompt.fields.map { ($0.id, edits.values[$0.id] ?? $0.value) })
    }
    set {
      for field in prompt.fields {
        let value = newValue[field.id]
        edits.values[field.id] = value == field.value ? nil : value
      }
    }
  }
  var question: QuestionView?
  var error: String?
  var pending: String?
  var busy = false
  var invalid: String?
  func validate() async -> Bool {
    guard !prompt.fields.isEmpty else { return true }
    let snapshot = fields
    guard
      let reason = try? await conversation?.session?.engine?.editError(
        prompt.key, fields: snapshot), snapshot == fields
    else { return false }
    invalid = reason.isEmpty ? nil : reason
    return invalid == nil
  }
  func inherit(_ prior: Decision) {
    guard prompt.kind == "draft", prior.prompt.kind == "draft", !prompt.key.isEmpty,
      !prior.prompt.key.isEmpty, space == prior.space
    else { return }
    error = prior.error
    for field in prompt.fields where field.editable {
      if let old = prior.prompt.fields.first(where: { $0.id == field.id && $0.editable }),
        let value = prior.fields[field.id], value != old.value
      {
        fields[field.id] = value
      }
    }
  }
  func selectSpace(_ id: String?) -> Session? {
    guard let session = conversation?.session, let id, session.pages.contains(where: { $0.id == id })
    else { error = t("Could not load this chat"); return nil }
    error = nil
    session.select(id)
    return session
  }

  func open(_ destination: Prompt.Destination) -> Chat? {
    guard let space = destination.spaceId ?? space, let session = selectSpace(space) else { return nil }
    if let known = session.roster[destination.id], known.isGroup, known.spaceId == space { return known }
    return Chat(
      id: destination.id, name: destination.label, preview: "", unread: false, muted: false,
      avatar: "", updatedAt: nil, status: "", working: false, spaceId: space, members: [])
  }

  var reconnectOpened = false
  var discarding = false
  var taps = 0
  var commits = 0
  @ObservationIgnored private var discardTask: Task<Void, Never>?
  @ObservationIgnored private(set) weak var conversation: Conversation?
  init(_ prompt: Prompt, row: String, in conversation: Conversation) {
    self.prompt = prompt
    self.row = row
    self.conversation = conversation
    space = conversation.chat.spaceId
    edits = conversation.edits(for: prompt)
  }

  func intent(_ name: String, _ value: String = "") async {
    guard !busy, let conversation, let engine = conversation.session?.engine,
      space == conversation.chat.spaceId
    else { return }
    let chat = conversation.chat
    do {
      let next = try await engine.question(
        chat, row: row, key: prompt.key, intent: name, value: value)
      if name == "typeOther" || name == "tap" { error = nil }
      question = next
      guard next.submit, !busy else { return }
      busy = true
      commits += 1
      error = nil
      let ok = await conversation.answer(row: row, key: prompt.key, input: "{}", secret: "")
      try await engine.finishQuestion(
        chat, row: row, key: prompt.key, error: ok ? "" : error ?? t("Could not send answer"))
      if !ok {
        question = try await engine.question(
          chat, row: row, key: prompt.key, intent: "view", value: "")
        busy = false
      }
    } catch {
      busy = false
      self.error = t("Could not send answer")
    }
  }

  @discardableResult func send(_ action: String, secret: String = "") async -> Bool {
    guard !busy, !discarding else { return false }
    if action == "allow", !(await validate()) {
      error = invalid
      return false
    }
    guard !busy, !discarding, let conversation, space == conversation.chat.spaceId,
      let data = try? JSONSerialization.data(withJSONObject: ["action": action, "fields": fields])
    else { return false }
    if action == "allow" { reconnectOpened = false }
    pending = action
    busy = true
    error = nil
    let ok = await conversation.answer(
      row: row, key: prompt.key, input: String(decoding: data, as: UTF8.self), secret: secret)
    if !ok {
      pending = nil
      busy = false
      error = error ?? t("Could not send answer")
    }
    return ok
  }
  func discard() {
    guard let delay = prompt.undo, !discarding, !busy else { return }
    discarding = true
    discardTask = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(delay)) } catch { return }
      await self?.commitDiscard()
    }
  }
  func undo() {
    discardTask?.cancel()
    discardTask = nil
    discarding = false
  }
  private func commitDiscard() async {
    guard discarding else { return }
    discarding = false
    discardTask = nil
    await send("deny")
  }
  func close() async {
    discardTask?.cancel()
    await commitDiscard()
    await disappear()
  }
  func disappear() async {
    if question?.timer != nil { await intent("interrupt") }
  }
}
