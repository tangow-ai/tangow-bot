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
  let connected, reconnect, custom, featured: Bool
  let entries: [ModelChoice]
  let fields: [String: String]
}

struct ModelSettings: Decodable {
  struct Category: Decodable, Identifiable {
    let id, label, name, value, thinking: String
    let levels: [ModelChoice]
  }
  let providers: [Provider]
  let signedIn, expired, setup: Bool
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
  init(_ session: Session) { api = Services(session) }

  func load() async throws {
    try api.check()
    guard let engine = api.session.engine else { throw CancellationError() }
    var raw = [String: String]()
    for path in ["me", "models/list", "models/credentials", "models/routing"] {
      raw[path] = try await api.raw(path)
    }
    for path in ["models/harnessAuth", "spaces/list", "decision/providerConfig"] {
      raw[path] = try? await api.raw(path)
    }
    let next = try await engine.models(raw)
    try api.check()
    data = next
  }

  func refresh(_ path: String? = nil, _ fields: [String: String] = [:]) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      if let path { _ = try await api.raw(path, fields) }
      try await load()
    } catch is CancellationError {} catch {
      self.error =
        path == nil ? t("Could not load model settings") : t("Could not change the default model")
    }
  }
}

struct ModelPicker: View {
  let title: String
  let options: [ModelChoice]
  let selection: String
  let choose: (String) -> Void
  @State private var search = ""
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    List(
      options.filter {
        search.isEmpty || $0.label.localizedCaseInsensitiveContains(search)
          || $0.group?.localizedCaseInsensitiveContains(search) == true
      }
    ) { item in
      Button {
        dismiss()
        if selection != item.value { choose(item.value) }
      } label: {
        HStack {
          VStack(alignment: .leading) {
            Text(item.label).foregroundStyle(.primary)
            if let group = item.group, !group.isEmpty {
              Text(group).font(.caption).foregroundStyle(.secondary)
            }
          }
          Spacer()
          if selection == item.value {
            Image(systemName: "checkmark").foregroundStyle(Tokens.primary)
          }
        }.frame(minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityAddTraits(selection == item.value ? .isSelected : [])
    }.navigationTitle(title).searchable(text: $search)
  }
}

struct Effort: View {
  let levels: [ModelChoice]
  @Binding var value: String
  var body: some View {
    Picker(t("Reasoning effort"), selection: $value) {
      Text(t("Default")).tag("")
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
