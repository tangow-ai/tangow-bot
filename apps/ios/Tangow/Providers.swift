import SwiftUI

struct Providers: View {
  let store: ModelStore
  let data: ModelSettings
  @State private var expanded = false
  var body: some View {
    Section(t("Models")) {
      NavigationLink {
        ProviderForm(store: store, provider: nil)
      } label: {
        row(t("Claude subscription"), data.signedIn, data.expired)
      }
      ForEach(data.providers.filter { expanded || $0.featured }) { provider in
        NavigationLink {
          ProviderForm(store: store, provider: provider).id(provider.id)
        } label: {
          row(provider.name, provider.connected, provider.reconnect)
        }
      }
      if data.providers.contains(where: { !$0.featured }) {
        Button(expanded ? t("Show less") : t("Show more")) { expanded.toggle() }
      }
    }
  }
  @ViewBuilder func row(_ name: String, _ connected: Bool, _ reconnect: Bool) -> some View {
    if reconnect || connected {
      LabeledContent(name, value: reconnect ? t("Reconnect") : t("Connected"))
    } else {
      Text(name)
    }
  }
}

private struct Login: Decodable {
  let loginId, verificationUri, userCode, status: String?
}
private struct Probe: Decodable { let models: [String] }

private struct ProviderForm: View {
  let store: ModelStore
  let provider: Provider?
  @State private var fields: [String: String]
  @State private var secret = ""
  @State private var code = ""
  @State private var found: [String] = []
  @State private var login: Login?
  @State private var job: Task<Void, Never>?
  @State private var poll: Task<Void, Never>?
  @State private var error: String?
  @State private var notice: String?
  @Environment(\.openURL) private var openURL
  init(store: ModelStore, provider: Provider?) {
    self.store = store
    self.provider = provider
    _fields = State(initialValue: provider?.fields ?? [:])
  }
  var api: Services { store.api }
  var current: Provider? { store.data?.providers.first { $0.id == provider?.id } }
  var selected: ModelChoice? {
    provider?.entries.first { $0.value == fields["modelId"] } ?? provider?.entries.first
  }
  var busy: Bool { job != nil }
  var body: some View {
    Form {
      if let error { SettingsError(message: error) }
      if let notice { Text(notice) }
      if busy { ProgressView() }
      Section {
        if let login {
          pending(login)
        } else if let provider {
          if provider.custom {
            server
          } else {
            if provider.entries.count > 1 {
              NavigationLink {
                ModelPicker(
                  title: t("Model"), options: provider.entries, selection: fields["modelId"] ?? ""
                ) { fields["modelId"] = $0 }
              } label: {
                LabeledContent(t("Model"), value: selected?.label ?? "")
              }
            }
            if let billing = selected?.billing { Text(billing).foregroundStyle(.secondary) }
          }
          if selected?.subscription == true {
            Button(selected?.oauthLabel ?? t("Sign in")) { begin() }
          }
          if selected?.key == true {
            if provider.custom { DisclosureGroup(t("API key")) { key } } else { key }
            Button(
              provider.custom
                ? t("Save")
                : current?.connected == true ? t("Replace API key") : t("Connect API key")
            ) {
              send("models/connect")
            }.disabled(
              provider.custom
                ? clean("baseUrl").isEmpty || clean("modelId").isEmpty
                : secret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          } else if selected?.subscription != true {
            Text(
              t(
                "This subscription sign-in is not available in Tangow yet. Use a deployment credential or choose another provider."
              ))
          }
        } else if store.data?.signedIn == true {
          Button(t("Sign out"), role: .destructive) {
            run {
              _ = try await api.raw("models/harnessAuth", ["action": "logout"])
              try await saved()
            }
          }
        } else {
          Button(t("Sign in")) { begin() }
        }
      }.disabled(busy && login?.userCode == nil)
      if login != nil || busy && (provider == nil || selected?.subscription == true) {
        Button(t("Cancel"), role: .cancel) {
          cancel()
          run { try await store.load() }
        }
      }
    }.navigationTitle(provider?.name ?? t("Claude subscription"))
      .textInputAutocapitalization(.never).autocorrectionDisabled()
      .onDisappear { if login != nil || busy { cancel() } }
  }
  var key: some View {
    SecureField(t("API key"), text: $secret).onChange(of: secret) { found = [] }
  }
  func clean(_ name: String) -> String {
    fields[name, default: ""].trimmingCharacters(in: .whitespacesAndNewlines)
  }
  func field(_ name: String) -> Binding<String> {
    Binding(get: { fields[name] ?? "" }, set: { fields[name] = $0 })
  }
  func flag(_ name: String) -> Binding<Bool> {
    Binding(get: { fields[name] == "true" }, set: { fields[name] = String($0) })
  }
  @ViewBuilder var server: some View {
    TextField(t("Server URL"), text: field("baseUrl")).keyboardType(.URL).onChange(
      of: fields["baseUrl"]
    ) {
      found = []
      secret = ""
      error = nil
      notice = nil
    }
    DisclosureGroup(t("Setup help")) {
      Text(t("Paste the OpenAI-compatible address from your server. Tangow adds /v1 if needed."))
    }
    Button(t("Find models")) {
      run {
        let raw = try await api.raw("models/probeOpenAiCompatible", fields, secret: secret)
        guard let engine = api.session.engine else { throw CancellationError() }
        let result: Probe = try await engine.connectorReply("models/probeOpenAiCompatible", raw)
        try api.check()
        found = result.models
        if clean("modelId").isEmpty { fields["modelId"] = found.first ?? "" }
        notice =
          found.isEmpty
          ? t("Server found. Enter a model name.")
          : found.count == 1
            ? t("Found {count} model.", ["count": 1])
            : t("Found {count} models.", ["count": found.count])
      }
    }.disabled(clean("baseUrl").isEmpty)
    if !found.isEmpty {
      NavigationLink(t("Use a found model")) {
        ModelPicker(
          title: t("Model"), options: found.map { ModelChoice(value: $0, label: $0) },
          selection: clean("modelId")
        ) { fields["modelId"] = $0 }
      }
    }
    TextField(t("Model id"), text: field("modelId"))
    DisclosureGroup(t("Advanced")) {
      Toggle(t("Supports thinking"), isOn: flag("reasoning"))
      if flag("reasoning").wrappedValue {
        Effort(levels: store.data?.levels ?? [], value: field("thinking"))
      }
      number(t("Context limit"), "contextWindow")
      number(t("Maximum output tokens"), "maxTokens")
      Toggle(t("Supports images"), isOn: flag("images"))
      if flag("images").wrappedValue { number(t("Maximum images per request"), "limit") }
    }
    if current?.connected == true && !clean("modelId").isEmpty
      && clean("modelId") != current?.fields["modelId"]
    {
      Button(t("Use this model")) { send("models/setDefault") }
    }
  }
  func number(_ label: String, _ name: String) -> some View {
    LabeledContent(label) {
      TextField(label, text: field(name)).keyboardType(.numberPad).multilineTextAlignment(.trailing)
    }
  }
  func run(_ action: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    error = nil
    notice = nil
    job = Task {
      defer { if !Task.isCancelled { job = nil } }
      do { try await action() } catch is CancellationError {} catch {
        if !Task.isCancelled { self.error = t("Could not connect") }
      }
    }
  }
  func send(_ path: String) {
    let value = secret
    secret = ""
    run {
      if provider?.custom == true, path == "models/connect",
        let message = try await api.session.engine?.modelError(fields)
      {
        try api.check()
        error = message
        return
      }
      _ = try await api.raw(path, fields, secret: value)
      try await saved()
    }
  }
  func saved() async throws {
    login = nil
    code = ""
    try await store.load()
    notice = t("Saved.")
  }
  func cancel() {
    job?.cancel()
    job = nil
    poll?.cancel()
    poll = nil
    code = ""
    if let id = login?.loginId {
      let harness = provider == nil
      Task {
        _ = try? await api.raw(
          harness ? "models/harnessAuth" : "models/cancelOAuth",
          ["action": "cancel", "loginId": id])
      }
    }
    login = nil
  }
  func begin() {
    secret = ""
    run {
      let start: Login =
        try await
        (provider == nil
        ? api.read("models/harnessAuth", ["action": "begin"])
        : api.read("models/beginOAuth", fields))
      guard let id = start.loginId else {
        try await saved()
        return
      }
      login = start
      guard let url = try? serviceURL(start.verificationUri ?? "") else {
        cancel()
        error = t("Could not start sign-in")
        return
      }
      openURL(url)
      if start.userCode != nil {
        try await finish(id)
      } else if provider == nil {
        poll = Task {
          do {
            while !Task.isCancelled {
              try await Task.sleep(for: .seconds(3))
              let result: Login = try await api.read(
                "models/harnessAuth", ["action": "status", "loginId": id])
              if result.status == "connected" {
                try await saved()
                return
              }
              if result.status != "pending" { throw Failure.invalid }
            }
          } catch { if !Task.isCancelled { self.error = t("Could not finish sign-in") } }
        }
      }
    }
  }
  @ViewBuilder func pending(_ attempt: Login) -> some View {
    if let url = try? serviceURL(attempt.verificationUri ?? "") {
      Button(t("Finish signing in in your browser:")) { openURL(url) }
    }
    if let userCode = attempt.userCode {
      Text(t("Enter this code in your browser:"))
      Button(userCode) {
        UIPasteboard.general.setItems(
          [["public.utf8-plain-text": userCode]],
          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(300)])
      }.accessibilityHint(t("Copy"))
      Text(t("Waiting for sign-in…"))
    } else if let id = attempt.loginId {
      if provider != nil { Text(t("The final page may not load. Paste its URL or code here.")) }
      SecureField(t("Authorization code"), text: $code)
      if busy { Text(t("Waiting for sign-in…")) }
      Button(t("Submit")) {
        let pasted = code
        code = ""
        run {
          if provider == nil {
            _ = try await api.raw(
              "models/harnessAuth", ["action": "submit", "loginId": id], secret: pasted)
          } else {
            _ = try await api.raw("models/submitOAuthCode", ["loginId": id], secret: pasted)
            try await finish(id)
          }
        }
      }.disabled(code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }
  }
  func finish(_ id: String) async throws {
    for _ in 0..<180 {
      let result: Login = try await api.read("models/completeOAuth", ["loginId": id])
      if result.status == "ready" {
        _ = try await api.raw("models/finishOAuth", ["loginId": id])
        try await saved()
        return
      }
      guard result.status == "pending" else { break }
      try await Task.sleep(for: .seconds(5))
    }
    throw Failure.invalid
  }
}
