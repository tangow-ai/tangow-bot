import SwiftUI

struct BotSettings: View {
  let page: BotModel
  @State private var models: ModelStore
  enum Editor: String, Identifiable {
    case instructions, description
    var id: String { rawValue }
  }
  @Binding var editor: Editor?
  init(page: BotModel, editor: Binding<Editor?>) {
    _editor = editor
    self.page = page
    _models = State(initialValue: ModelStore(page.session, chat: page.chat))
  }

  var body: some View {
    Section(t("How it behaves")) {
      text("instructions", t("Instructions"))
      text("description", t("Description"))
      NavigationLink {
        BotModels(page: page, store: models)
      } label: {
        LabeledContent(t("Model"), value: modelLabel(page, models))
      }
      NavigationLink(t("Voice and replies")) { BotVoice(page: page) }
      ForEach(["voiceId", "autoSpeak", "chattyReplies"], id: \.self) { field in
        ChoiceStatus(page: page, field: field)
      }
    }
    .task(id: page.stored("model")) {
      models.botModel = page.stored("model")
      await models.refresh()
    }

    Section(t("How it runs")) {
      let idle = page.profile?.status == "idle"
      NavigationLink {
        ComputerChoice(page: page)
      } label: {
        LabeledContent(
          t("Computer"), value: page.selection("computerMode") == "team" ? t("Team") : t("Private"))
      }.disabled(!idle || page.locked || page.saving.contains("computerMode"))
      if !idle {
        Text(t("Available when {name} is idle", ["name": page.value("name")])).foregroundStyle(
          .secondary)
      }
      ChoiceStatus(page: page, field: "computerMode")
      BotToggle(page: page, title: t("Notifications"), field: "notifyOnFinish")
    }
  }

  func text(_ field: String, _ label: String) -> some View {
    Button {
      editor = Editor(rawValue: field)
    } label: {
      HStack {
        VStack(alignment: .leading) {
          Text(label)
          if let reason = page.drafts.failures[field] {
            Text(reason).foregroundStyle(Tokens.destructive)
          } else if !page.value(field).isEmpty {
            Text(page.value(field)).lineLimit(2).foregroundStyle(.secondary)
          }
        }
        Spacer()
        Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
      }.frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}

private struct ComputerChoice: View {
  let page: BotModel
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    List {
      ForEach(["team", "dedicated"], id: \.self) { mode in
        Button {
          Task {
            await page.choose("computerMode", mode)
            if page.stored("computerMode") == mode { dismiss() }
          }
        } label: {
          HStack {
            Text(mode == "team" ? t("Team") : t("Private"))
            Spacer()
            if page.selection("computerMode") == mode {
              Image(systemName: "checkmark").foregroundStyle(Tokens.primary)
            }
          }.contentShape(Rectangle())
        }.buttonStyle(.plain)
      }.disabled(
        page.locked || page.profile?.status != "idle" || page.saving.contains("computerMode"))
      ChoiceStatus(page: page, field: "computerMode")
    }.navigationTitle(t("Computer")).aboveBar()
  }
}

@MainActor private func modelLabel(_ page: BotModel, _ store: ModelStore) -> String {
  let key = page.selection("model")
  return store.data?.botOptions.first { $0.value == key }?.label
    ?? (key.isEmpty
      ? t("Default") : key.range(of: "::").map { String(key[$0.upperBound...]) } ?? key)
}

private struct BotModels: View {
  let page: BotModel
  let store: ModelStore
  var body: some View {
    Form {
      if let error = store.error {
        SettingsError(message: error)
        Button(t("Retry")) { Task { await store.refresh() } }.tint(Tokens.primary)
      }
      NavigationLink {
        ModelPicker(
          title: t("Model"),
          options: store.data?.botOptions ?? [ModelChoice(value: "", label: t("Default"))],
          selection: page.selection("model")
        ) { key in
          Task { await page.choose("model", key) }
        }.aboveBar()
      } label: {
        LabeledContent(t("Model"), value: modelLabel(page, store))
      }
      .disabled(
        page.locked || page.saving.contains("model") || page.saving.contains("thinkingLevel"))
      ChoiceStatus(page: page, field: "model")
      if let data = store.data, store.loadedModel == page.selection("model") {
        if let missing = data.missing { connection(missing, data) }
        if !data.botLevels.isEmpty {
          Effort(
            levels: data.botLevels,
            value: Binding(
              get: { page.selection("thinkingLevel") },
              set: { value in Task { await page.choose("thinkingLevel", value) } }),
            title: t("Thinking"), fallback: data.fallback
          )
          .disabled(
            page.locked || page.saving.contains("model") || page.saving.contains("thinkingLevel")
              || store.busy)
        }
        ChoiceStatus(page: page, field: "thinkingLevel")
      }
    }.navigationTitle(t("Model")).aboveBar()
      .task(id: page.stored("model")) {
        store.api.session.harnessStatus = nil
        store.botModel = page.stored("model")
        await store.refresh()
      }
  }

  @ViewBuilder func connection(_ account: ModelSettings.Account, _ data: ModelSettings) -> some View
  {
    let reconnect = account.reason == "reconnect"
    let values = ["bot": page.value("name"), "account": account.name ?? ""]
    let action =
      account.name == nil
      ? (reconnect ? t("Reconnect account") : t("Connect account"))
      : (reconnect ? t("Reconnect {account}", values) : t("Connect {account}", values))
    if account.name == nil {
      Text(
        reconnect
          ? t("{bot} can't reply until you reconnect its model's account.", values)
          : t("{bot} can't reply until its model's account is connected.", values)
      ).foregroundStyle(Tokens.destructive)
    } else {
      Text(
        reconnect
          ? t("{bot} can't reply until you reconnect {account}.", values)
          : t("{bot} can't reply until {account} is connected.", values)
      ).foregroundStyle(Tokens.destructive)
    }
    NavigationLink(action) {
      if let provider = data.providers.first(where: { $0.id == account.provider }) {
        ProviderForm(store: store, provider: provider)
      } else if account.provider == "claude-code" {
        ProviderForm(store: store, provider: nil)
      } else {
        Models(session: page.session, connections: true)
      }
    }.disabled(page.locked)
  }
}

private struct BotVoice: View {
  let page: BotModel
  @State private var voices: [VoiceOption]?
  @State private var failed = false
  @State private var attempt = 0
  var body: some View {
    Form {
      if let voices {
        if !voices.isEmpty {
          let current = page.selection("voiceId")
          NavigationLink {
            BotVoiceChoice(page: page, voices: voices)
          } label: {
            LabeledContent(
              t("Voice"), value: voices.first { $0.id == current }?.label ?? t("Account default"))
          }
        }
      } else if failed {
        Button(t("Retry")) { attempt += 1 }.tint(Tokens.primary)
      } else {
        ProgressView()
      }
      BotToggle(page: page, title: t("Read replies aloud"), field: "autoSpeak")
      BotToggle(page: page, title: t("Reply in several short messages"), field: "chattyReplies")
    }.navigationTitle(t("Voice and replies")).aboveBar().task(id: attempt) {
      failed = false
      do { voices = try await page.rpc("voice/voices") } catch { failed = true }
    }
  }
}

private struct BotVoiceChoice: View {
  let page: BotModel
  let voices: [VoiceOption]
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    let current = page.selection("voiceId")
    List {
      VoicePicker(
        options: [VoiceOption(id: "", label: t("Account default"))] + voices,
        selected: voices.contains(where: { $0.id == current }) ? current : ""
      ) { voice in
        Task {
          await page.choose("voiceId", voice)
          if page.stored("voiceId") == voice { dismiss() }
        }
      }.disabled(page.locked || page.saving.contains("voiceId"))
      ChoiceStatus(page: page, field: "voiceId")
    }.navigationTitle(t("Voice")).aboveBar()
  }
}
