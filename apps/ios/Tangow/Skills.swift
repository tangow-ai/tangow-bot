import SwiftUI
import UniformTypeIdentifiers

struct SkillFile: Decodable {
  let name, description, source, content: String
  let readOnly: Bool
}

struct SkillList: Decodable {
  struct Entry: Decodable, Identifiable {
    let name, description, source, id, availability: String
    let visibleBotIds: [String]
    let readOnly: Bool
  }
  struct Bot: Decodable, Identifiable { let id, name: String }
  let count: Int
  let rows: [Entry]
}

@MainActor @Observable final class SkillDraft {
  var text = "" { didSet { saved = false } }
  var title = ""
  var original: String?
  var error: String?
  var busy = false
  var saved = false

  func save(_ api: Services, id: String, remove: Bool) async {
    guard !busy, remove || !saved, (try? api.check()) != nil else { return }
    let key = [api.session.selected ?? "", id]
    api.session.skillDrafts[key] = remove ? nil : self
    saved = false
    busy = true
    defer { busy = false }
    do {
      let action = remove ? "remove" : id.isEmpty ? "create" : "update"
      _ = try await api.raw("agentSkills/" + action, ["id": id, "content": remove ? "" : text])
      error = nil
      api.session.skillDrafts[key] = nil
      saved = true
    } catch {
      self.error = settingsFailure(
        error, remove ? t("Could not delete skill") : t("Could not save skill"))
    }
  }
}

struct SkillRow: View {
  let entry: SkillList.Entry
  var body: some View {
    VStack(alignment: .leading) {
      Text(entry.name).font(.headline).foregroundStyle(.primary)
      Text(entry.description).foregroundStyle(.secondary).lineLimit(2)
      if entry.readOnly { Text(t("read-only")).font(.caption).foregroundStyle(.secondary) }
    }
  }
}

struct Skills: View {
  let api: Services
  @State private var raw = ""
  @State private var list: SkillList?
  @State private var bots = [SkillList.Bot]()
  @State private var query = ""
  @State private var filter = "all"
  @State private var busy = false
  @State private var error: String?
  @State private var importing = false
  @State private var revision = 0

  var body: some View {
    List {
      ForEach(
        api.session.skillDrafts.keys.filter { $0.first == api.session.selected }.sorted(by: {
          $0.lexicographicallyPrecedes($1)
        }), id: \.self
      ) { key in
        if let draft = api.session.skillDrafts[key], let message = draft.error, !draft.busy {
          Section(draft.title.isEmpty ? t("New skill") : draft.title) {
            Text(message).foregroundStyle(Tokens.destructive)
            NavigationLink(t("Try again.")) { SkillReader(api: api, id: key.last ?? "") }
            Button(t("Discard"), role: .destructive) { api.session.skillDrafts[key] = nil }
          }
        }
      }
      if let message = error {
        Text(message).foregroundStyle(Tokens.destructive)
        Button(t("Try again.")) { Task { await load() } }
      }
      Section {
        NavigationLink(t("New skill")) { SkillReader(api: api, id: "") }
        Button(t("Import")) { importing = true }
        Picker(t("Skills"), selection: $filter) {
          Text(t("All")).tag("all")
          Text(t("Active")).tag("active")
          Text(t("Disabled")).tag("disabled")
          ForEach(bots) { Text($0.name).tag("bot:" + $0.id) }
        }
      }
      if let list {
        if list.count > 50 { Text(t("Only the first 50 skills are shown to the agent.")) }
        if list.rows.isEmpty { Text(list.count == 0 ? t("No skills yet") : t("No skills match")) }
        ForEach(list.rows) { entry in
          Section {
            NavigationLink {
              SkillReader(api: api, id: entry.id)
            } label: {
              SkillRow(entry: entry)
            }
            if entry.source == "user" {
              Picker(
                t("Bots"),
                selection: Binding(
                  get: { entry.availability },
                  set: { value in
                    guard value != entry.availability else { return }
                    access(entry, ["availability": value])
                  })
              ) {
                Text(t("Disabled")).tag("disabled")
                Text(t("Global")).tag("all")
                Text(t("Specific agents")).tag("selected")
              }
              if entry.availability == "selected" {
                ForEach(bots) { bot in
                  Toggle(
                    bot.name,
                    isOn: Binding(
                      get: { entry.visibleBotIds.contains(bot.id) },
                      set: {
                        access(entry, ["botId": bot.id, "enabled": String($0)])
                      }))
                }
              }
            }
          }
        }
      } else if error == nil {
        ProgressView(t("Loading…"))
      }
    }
    .tint(Tokens.primary).navigationTitle(t("Skills"))
    .searchable(
      text: $query, placement: .navigationBarDrawer(displayMode: .always),
      prompt: t("Search skills")
    )
    .disabled(busy)
    .task { await load() }
    .task {
      do {
        let data = try await api.raw("bots/list")
        bots = try await api.session.engine?.skillBots(data) ?? []
      } catch {}
    }
    .task(id: [query, filter, String(revision)]) {
      guard !raw.isEmpty else { return }
      do {
        let value = try await api.session.engine?.skills(raw, query, filter)
        try api.check()
        list = value
      } catch is CancellationError {} catch { self.error = t("Could not load skills") }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
      guard case .success(let url) = result else { return }
      change(t("Could not import skill")) {
        let file = try await Selection.read(url)
        guard file.bytes.count <= 10 * 1024 * 1024 else { throw Failure.invalid }
        try api.check()
        _ = try await api.session.ask(
          bytes: file.bytes,
          {
            try await $0.connectorRequest("agentSkills/import", [:], [], "")
          }, then: { _, _ in () })
      }
    }
  }
  private func load() async {
    do {
      raw = try await api.raw("agentSkills/list")
      revision += 1
      error = nil
    } catch is CancellationError {} catch {
      self.error = settingsFailure(error, t("Could not load skills"))
    }
  }
  private func access(_ entry: SkillList.Entry, _ patch: [String: String]) {
    change(t("Could not update agent access")) {
      _ = try await api.raw(
        "agentSkills/setAccess", patch.merging(["id": entry.id]) { _, new in new },
        ids: entry.visibleBotIds)
    }
  }
  private func change(_ fallback: String, action: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await action()
        await load()
      } catch let failure as URLError where failure.code == .timedOut {
        await load()
        error = t("The request timed out. Check the result before trying again.")
      } catch { self.error = settingsFailure(error, fallback) }
    }
  }
}

struct SkillReader: View {
  let api: Services
  let id: String
  @State private var file: SkillFile?
  @State private var draft = SkillDraft()
  @State private var validation: String?
  @State private var valid = false
  @State private var confirm = false
  @Environment(\.dynamicTypeSize) private var size
  @State private var failed = false
  @State private var ready = false
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    VStack(alignment: .leading) {
      if let message = draft.error { Text(message).foregroundStyle(Tokens.destructive) }
      if failed {
        Button(t("Try again.")) { Task { await load() } }
      } else if !ready {
        ProgressView(t("Loading…"))
      } else if let file, file.source == "shared" {
        Text(file.description)
        Text(t("Content lives on the shared volume.")).foregroundStyle(.secondary)
      } else if let file, file.readOnly || file.content.utf16.count > 100_000 {
        FileText(text: file.content)
      } else {
        TextEditor(text: Binding(get: { draft.text }, set: { draft.text = $0 })).font(
          .body.monospaced()
        ).autocorrectionDisabled()
          .textInputAutocapitalization(.never).accessibilityLabel(t("Skill content"))
          .onChange(of: draft.text) { valid = false }
          .task(id: draft.text) {
            do {
              guard draft.text.utf16.count <= 100_000 else {
                valid = false
                validation = t("Use at most {count} characters.", ["count": 100_000])
                return
              }
              let issue = try await api.session.engine?.skillIssue(draft.text)
              try api.check()
              validation = draft.text.isEmpty ? nil : issue
              valid = issue == nil && draft.text != draft.original
            } catch {}
          }
        if let validation { Text(validation).foregroundStyle(Tokens.destructive) }
        let layout =
          size.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout())
        layout {
          if draft.error != nil {
            Button(t("Discard")) {
              api.session.skillDrafts[[api.session.selected ?? "", id]] = nil
              dismiss()
            }
          }
          if !id.isEmpty {
            Button(t("Delete"), role: .destructive) { confirm = true }
              .alert(t("Confirm delete"), isPresented: $confirm) {
                Button(t("Cancel"), role: .cancel) {}
                Button(t("Delete"), role: .destructive) { submit(true) }
              }
          }
          if !size.isAccessibilitySize { Spacer() }
          Button(t("Save")) { submit(false) }.buttonStyle(.borderedProminent).disabled(
            !valid || draft.text.utf16.count > 100_000)
        }
      }
    }.padding().disabled(draft.busy).tint(Tokens.primary)
      .navigationTitle(
        draft.title.isEmpty ? (id.isEmpty ? t("New skill") : t("Skills")) : draft.title
      )
      .navigationBarTitleDisplayMode(.inline)
      .task { await load() }
  }
  private func load() async {
    failed = false
    do {
      try api.check()
      let session = api.session
      let key = [session.selected ?? "", id]
      if let old = session.skillDrafts[key], !old.saved, old.error != nil || old.busy {
        draft = old
        ready = true
        return
      }
      if !id.isEmpty { file = try await api.read("agentSkills/get", ["id": id]) }
      draft.title = file?.name ?? ""
      draft.original = file?.content
      draft.text =
        file?.content ?? """
          ---
          name: my-skill
          description: What this skill does and when the agent should use it.
          ---

          Steps the agent should follow.

          """
      draft.error = nil
      ready = true
    } catch {
      failed = true
      draft.error = settingsFailure(error, t("Could not load skill"))
    }
  }
  private func submit(_ remove: Bool) {
    guard (try? api.check()) != nil else { return }
    Task {
      await draft.save(api, id: id, remove: remove)
      if draft.saved {
        guard (try? api.check()) != nil else { return }
        dismiss()
      }
    }
  }
}
