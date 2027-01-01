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
          VStack(alignment: .leading) {
            row(provider.name, provider.connected, provider.reconnect)
            let count = provider.entries.count
            Text(
              count == 1
                ? t("{count} model", ["count": count]) : t("{count} models", ["count": count])
            ).font(.caption).foregroundStyle(.secondary)
          }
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

private struct Probe: Decodable { let models: [String] }

struct ProviderForm: View {
  let store: ModelStore
  let provider: Provider?
  @State private var fields: [String: String]
  var secret: String {
    get { attempt.secret }
    nonmutating set { attempt.secret = newValue }
  }
  @State private var code = ""
  @State private var useKey = false
  @State private var found: [String] = []
  @State private var attempt: ProviderAttempt
  var login: Login? { attempt.login }
  @State private var job: Task<Void, Never>?

  @State private var error: String?
  @State private var notice: String?
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.openURL) private var openURL
  let arrival: FirstArrival?
  let selection: Binding<String?>
  init(
    store: ModelStore, provider: Provider?, arrival: FirstArrival? = nil,
    selection: Binding<String?> = .constant(nil)
  ) {
    self.arrival = arrival
    self.selection = selection
    _attempt = State(initialValue: ProviderAttempt(store.api, harness: provider == nil))
    self.store = store
    self.provider = provider
    _fields = State(initialValue: provider?.fields ?? [:])
  }
  var api: Services { store.api }
  var current: Provider? { store.data?.providers.first { $0.id == provider?.id } }
  var selected: ModelChoice? {
    provider?.entries.first { $0.value == fields["modelId"] } ?? provider?.entries.first
  }
  var busy: Bool { job != nil || attempt.job != nil || attempt.saving != nil }
  var body: some View {
    if let arrival { firstModel(arrival, selection: selection) } else { settings }
  }
  private var settings: some View {
    Form {
      if let error = error ?? attempt.error { SettingsError(message: error) }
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
            if provider.custom {
              DisclosureGroup(t("API key")) { key }.tint(Tokens.mutedForeground)
            } else {
              key
            }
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
              api.session.harnessStatus = nil
              try await saved()
            }
          }
        } else {
          Button(t("Sign in")) { begin() }
        }
      }.disabled(busy && login?.userCode == nil)
      if login != nil || attempt.job != nil {
        Button(t("Cancel"), role: .cancel) {
          attempt.cancel()
          code = ""
          run { try await store.load() }
        }
      }
    }.onChange(of: login?.loginId) { code = "" }.navigationTitle(
      provider?.name ?? t("Claude subscription")
    )
    .textInputAutocapitalization(.never).autocorrectionDisabled()
    .onDisappear { attempt.cancel() }.tint(Tokens.primary)
  }
  var key: some View {
    SecureField(
      t("API key"), text: $attempt.secret,
      prompt: Text(provider?.custom == true ? t("Optional") : t("API key"))
    ).onChange(of: secret) { found = [] }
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
      resetServer()
    }
    DisclosureGroup(t("Setup help")) {
      Text(t("Paste the OpenAI-compatible address from your server. Tangow adds /v1 if needed."))
    }.tint(Tokens.mutedForeground)
    Button(t("Find models")) {
      probe()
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
    }.tint(Tokens.mutedForeground)
    if current?.connected == true && !clean("modelId").isEmpty
      && clean("modelId") != current?.fields["modelId"]
    {
      Button(t("Use this model")) { send("models/setDefault") }
    }
  }
  func number(_ label: String, _ name: String) -> some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
    return layout {
      Text(label)
      if !size.isAccessibilitySize { Spacer() }
      TextField(label, text: field(name)).keyboardType(.numberPad).multilineTextAlignment(.trailing)
        .frame(width: size.isAccessibilitySize ? nil : 85)
    }
  }
  func run(
    _ fallback: String = t("Could not connect"), secret: String = "",
    _ action: @escaping @MainActor () async throws -> Void
  ) {
    guard !busy else { return }
    error = nil
    attempt.error = nil
    notice = nil
    job = Task {
      defer { if !Task.isCancelled { job = nil } }
      do { try await action() } catch is CancellationError {} catch {
        if !Task.isCancelled { self.error = settingsFailure(error, fallback, secret: secret) }
      }
    }
  }
  func send(_ path: String) {
    if path == "models/setDefault" {
      run(t("Could not change the default model")) {
        _ = try await api.raw(path, fields)
        try await saved()
      }
      return
    }
    error = nil
    notice = nil
    attempt.save(fields, custom: provider?.custom == true, arrival: arrival) { active in await confirm(active) }
  }
  func confirm(_ active: Bool) async {
    if let arrival {
      code = ""
      do {
        if provider == nil {
          _ = try await api.raw("firstClaude")
        } else if !active {
          _ = try await api.raw("models/setDefault", fields)
        }
      } catch {
        if (try? await arrival.connected()) != nil { return }
        self.error = settingsFailure(error, t("Could not change the default model"))
        return
      }
      do { try await arrival.connected() }
      catch { self.error = settingsFailure(error, t("Could not connect")) }
      return
    }
    let uses = active && store.data?.allowsDefault == true
    await store.refresh()
    notice =
      uses
      ? t("Connected and using {label}.", ["label": selected?.label ?? t("this model")])
      : t("Saved.")
  }
  func saved() async throws {
    code = ""
    try await store.load()
    notice = t("Saved.")
  }
  func begin() {
    secret = ""
    error = nil
    notice = nil
    attempt.begin(fields, open: { openURL($0) }) {
      await confirm(attempt.usesModel)
    }
  }
  private func resetServer() {
    found = []
    attempt.changeAddress()
    attempt.error = nil
    error = nil
    notice = nil
  }
  private func probe() {
    run(t("Could not reach this model server"), secret: secret) {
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
  }
  private func submitCode() {
    let pasted = code
    code = ""
    attempt.submit(pasted)
  }
  @ViewBuilder func pending(_ attempt: Login, inline: Bool = false) -> some View {
    if let url = try? serviceURL(attempt.verificationUri ?? "") {
      Button(url.host() ?? t("Sign in")) { openURL(url) }
    }
    if let userCode = attempt.userCode {
      Text(t("Enter this code in your browser:"))
      Button(userCode) {
        UIPasteboard.general.setItems(
          [["public.utf8-plain-text": userCode]],
          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(300)])
      }.accessibilityHint(t("Copy"))
      Text(t("Waiting for sign-in…"))
    } else if attempt.loginId != nil {
      if provider != nil { Text(t("The final page may not load. Paste its URL or code here.")) }
      SecureField(t("Authorization code"), text: $code)
      if busy { Text(t("Waiting for sign-in…")) }
      if !inline {
        Button(t("Submit")) { submitCode() }.disabled(
          code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
  }
}

extension ProviderForm {
  @ViewBuilder func firstModel(_ arrival: FirstArrival, selection: Binding<String?>) -> some View {
    let custom = provider?.custom == true
    let subscription = selected?.subscription == true && !useKey
    let claude = provider == nil
    let connected = claude && store.data?.signedIn == true
    let title =
      login != nil
      ? t("Submit")
      : connected
        ? t("Continue")
        : (claude || subscription) ? selected?.oauthLabel ?? t("Sign in") : t("Continue")
    let disabled =
      login != nil
      ? login?.userCode != nil || code.isEmpty
      : custom
        ? clean("baseUrl").isEmpty || clean("modelId").isEmpty
        : !claude && !subscription
          && (selected?.key != true
            || secret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    let held = busy || arrival.awake
    StartFrame(
      title: t("Plug in a brain."),
      scene: Clay(
        scene: "model", from: arrival.source,
        awake: arrival.awake, next: { Task { await arrival.afterAnimation() } }), label: held ? t("Connecting…") : title,
      status: error ?? attempt.error, busy: held, disabled: disabled || held,
      submit: {
        if login != nil {
          submitCode()
        } else if connected {
          run { await confirm(false) }
        } else if claude || subscription {
          begin()
        } else {
          send("models/connect")
        }
      }
    ) {
      Menu {
        if store.data?.harnessAvailable == true {
          Button(t("Claude subscription")) { selectProvider("") }
        }
        ForEach(store.data?.providers ?? []) { option in
          Button(option.startName) { selectProvider(option.id) }
        }
      } label: {
        menuRow(t("Provider"), provider?.startName ?? t("Claude subscription"))
      }.disabled(held && login == nil)
      if let login {
        pending(login, inline: true)
      } else {
        Group {
          if let provider {
            if custom {
              HStack {
                TextField(t("Server URL"), text: field("baseUrl")).keyboardType(.URL)
                  .onChange(of: fields["baseUrl"]) { resetServer() }
                Button { probe() } label: {
                  Image(systemName: "magnifyingglass").frame(width: 44, height: 44)
                }.accessibilityLabel(t("Find models")).disabled(clean("baseUrl").isEmpty)
              }.background(Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.linkRadius))
              HStack {
                TextField(t("Model"), text: field("modelId"))
                if !found.isEmpty {
                  Menu {
                    ForEach(found, id: \.self) { model in Button(model) { fields["modelId"] = model } }
                  } label: {
                    Image(systemName: "chevron.down").frame(width: 44, height: 44)
                  }.accessibilityLabel(t("Use a found model"))
                }
              }.background(Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.linkRadius))
            } else {
              Menu {
                ForEach(provider.entries) { entry in
                  Button(entry.label) {
                    fields["modelId"] = entry.value
                    useKey = false
                    secret = ""
                    attempt.error = nil
                  }
                }
              } label: {
                menuRow(t("Model"), selected?.label ?? "")
              }
            }
            if custom ? useKey : (!subscription && selected?.key == true) {
              key.submitLabel(.go).onSubmit { if !disabled && !held { send("models/connect") } }
            }
          }
        }.disabled(held)
      }
    } links: {
      if login != nil || attempt.job != nil {
        Button(t("Cancel")) {
          attempt.cancel()
          code = ""
        }.frame(minHeight: 44)
      }
      if custom && !useKey {
        Button(t("Add API key")) { useKey = true }.frame(minHeight: 44)
      } else if selected?.subscription == true && selected?.key == true {
        Button(useKey ? selected?.oauthLabel ?? t("Sign in") : t("Or paste an API key")) {
          attempt.cancel()
          code = ""
          secret = ""
          useKey.toggle()
        }.frame(minHeight: 44)
      }
    } corner: {
      Button(t("Sign out")) { Task { await api.session.logout() } }.frame(minHeight: 44)
    }
    .textInputAutocapitalization(.never).autocorrectionDisabled()
    .onChange(of: login?.loginId) { code = "" }
    .onDisappear { attempt.cancel() }
  }

  private func selectProvider(_ id: String) {
    attempt.cancel()
    code = ""
    selection.wrappedValue = id
  }

  private func menuRow(_ label: String, _ value: String) -> some View {
    HStack {
      Text(label)
      Spacer()
      Text(value).foregroundStyle(Tokens.mutedForeground)
      Image(systemName: "chevron.up.chevron.down").font(.footnote)
    }.padding(.horizontal, 14).frame(minHeight: Tokens.field)
      .background(Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.linkRadius))
      .accessibilityElement(children: .combine).accessibilityLabel(label).accessibilityValue(value)
  }
}
