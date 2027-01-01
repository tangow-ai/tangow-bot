import SwiftUI

struct Catalog: Decodable {
  struct Account: Decodable, Identifiable {
    let id, name: String
    let pending: Bool
  }
  struct App: Decodable, Identifiable {
    let name, provider, connectorId, displayName: String
    let accounts: [Account]
    let connected: Bool
    var id: String { connectorId + ":" + provider }
    var connector: Connector {
      Connector(connectorId: connectorId, provider: provider, name: displayName, botId: nil)
    }
  }
  struct Tile: Decodable, Identifiable {
    let id, label: String
    let app: App?
  }
  let empty, more: Bool
  let featured: [Tile]
  let installed, results: [App]
}

@MainActor @Observable private final class Directory {
  let api: Services
  var catalog: Catalog?
  var setup: ServiceSetup?
  var setupFailed = false
  func loadSetup() async {
    do {
      setup = try await api.read("integrationSetup/get")
      setupFailed = false
    } catch { if !Task.isCancelled { setupFailed = true } }
  }
  var query = "" { didSet { pages = 1 } }
  var pages = 1
  var error: String?
  var loading = false
  private var items = ""
  private var rows = ""
  init(_ session: Session) { api = Services(session) }
  func load() async {
    loading = true
    defer { loading = false }
    error = nil
    do {
      let list = try await api.raw("connections/catalog")
      do { rows = try await api.raw("connections/list") } catch {
        rows = #"{"json":[]}"#
        self.error = serviceError(error)
      }
      try api.check()
      items = list
      await filter()
    } catch { if !Task.isCancelled { self.error = t("Could not load integrations") } }
  }
  func filter() async {
    guard !items.isEmpty else { return }
    do {
      let result = try await api.session.engine?.catalog(items, rows, query: query, pages: pages)
      try api.check()
      catalog = result
    } catch { if !Task.isCancelled { self.error = t("Could not load integrations") } }
  }
}

struct Integrations: View {
  @State private var directory: Directory
  @State private var attempt = Authorization()
  @State private var expanded = false
  @Environment(\.dynamicTypeSize) private var size
  let owner: Bool
  init(session: Session, owner: Bool) {
    _directory = State(initialValue: Directory(session))
    self.owner = owner
  }
  var body: some View {
    @Bindable var directory = directory
    List {
      if directory.loading { ProgressView(t("Loading…")) }
      if let error = directory.error {
        Text(error).foregroundStyle(Tokens.destructive)
        Button(t("Try again.")) { Task { await directory.load() } }
      }
      if owner && directory.setupFailed {
        Button(t("Try again.")) { Task { await directory.loadSetup() } }
          .accessibilityLabel(t("Could not load integrations"))
      }
      if let setup = directory.setup, owner && setup.canConfigure {
        NavigationLink(t("Server integrations")) { SetupForm(api: directory.api, setup: setup) }
      }
      if let catalog = directory.catalog {
        Button {
          expanded.toggle()
        } label: {
          HStack {
            Text(t("Installed integrations")).foregroundStyle(Tokens.foreground)
            Spacer()
            Image(systemName: expanded ? "chevron.down" : "chevron.forward")
              .font(.footnote.bold()).foregroundStyle(Color(uiColor: .tertiaryLabel))
              .accessibilityHidden(true)
          }
        }.accessibilityValue(expanded ? t("Expanded") : t("Collapsed"))
        if expanded {
          if catalog.installed.isEmpty { Text(t("No integrations installed yet.")) }
          ForEach(catalog.installed) { tile($0, $0.name) }
        }
        if catalog.empty { Text(t("Configure a plugin catalog on the server to connect apps.")) }
        if !catalog.featured.isEmpty {
          Section(t("Featured")) {
            ForEach(catalog.featured) { entry in
              if let app = entry.app {
                tile(app, entry.label)
              } else {
                brand(entry.label, missing: true).foregroundStyle(.secondary)
              }
            }
          }
        }
        if !catalog.results.isEmpty {
          Section(t("All integrations")) {
            ForEach(catalog.results) { tile($0, $0.name) }
            if catalog.more { Button(t("Show more")) { directory.pages += 1 } }
          }
        } else if !catalog.empty && catalog.featured.isEmpty {
          Text(t("No apps match your search."))
        }
      }
    }
    .contentMargins(.top, 0, for: .scrollContent)
    .tint(Tokens.primary)
    .navigationTitle(t("Integrations"))
    .onChange(of: directory.error) {
      if let error = directory.error { AccessibilityNotification.Announcement(error).post() }
    }
    .searchable(
      text: $directory.query, placement: .navigationBarDrawer(displayMode: .always),
      prompt: t("Search apps")
    )
    .safeAreaInset(edge: .bottom) {
      if attempt.busy || attempt.error != nil {
        AuthorizationState(attempt: attempt) { Task { await directory.load() } }
          .padding(.horizontal).background(.bar)
      }
    }
    .onDisappear { attempt.cancel() }
    .refreshable { await directory.load() }
    .task(id: owner) {
      async let catalog: Void = self.directory.load()
      if owner { await directory.loadSetup() }
      await catalog
    }
    .task(id: directory.query) { await directory.filter() }
    .task(id: directory.pages) { await directory.filter() }
  }
  @ViewBuilder private func tile(_ app: Catalog.App, _ label: String) -> some View {
    if app.connected || !app.accounts.isEmpty {
      NavigationLink {
        IntegrationDetail(directory: directory, original: app)
      } label: {
        layout {
          brand(label)
          Spacer()
          Text(app.connected ? t("Added") : t("Connection pending")).foregroundStyle(.secondary)
        }
      }
    } else {
      Button {
        attempt.begin(directory.api, app.connector) { await directory.load() }
      } label: {
        layout {
          brand(label)
          Spacer()
          Text(t("Add")).fontWeight(.semibold).foregroundStyle(Tokens.primary)
        }
      }.foregroundStyle(Tokens.foreground).disabled(attempt.connecting(app.connector))
        .accessibilityLabel(t("Add {name}", ["name": label]))
    }
  }
  private var layout: AnyLayout {
    size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
  }
  private func brand(_ label: String, missing: Bool = false) -> some View {
    HStack {
      Text(label.prefix(1).uppercased()).font(.headline).minimumScaleFactor(0.4)
        .frame(width: Tokens.capsule, height: Tokens.capsule).background(Tokens.muted, in: Circle())
        .accessibilityHidden(true)
      VStack(alignment: .leading) {
        Text(label)
        if missing { Text(t("Not in the plugin catalog")).font(.footnote) }
      }
    }
  }
}

private struct IntegrationDetail: View {
  struct Tool: Decodable { let name, description: String }
  let directory: Directory
  let original: Catalog.App
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var size
  @State private var attempt = Authorization()
  @State private var tools: [Tool]?
  @State private var open = true
  @State private var labels = [String: String]()
  @State private var removal: Catalog.Account?
  @State private var confirm = false
  @State private var busy = false
  private var app: Catalog.App {
    directory.catalog?.installed.first { $0.id == original.id } ?? original
  }
  var body: some View {
    Form {
      Section(t("Accounts")) {
        ForEach(app.accounts) { row in
          let layout =
            size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
          layout {
            VStack(alignment: .leading) {
              TextField(
                t("Account label"),
                text: Binding(get: { labels[row.id] ?? row.name }, set: { labels[row.id] = $0 })
              )
              .onSubmit { rename(row) }
              if row.pending {
                Button(t("Connection pending")) { connect(row.id) }.buttonStyle(.borderless)
              }
            }
            HStack {
              if labels[row.id] != nil { Button(t("Save")) { rename(row) } }
              Button(t("Remove"), role: .destructive) {
                removal = row
                confirm = true
              }
              .tint(Tokens.destructive)
              .accessibilityLabel(t("Remove {name}", ["name": row.name]))
            }.buttonStyle(.bordered).fixedSize(
              horizontal: !size.isAccessibilitySize, vertical: true)
          }
          .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        }
        Button(t("Add another")) { connect(nil) }.accessibilityLabel(
          t("Add another {name}", ["name": app.name]))
      }
      Section {
        DisclosureGroup(
          tools.map { $0.count == 1 ? t("1 tool") : t("{count} tools", ["count": $0.count]) }
            ?? t("Tools"), isExpanded: $open
        ) {
          if let tools {
            if tools.isEmpty { Text(t("No tools available.")) }
            ForEach(tools.indices, id: \.self) { i in
              VStack(alignment: .leading) {
                Text(tools[i].name)
                Text(tools[i].description).font(.footnote).foregroundStyle(.secondary)
              }
            }
          } else {
            ProgressView(t("Loading tools…"))
          }
        }
      }
      Button(t("Uninstall"), role: .destructive) {
        removal = nil
        confirm = true
      }
    }
    .disabled(busy || attempt.busy)
    .safeAreaInset(edge: .bottom) {
      if attempt.busy || attempt.error != nil {
        AuthorizationState(attempt: attempt) { Task { await directory.load() } }
          .padding(.horizontal).background(.bar)
      }
    }
    .onDisappear { attempt.cancel() }
    .tint(Tokens.primary)
    .navigationTitle(app.name)
    .task { await loadTools() }
    .confirmationDialog(removal?.name ?? app.name, isPresented: $confirm, titleVisibility: .visible)
    {
      Button(removal == nil ? t("Uninstall") : t("Remove"), role: .destructive) { revoke() }
      Button(t("Cancel"), role: .cancel) {}
    }
  }
  func loadTools() async {
    tools = nil
    tools = (try? await directory.api.read("connections/tools", app.connector.values)) ?? []
  }
  func connect(_ pending: String?) {
    attempt.begin(directory.api, app.connector, pending: pending) {
      await directory.load()
      await loadTools()
    }
  }
  func rename(_ row: Catalog.Account) {
    guard !busy, let name = labels[row.id]?.trimmingCharacters(in: .whitespacesAndNewlines),
      !name.isEmpty, name != row.name
    else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        _ = try await directory.api.raw("connections/rename", ["id": row.id, "name": name])
        labels[row.id] = nil
        await directory.load()
      } catch { attempt.error = serviceError(error) }
    }
  }
  func revoke() {
    let matches = removal.map { [$0] } ?? app.accounts
    let close = matches.count == app.accounts.count
    busy = true
    Task {
      defer { busy = false }
      do {
        for row in matches { _ = try await directory.api.raw("connections/revoke", ["id": row.id]) }
        await directory.load()
        if close {
          dismiss()
        } else {
          await loadTools()
        }
      } catch {
        attempt.error = serviceError(error)
        await directory.load()
      }
    }
  }
}
