import SwiftUI

private struct CredentialField: View {
  let label: String
  @Binding var value: String
  var body: some View {
    SecureField(label, text: $value).textContentType(.none).autocorrectionDisabled()
      .textInputAutocapitalization(.never).keyboardType(.asciiCapable)
  }
}

struct SetupForm: View {
  let api: Services
  let setup: ServiceSetup
  @Environment(\.dismiss) private var dismiss
  @State private var key = ""
  @State private var managed = true
  @State private var busy = false
  @State private var failed = false
  var body: some View {
    Form {
      Picker(t("Server integrations"), selection: $managed) {
        Text(t("Composio")).tag(true)
        Text(t("Executor")).tag(false)
      }.pickerStyle(.inline).onChange(of: managed) {
        key = ""
        failed = false
      }
      if managed {
        if setup.configured { Text(t("Connected")) }
        CredentialField(label: t("API key"), value: $key)
        if let url = URL(string: "https://dashboard.composio.dev") {
          Link(t("Get credentials"), destination: url)
        }
      } else {
        Text(t("Set up Executor on your server in the web app."))
        if let url = try? serviceURL(setup.web) { Link(t("Open web app"), destination: url) }
      }
      if failed {
        Text(t("Could not verify or save these credentials")).foregroundStyle(Tokens.destructive)
      }
      if busy { ProgressView() }
      Button(t("Continue")) {
        guard managed && !key.trimmed.isEmpty else {
          dismiss()
          return
        }
        busy = true
        Task { [key] in
          self.key = ""
          defer { busy = false }
          do {
            _ = try await api.raw("integrationSetup/save", secret: key)
            dismiss()
          } catch { failed = true }
        }
      }.disabled(managed && !setup.configured && key.trimmed.isEmpty)
      Button(t("Skip")) { dismiss() }
    }.disabled(busy).navigationTitle(t("Server integrations"))
  }
}

extension String {
  fileprivate var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

private struct RemoteApp: Decodable, Identifiable {
  let id, name, slug, description, oauthStatus, transport: String
  let endpoint, host: String?
  let enabled: Bool
}
private struct Assignment: Decodable { let serverId, botId: String }
private struct Agent: Decodable, Identifiable { let id, name: String }

struct CustomApps: View {
  private let api: Services
  @Environment(\.scenePhase) private var phase
  @State private var servers = [RemoteApp]()
  @State private var bots = [Agent]()
  @State private var links = [Assignment]()
  @State private var web: URL?
  @State private var endpoint = ""
  @State private var token = ""
  @State private var pending: RemoteApp?
  @State private var created = false
  @State private var refused = false
  @State private var editing: RemoteApp?
  @State private var removal: RemoteApp?
  @State private var disconnect = false
  @State private var webRequired: String?
  @State private var busy = false
  @State private var error: String?
  init(session: Session) { api = Services(session) }
  var body: some View {
    Form {
      if let error {
        Text(error).foregroundStyle(Tokens.destructive)
        Button(t("Try again.")) { run { try await load() } }
      }
      if busy || (web == nil && error == nil) { ProgressView() }
      Section {
        TextField(t("App URL"), text: $endpoint).keyboardType(.URL).textInputAutocapitalization(
          .never
        ).autocorrectionDisabled().disabled(pending != nil)
        if pending != nil {
          Text(refused ? t("This access token was refused.") : t("This app needs an access token."))
          CredentialField(label: t("Access token"), value: $token)
        }
        Button(t("Add")) { run { try await add() } }
          .disabled(web == nil || (pending == nil ? endpoint : token).trimmed.isEmpty)
        if let pending {
          Button(t("Cancel")) {
            token = ""
            run {
              if created { _ = try await api.raw("mcp/servers/remove", ["id": pending.id]) }
              self.pending = nil
              endpoint = ""
              try await load()
            }
          }
        }
      }
      if webRequired != nil, let web {
        Section {
          Text(t("Finish MCP authorization in the web app."))
          Link(t("Open web app"), destination: web)
        }
      }
      if servers.isEmpty && web != nil {
        Text(t("Paste an app's MCP URL to give it to your agents."))
      }
      ForEach(servers) { server in
        Section {
          HStack {
            VStack(alignment: .leading) {
              Text(server.name).font(.headline)
              Text(server.host ?? "").foregroundStyle(.secondary)
              if server.oauthStatus == "connected" { Text(t("Connected")) }
              if server.oauthStatus == "reconnect" { Text(t("Reconnect needed")) }
            }
            Spacer()
            Menu {
              if server.endpoint != nil { Button(t("Edit")) { editing = server } }
              if server.oauthStatus != "none" {
                Button(t("Disconnect")) {
                  disconnect = true
                  removal = server
                }
              }
              Button(t("Delete"), role: .destructive) {
                disconnect = false
                removal = server
              }
            } label: {
              Image(systemName: "ellipsis.circle").padding()
            }.accessibilityLabel(server.name)
          }
          if server.oauthStatus == "reconnect" {
            Button(t("Reconnect")) { run { try await connect(server, new: false) } }
          }
          ForEach(bots) { bot in
            Toggle(
              bot.name,
              isOn: Binding(
                get: { links.contains { $0.botId == bot.id && $0.serverId == server.id } },
                set: { value in
                  run {
                    let current = try await api.raw("mcp/assignments/all")
                    _ = try await api.raw(
                      "mcp/assignments/replace",
                      ["id": server.id, "botId": bot.id, "on": String(value), "links": current])
                    try await load()
                  }
                }))
          }
        }.disabled(pending != nil)
      }
    }
    .disabled(busy)
    .navigationTitle(t("Custom apps"))
    .task(id: phase) {
      guard phase == .active, !busy else { return }
      do { try await load() } catch { if !Task.isCancelled { self.error = serviceError(error) } }
    }
    .sheet(item: $editing, onDismiss: { run { try await load() } }) {
      EditApp(api: api, server: $0)
    }
    .alert(item: $removal) { server in
      Alert(
        title: Text(disconnect ? t("Disconnect") : t("Confirm delete")), message: Text(server.name),
        primaryButton: .destructive(Text(disconnect ? t("Disconnect") : t("Delete"))) {
          run {
            _ = try await api.raw(
              disconnect ? "mcp/oauth/disconnect" : "mcp/servers/remove", ["id": server.id])
            try await load()
          }
        }, secondaryButton: .cancel(Text(t("Cancel"))))
    }
  }
  private func run(_ action: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do { try await action() } catch { self.error = serviceError(error) }
    }
  }
  private func load() async throws {
    async let list: [RemoteApp] = api.read("mcp/servers/list")
    async let agents: [Agent] = api.read("bots/list")
    async let assignments: [Assignment] = api.read("mcp/assignments/all")
    let setup: ServiceSetup = try await api.read("integrationSetup/get")
    let result = try await (list, agents, assignments)
    try api.check()
    (servers, bots, links) = result
    if !servers.contains(where: { $0.id == webRequired && $0.oauthStatus != "connected" }) {
      webRequired = nil
    }
    error = nil
    web =
      URL(string: "/app?customize=custom-apps", relativeTo: try serviceURL(setup.web))?.absoluteURL
  }
  private func connect(_ server: RemoteApp, new: Bool, withToken: Bool = false) async throws {
    guard let web,
      let redirect = URL(string: "/mcp/oauth/callback", relativeTo: web)?.absoluteString
    else { throw Failure.invalid }
    let status: String = try await api.read(
      "mcp/oauth/begin", ["id": server.id, "redirect": redirect])
    pending = status == "token_required" ? server : nil
    created = new
    refused = withToken
    endpoint = pending?.endpoint ?? ""
    webRequired = status == "authorization_required" ? server.id : nil
    try await load()
  }
  private func add() async throws {
    if let pending {
      let value = token
      token = ""
      do { _ = try await api.raw("mcp/servers/update", ["id": pending.id], secret: value) } catch {
        throw Failure.server
      }
      try await connect(pending, new: created, withToken: true)
      return
    }
    let address = try appEndpoint(endpoint)
    if let existing = servers.first(where: {
      $0.endpoint.flatMap { try? appEndpoint($0) } == address
    }) {
      try await connect(existing, new: false)
    } else {
      let server: RemoteApp = try await api.read(
        "mcp/servers/create", ["endpoint": address], ids: bots.map(\.id))
      servers.append(server)
      try await connect(server, new: true)
    }
  }
}

private func appEndpoint(_ text: String) throws -> String {
  let input = text.trimmed
  guard var parts = URLComponents(string: input), parts.scheme != nil, parts.fragment == nil else {
    throw Failure.invalid
  }
  _ = try origin(input)
  parts.host = parts.host?.lowercased()
  parts.scheme = parts.scheme?.lowercased()
  if parts.path.isEmpty { parts.path = "/" }
  if parts.port == (parts.scheme == "https" ? 443 : 80) { parts.port = nil }
  guard let address = parts.url?.absoluteString else { throw Failure.invalid }
  return address
}

private struct EditApp: View {
  let api: Services
  let server: RemoteApp
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var endpoint = ""
  @State private var token = ""
  @State private var busy = false
  @State private var failed = false
  var body: some View {
    NavigationStack {
      Form {
        TextField(t("Name"), text: $name)
        TextField(t("App URL"), text: $endpoint).keyboardType(.URL).autocorrectionDisabled()
          .textInputAutocapitalization(.never)
        CredentialField(label: t("Access token"), value: $token)
        if failed { Text(t("Could not connect")).foregroundStyle(Tokens.destructive) }
        Button(t("Save")) {
          busy = true
          Task { [token] in
            self.token = ""
            defer { busy = false }
            do {
              _ = try await api.raw(
                "mcp/servers/update",
                [
                  "id": server.id, "endpoint": try appEndpoint(endpoint), "name": name.trimmed,
                  "slug": server.slug, "description": server.description,
                  "enabled": String(server.enabled), "transport": server.transport,
                ], secret: token)
              dismiss()
            } catch { failed = true }
          }
        }.disabled(name.trimmed.isEmpty || endpoint.trimmed.isEmpty)
        Button(t("Cancel")) { dismiss() }
      }.disabled(busy).navigationTitle(t("Edit"))
        .onAppear {
          name = server.name
          endpoint = server.endpoint ?? ""
        }
    }
  }
}
