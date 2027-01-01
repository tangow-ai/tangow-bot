import SwiftUI

struct BotSkills: View {
  struct Skill: Decodable, Identifiable {
    let id, name, description, source: String
    let visibleBotIds: [String]
  }
  let page: BotModel
  var sharing: BotSharing? = nil
  var changed: ((BotSharing) -> Void)? = nil
  @State private var skills: [Skill]?
  @State private var expanded = false
  @State private var error: String?
  @State private var busy = false
  @State private var attempt = 0

  var body: some View {
    Section {
      if let skills {
        if skills.isEmpty && sharing == nil { Text(t("No skills yet")).foregroundStyle(.secondary) }
        ForEach(skills.prefix(expanded || sharing != nil ? skills.count : 5)) { skill in
          HStack {
            if sharing != nil {
              Text(skill.name)
            } else {
              Button {
                page.selectedSkill = skill
              } label: {
                VStack(alignment: .leading) {
                  Text(skill.name)
                  Text(skill.description).font(.footnote).foregroundStyle(.secondary)
                }
              }.buttonStyle(.plain).disabled(page.locked)
            }
            Spacer()
            if skill.source == "user" {
              Toggle(
                skill.name,
                isOn: Binding(
                  get: { skill.visibleBotIds.contains(page.id) }, set: { update(skill, $0) })
              )
              .labelsHidden().disabled(page.locked || busy)
            } else if !page.locked {
              Image(systemName: "chevron.right").foregroundStyle(.tertiary)
            }
          }.frame(minHeight: 44)
        }
        if skills.count > 5 && sharing == nil {
          Button(expanded ? t("Show less") : t("Show more")) { expanded.toggle() }
        }
      } else if error == nil {
        ProgressView()
      }
      if let error {
        SettingsError(message: error)
        Button(t("Retry")) { attempt += 1 }.tint(Tokens.primary)
      }
    } header: {
      if sharing == nil || skills?.isEmpty == false {
        HStack {
          Text(sharing == nil ? t("Skills") : t("Skills this bot can use"))
          if sharing == nil && !page.locked {
            Spacer()
            NavigationLink {
              Skills(api: Services(page.session))
            } label: {
              Text(t("Add")).frame(minHeight: 44).accessibilityLabel(t("Add skill"))
            }.tint(Tokens.primary)
          }
        }
      }
    }.task(id: attempt) {
      error = nil
      do {
        skills = try await page.rpc(
          "agentSkills/list", context: ["botId": page.id, "share": sharing == nil ? "" : "1"])
      } catch { self.error = settingsFailure(error, t("Try again.")) }

    }
  }

  func update(_ skill: Skill, _ enabled: Bool) {
    guard !busy, !page.locked else { return }
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        if let sharing {
          let current: BotSharing = try await page.rpc("bots/sharing")
          guard sharing.snapshot == current.snapshot else {
            changed?(current)
            return
          }
        }
        let next: Skill = try await page.rpc(
          "agentSkills/setAccess", ["skillId": skill.id, "enabled": String(enabled)])
        if let i = skills?.firstIndex(where: { $0.id == next.id }) { skills?[i] = next }
      } catch { self.error = settingsFailure(error, t("Could not save")) }
    }
  }
}

struct BotSkillEditor: View {
  struct Document: Decodable {
    let id, name, content: String
    func save(_ text: String, page: BotModel) async throws -> Document {
      try await page.rpc("agentSkills/update", ["skillId": id, "content": text])
    }
    let readOnly: Bool
  }
  let page: BotModel
  let id: String
  @State private var skill: Document?
  @State private var draft = ""
  @State private var error: String?
  @State private var invalid: String?
  @State private var busy = false
  @State private var deleting = false
  @State private var discard = false
  @State private var attempt = 0
  @Environment(\.dismiss) private var dismiss
  var dirty: Bool { skill != nil && draft != skill?.content }
  var body: some View {
    NavigationStack {
      VStack {
        if let error { SettingsError(message: error) }
        if let skill {
          if let invalid { SettingsError(message: invalid) }
          if skill.readOnly || page.locked {
            FileText(text: skill.content)
          } else {
            TextEditor(text: $draft).disabled(busy)
              .task(id: draft) {
                let text = draft
                let issue = try? await page.session.engine?.skillIssue(text)
                if text == draft { invalid = issue }
              }
          }
        } else if error != nil {
          Button(t("Retry")) { attempt += 1 }.tint(Tokens.primary)
        } else {
          ProgressView()
        }
      }.padding().navigationTitle(skill?.name ?? "").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(dirty ? t("Cancel") : t("Close")) {
              if dirty { discard = true } else { dismiss() }
            }
          }
          if skill?.readOnly == false && !page.locked {
            if dirty {
              ToolbarItem(placement: .confirmationAction) {
                Button(t("Save")) { write(false) }.disabled(
                  invalid != nil || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              }
            } else {
              ToolbarItem(placement: .topBarTrailing) {
                Menu(t("More"), systemImage: "ellipsis") {
                  Button(t("Delete"), role: .destructive) { deleting = true }
                }
              }
            }
          }
        }.disabled(busy).tint(Tokens.primary)
        .alert(t("Discard changes?"), isPresented: $discard) {
          Button(t("Keep editing"), role: .cancel) {}
          Button(t("Discard"), role: .destructive) { dismiss() }
        }.alert(t("Delete {name}?", ["name": skill?.name ?? ""]), isPresented: $deleting) {
          Button(t("Cancel"), role: .cancel) {}
          Button(t("Delete"), role: .destructive) { write(true) }
        }
    }.interactiveDismissDisabled(busy || dirty)
      .task(id: attempt) {
        do {
          let doc: Document = try await page.rpc("agentSkills/get", ["skillId": id])
          skill = doc
          draft = doc.content
          error = nil
        } catch { self.error = settingsFailure(error, t("Try again.")) }
      }
  }
  func write(_ remove: Bool) {
    guard !busy, !page.locked, let current = skill, !current.readOnly else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        if remove {
          let _: [String: Bool] = try await page.rpc("agentSkills/remove", ["skillId": current.id])
          dismiss()
        } else {
          let saved = try await current.save(draft, page: page)
          skill = saved
          draft = saved.content
          error = nil
        }
      } catch {
        self.error = settingsFailure(
          error, remove ? t("Could not delete skill") : t("Could not save skill"))
      }
    }
  }
}
