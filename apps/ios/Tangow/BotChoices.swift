import SwiftUI

extension BotModel {
  func readViewer() async {
    struct Viewer: Decodable {
      let primarySpaceId, spaceId, primaryBotId: String?
      let dreamOn: Bool?
    }
    guard let viewer: Viewer = try? await rpc("me") else {
      personal = false
      return
    }
    nightAvailable = viewer.dreamOn != nil
    viewerLoaded = true
    viewerPrimary = viewer.primaryBotId
    personal = viewer.spaceId != nil && viewer.spaceId == viewer.primarySpaceId
  }

  func makePrimary() async {
    guard !locked, personal, profile?.topLevel == true, !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let _: [String: Bool] = try await rpc("bots/setPrimary")
      await session.refresh(again: true)
    } catch { issue = settingsFailure(error, t("Could not set the primary bot")) }
  }

  func retry(_ field: String) async {
    if let value = drafts.pending[field] { await choose(field, value) }
  }

  func choose(_ field: String, _ value: String) async {
    let computer = field == "computerMode"
    guard !locked, !computer || profile?.status == "idle",
      !saving.contains(field), field != "thinkingLevel" || !saving.contains("model"),
      field != "model" || !saving.contains("thinkingLevel")
    else { return }
    drafts.pending[field] = nil
    drafts.failures[field] = nil
    guard stored(field) != value else { return }
    saving.insert(field)
    drafts.pending[field] = value
    defer { saving.remove(field) }
    do {
      let updated: BotProfile = try await rpc(
        computer ? "bots/setComputer" : "bots/update", [computer ? "mode" : field: value])
      guard !locked else { return }
      drafts.version += 1
      profile?.settings[field] = updated.settings[field]
      if field == "model" {
        profile?.settings["thinkingLevel"] = updated.settings["thinkingLevel"]
        drafts.pending["thinkingLevel"] = nil
        drafts.failures["thinkingLevel"] = nil
      }
      if field == "avatarCharacter" { profile?.avatar = updated.avatar }
      drafts.pending[field] = nil
      Task { await session.refresh(again: true) }
    } catch { if !locked { drafts.failures[field] = settingsFailure(error, t("Could not save")) } }
  }

  func selection(_ field: String) -> String {
    if saving.contains(field), let pending = drafts.pending[field] { return pending }
    return stored(field)
  }
}

struct ChoiceStatus: View {
  let page: BotModel
  let field: String
  var body: some View {
    if page.saving.contains(field) { ProgressView(t("Saving…")) }
    if let error = page.drafts.failures[field] {
      SettingsError(message: error)
      Button(t("Retry")) { Task { await page.retry(field) } }.disabled(page.locked).tint(
        Tokens.primary)
    }
  }
}

struct BotToggle: View {
  let page: BotModel
  @Environment(\.dynamicTypeSize) private var size
  let title, field: String
  var body: some View {
    let binding = Binding(
      get: { page.selection(field) == "true" },
      set: { value in Task { await page.choose(field, String(value)) } })
    Group {
      if size.isAccessibilitySize {
        VStack(alignment: .leading) {
          Text(title)
          Toggle(title, isOn: binding).labelsHidden()
        }
      } else {
        Toggle(title, isOn: binding)
      }
    }.disabled(page.locked || page.saving.contains(field))
    ChoiceStatus(page: page, field: field)
  }
}

struct BotAppearance: View {
  let page: BotModel
  var body: some View {
    ScrollView {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 16) {
        ForEach(page.profile?.characters ?? []) { item in
          let selected = item.id == page.selection("avatarCharacter")
          Button {
            Task { await page.choose("avatarCharacter", item.id) }
          } label: {
            Portrait(character: item.id, status: "idle", working: false, size: 64, live: false)
              .overlay(alignment: .bottomTrailing) {
                if selected {
                  Image(systemName: "checkmark.circle.fill").foregroundStyle(Tokens.primary)
                }
              }
          }.accessibilityLabel(item.name).accessibilityAddTraits(selected ? .isSelected : [])
        }
      }.disabled(page.locked || page.saving.contains("avatarCharacter"))
      ChoiceStatus(page: page, field: "avatarCharacter")
    }.contentMargins(.vertical, 16, for: .scrollContent).padding(.horizontal).accessibilityLabel(
      t("Appearance"))
  }
}
