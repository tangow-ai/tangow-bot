import SwiftUI

struct NamedSection: Decodable, Equatable, Identifiable {
  let id, name: String
  let icon: String?
}

struct FilingRow: Decodable, Equatable, Identifiable {
  let id, name, key: String
  let zone, sectionId, icon: String?
  let chat: Chat?
}

struct FilingError {
  let retryable: Bool
  let uncertain: Bool
  let message: String
  let fields: [String: String]
}

@MainActor @Observable final class Filing {
  var errors = [String: [String: FilingError]]()
  var drafts = [[String]: SectionDraft]()
  private var tails = [String: Task<Bool, Never>]()
  private var latest = [String: [String: String]]()
  private(set) var version = 0

  func editor(_ space: String, section: String? = nil, chat: Chat? = nil) -> SectionDraft {
    let key = [space, section ?? "", chat?.id ?? ""]
    if let draft = drafts[key] { return draft }
    let draft = SectionDraft(space, section: section, chat: chat)
    drafts[key] = draft
    return draft
  }

  // Register each preview immediately. Only the server writes queue behind one another.
  @discardableResult
  func submit(
    _ fields: [String: String], space: String, session: Session, shown: @escaping () -> Void = {}
  ) async -> Bool {
    guard session.filing === self, let engine = session.engine else { return false }
    let row = fields["row"] ?? fields["botId"] ?? fields["groupId"] ?? "direct"
    let key = UUID().uuidString
    latest[space, default: [:]][row] = key
    errors[space]?[row] = nil
    let previous = tails[space]
    let task = Task {
      var uncertain = false
      var retryable = true
      do {
        let request = try await engine.filingRequest(space, key, fields)
        await session.arrange()
        shown()
        _ = await previous?.value
        guard session.engine === engine else { return false }
        func snapshot() async throws -> String {
          try await session.ask(in: space, { try await $0.request("spaces/list") }) { _, raw in raw
          }
        }
        var done = false
        if fields["order"] != nil {
          let raw = try await snapshot()
          done = try await engine.filingCheck(raw, space, fields, before: false)
          if !done, try await !engine.filingCheck(raw, space, fields, before: true) {
            retryable = false
            throw Failure.rejected(t("Sections changed. Move the section again."))
          }
        }
        if !done {
          do {
            try await session.ask(in: space, { _ in request }) { _, _ in () }
          } catch let error as URLError where error.code == .timedOut {
            guard (try? await engine.filingCheck(snapshot(), space, fields, before: false)) == true
            else {
              uncertain = true
              throw Failure.rejected(
                t("The request timed out. Check the result before trying again."))
            }
          }
          guard session.engine === engine else { return false }
        }
        if let chat = fields["botId"] ?? fields["groupId"], fields["name"] != nil {
          errors[space]?[chat] = nil
        }
        version += 1
        try await engine.settle(key, version: version)
        Task { await session.refresh(again: true) }
        return true
      } catch {
        try? await engine.settle(key, version: 0)
        guard session.engine === engine else { return false }
        await session.arrange()
        shown()
        if latest[space]?[row] == key, !(error is CancellationError) {
          errors[space, default: [:]][row] = FilingError(
            retryable: retryable, uncertain: uncertain,
            message: settingsFailure(error, t("Could not update sections")),
            fields: fields)
        }
        Task { await session.refresh(again: true) }
        return false
      }
    }
    tails[space] = task
    let result = await task.value
    if tails[space] == task { tails[space] = nil }
    return result
  }
}

@MainActor @Observable final class SectionDraft: Identifiable {
  let space: String
  let section: String?
  let chat: Chat?
  var original: NamedSection?
  var name = ""
  var icon: String?
  var icons = [String]()
  var busy = false
  var error: String?
  var loaded = false
  var failedDelete = false
  var uncertain: [String: String]?
  var key: [String] { [space, section ?? "", chat?.id ?? ""] }
  var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  var valid: Bool {
    loaded && !busy && !trimmed.isEmpty && (trimmed != original?.name || icon != original?.icon)
  }

  init(_ space: String, section: String?, chat: Chat?) {
    self.space = space
    self.section = section
    self.chat = chat
  }

  func load(_ session: Session) async {
    guard !loaded, !busy, let engine = session.engine else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      icons = try await engine.icons()
      if let section {
        let list = try await session.ask(
          in: space, { try await $0.filingRequest(self.space, "", [:]) }
        ) {
          try await $0.named($1)
        }
        guard let item = list.first(where: { $0.id == section }) else {
          await session.refresh(again: true)
          throw Failure.server
        }
        original = item
        name = item.name
        icon = item.icon
      }
      loaded = true
    } catch is CancellationError {} catch {
      self.error = settingsFailure(error, t("Could not load sections"))
    }
  }

  func save(_ session: Session, remove: Bool = false) async -> Bool {
    guard !busy, remove || valid else { return false }
    busy = true
    defer { busy = false }
    var fields = ["row": id.uuidString]
    if remove {
      fields["remove"] = section
    } else {
      fields["sectionId"] = section
      if trimmed != original?.name { fields["name"] = trimmed }
      if icon != original?.icon { fields["icon"] = icon }
      if let chat { fields[chat.isGroup ? "groupId" : "botId"] = chat.id }
    }
    let filing = session.filing
    failedDelete = remove
    if uncertain == fields {
      do {
        let done = try await session.ask(in: space, { try await $0.request("spaces/list") }) {
          try await $0.filingCheck($1, self.space, fields, before: false)
        }
        if done {
          filing.drafts[key] = nil
          Task { await session.refresh(again: true) }
          return true
        }
      } catch {
        self.error = settingsFailure(
          error, t("The request timed out. Check the result before trying again."))
        return false
      }
    }
    let saved = await filing.submit(fields, space: space, session: session)
    let failure = filing.errors[space]?.removeValue(forKey: id.uuidString)
    error = failure?.message
    uncertain = failure?.uncertain == true ? fields : nil
    if saved { filing.drafts[key] = nil }
    return saved
  }
  let id = UUID()
}

@MainActor @Observable final class FilingRoute {
  var draft: SectionDraft?
  var organizing: String?
}

struct FilingFailure: View {
  let session: Session
  let space, row: String
  var body: some View {
    if let failure = session.filing.errors[space]?[row] {
      HStack {
        Text(failure.message).foregroundStyle(Tokens.destructive)
        if failure.retryable {
          Button(t("Retry")) {
            Task { await session.filing.submit(failure.fields, space: space, session: session) }
          }.buttonStyle(.borderless).tint(Tokens.primary)
        }
      }.font(.callout).padding(.horizontal).padding(.vertical, 8)
    }
  }
}

struct FilingMenu: View {
  let session: Session
  let page: SpacePage
  let chat: Chat
  let route: FilingRoute

  private func move(_ section: String) {
    let fields = [chat.isGroup ? "groupId" : "botId": chat.id, "sectionId": section]
    Task { await session.filing.submit(fields, space: page.id, session: session) }
  }

  var body: some View {
    Menu(t("Move to"), systemImage: "folder") {
      ForEach(page.named) { item in
        Button {
          move(item.id)
        } label: {
          Label {
            Text(item.name + (item.id == chat.sectionId ? " ✓" : ""))
          } icon: {
            if let icon = item.icon, let image = UIImage(named: icon + ".webp") {
              Image(uiImage: image.preparingThumbnail(of: CGSize(width: 28, height: 28)) ?? image)
                .renderingMode(.original)
            }
          }
        }.disabled(item.id == chat.sectionId)
      }
      Button {
        move("")
      } label: {
        let title = chat.isGroup ? t("Other") : t("Direct messages")
        if chat.sectionId == nil { Label(title, systemImage: "checkmark") } else { Text(title) }
      }.disabled(chat.sectionId == nil)
      Button(t("New section"), systemImage: "plus") {
        route.draft = session.filing.editor(page.id, chat: chat)
      }
    }
    if let id = chat.sectionId, page.named.contains(where: { $0.id == id }) {
      Button(t("Rename section"), systemImage: "pencil") {
        route.draft = session.filing.editor(page.id, section: id)
      }
    }
  }
}
