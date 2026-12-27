import SwiftUI

struct ModelChoice: Decodable, Identifiable {
  let value, label: String
  var group: String? = nil
  var billing: String? = nil
  var key, subscription: Bool?
  var oauthLabel: String?
  var id: String { value }
}

struct Provider: Decodable, Identifiable {
  let id, name: String
  var startName: String { id == "openai-codex" ? "ChatGPT" : name }
  let connected, reconnect, custom, featured: Bool
  let entries: [ModelChoice]
  let fields: [String: String]
}

struct ModelSettings: Decodable {
  struct Category: Decodable, Identifiable {
    let id, label, name, value, thinking: String
    let levels: [ModelChoice]
  }
  struct Account: Decodable {
    let provider, reason: String
    let name: String?
  }
  struct Memory: Decodable {
    let value, label: String
    let options: [ModelChoice]
  }
  let memory, night: Memory?
  let missing: Account?
  let botOptions, botLevels: [ModelChoice]
  let fallback: String
  let providers: [Provider]
  let initialProvider: String?
  let emptyCatalog, harnessAvailable: Bool
  let signedIn, expired, setup, allowsDefault: Bool
  let decision: String?
  let label, value: String
  let options, categoryOptions, levels: [ModelChoice]
  let categories: [Category]
}

@MainActor @Observable final class ModelStore {
  let api: Services
  var data: ModelSettings?
  var error: String?
  var busy = false
  var botModel: String?
  init(_ session: Session, chat: Chat? = nil, accountOnly: Bool = false) {
    api = Services(session, chat: chat, accountOnly: accountOnly)
  }

  private var generation = 0
  private(set) var loadedModel: String?
  private var extra: Task<Void, Never>?
  func load() async throws {
    extra?.cancel()
    let started = generation
    try api.check()
    guard let engine = api.session.engine else { throw CancellationError() }
    var raw = [String: String]()
    raw["botModel"] = botModel
    for path in ["me", "models/list", "models/credentials", "models/routing"] {
      raw[path] = try await api.raw(path)
    }
    if let cache = api.session.harnessStatus, Date().timeIntervalSince(cache.time) < 30 {
      raw["models/harnessAuth"] = cache.raw
    }
    // Resolve the initial provider before displaying an editable key field.
    let first = api.session.onboarding?.models === self
    if first && raw["models/harnessAuth"] == nil {
      raw["models/harnessAuth"] = try? await api.raw("models/harnessAuth")
    }
    let next = try await engine.models(raw)
    try api.check()
    guard started == generation else { throw CancellationError() }
    loadedModel = raw["botModel"]
    data = next
    if first { return }
    extra = Task {
      do {
        if raw["models/harnessAuth"] == nil, let status = try? await api.raw("models/harnessAuth") {
          try api.check()
          api.session.harnessStatus = (Date(), status)
          raw["models/harnessAuth"] = status
          let updated = try await engine.models(raw)
          try api.check()
          data = updated
        }
        guard !api.accountOnly else { return }
        for path in ["spaces/list", "decision/providerConfig"] {
          raw[path] = try await api.raw(path)
        }
        let updated = try await engine.models(raw)
        try api.check()
        data = updated
      } catch { return }
    }
  }

  func refresh(_ path: String? = nil, _ fields: [String: String] = [:]) async {
    guard !busy || (path == nil && botModel != nil) else { return }
    generation += 1
    let started = generation
    busy = true
    defer { if started == generation { busy = false } }
    error = nil
    do {
      if let path { _ = try await api.raw(path, fields) }
      try await load()
    } catch is CancellationError {} catch URLError.cancelled {} catch {
      guard started == generation, !Task.isCancelled else { return }
      self.error =
        settingsFailure(
          error,
          path == nil ? t("Could not load model settings") : t("Could not change the default model")
        )
    }
  }
}

struct ModelPicker: View {
  let title: String
  let options: [ModelChoice]
  let selection: String
  let choose: (String) async throws -> Void
  @State private var saving = false
  @State private var failure: String?
  @State private var search = ""
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    let filtered = options.filter {
      search.isEmpty || $0.label.localizedCaseInsensitiveContains(search)
        || $0.group?.localizedCaseInsensitiveContains(search) == true
    }
    let groups = Dictionary(grouping: filtered) { $0.group ?? "" }
    List {
      if let failure { SettingsError(message: failure) }
      ForEach(
        filtered.compactMap { item in
          groups[item.group ?? ""]?.first?.id == item.id ? item.group ?? "" : nil
        }, id: \.self
      ) { name in
        Section(name) {
          ForEach(groups[name] ?? []) { item in
            Button {
              guard selection != item.value else { dismiss(); return }
              saving = true
              failure = nil
              Task {
                defer { saving = false }
                do {
                  try await choose(item.value)
                  dismiss()
                } catch is CancellationError {
                } catch { failure = settingsFailure(error, t("Could not save")) }
              }
            } label: {
              HStack {
                Text(item.label).foregroundStyle(.primary)
                Spacer()
                if selection == item.value {
                  Image(systemName: "checkmark").foregroundStyle(Tokens.primary)
                }
              }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityAddTraits(selection == item.value ? .isSelected : [])
          }
        }
      }
    }.disabled(saving).navigationTitle(title).searchable(
      text: $search, placement: .navigationBarDrawer(displayMode: .always))
  }
}

struct Effort: View {
  let levels: [ModelChoice]
  @Binding var value: String
  var title = t("Reasoning effort")
  var fallback = t("Default")
  var body: some View {
    Picker(title, selection: $value) {
      Text(fallback).tag("")
      ForEach(levels) { Text($0.label).tag($0.value) }
    }
  }
}

struct SettingsError: View {
  let message: String
  var body: some View {
    Text(message).foregroundStyle(Tokens.destructive)
      .onChange(of: message, initial: true) {
        AccessibilityNotification.Announcement(message).post()
      }
  }
}

struct Models: View {
  @State private var store: ModelStore
  let connections: Bool
  init(session: Session, connections: Bool = false) {
    self.connections = connections
    _store = State(initialValue: ModelStore(session))
  }
  var body: some View {
    Form {
      if store.busy { ProgressView() }
      if let error = store.error {
        SettingsError(message: error)
        Button(t("Try again")) { Task { await store.refresh() } }
      }
      if let data = store.data {
        if connections {
          Providers(store: store, data: data)
          VoiceProviders(api: store.api)
        } else {
          NavigationLink {
            ModelPicker(title: t("Your default"), options: data.options, selection: data.value) {
              value in
              Task { await store.refresh("default", ["value": value]) }
            }
          } label: {
            LabeledContent(t("Your default"), value: data.label)
          }
          if data.value == "auto" {
            NavigationLink(t("How Auto chooses")) { Categories(store: store) }
          }
          if let decision = data.decision {
            Section {
              LabeledContent(t("Decision model"), value: decision)
            } footer: {
              Text(t("Space owner only"))
              if !data.setup { Text(t("Set up on the web")) }
            }
          }
        }
      }
    }.disabled(store.busy).tint(Tokens.primary)
      .navigationTitle(connections ? t("Connections") : t("Models"))
      .task { if store.data == nil || connections { await store.refresh() } }
  }
}

private struct Categories: View {
  let store: ModelStore
  var body: some View {
    Form {
      if let error = store.error { SettingsError(message: error) }
      if let data = store.data {
        ForEach(data.categories) { category in
          Section {
            NavigationLink {
              ModelPicker(
                title: category.label, options: data.categoryOptions, selection: category.value
              ) { value in
                Task { await store.refresh("category", ["category": category.id, "value": value]) }
              }
            } label: {
              LabeledContent(category.label, value: category.name)
            }
            if !category.levels.isEmpty {
              Effort(
                levels: category.levels,
                value: Binding(
                  get: { category.thinking },
                  set: { value in
                    Task {
                      await store.refresh(
                        "category",
                        ["category": category.id, "value": category.value, "thinking": value])
                    }
                  }))
            }
          }
        }
      }
    }.navigationTitle(t("How Auto chooses")).disabled(store.busy)
  }
}
