import SwiftUI

struct ServerButton: View {
  let session: Session
  @State private var showing = false

  var body: some View {
    Button { showing = true } label: {
      if session.signedIn {
        LabeledContent(t("Server")) {
          HStack {
            Text(session.server).truncationMode(.middle)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
          }
        }
      } else {
        Text(t("Server")).frame(minWidth: 44, minHeight: 44)
      }
    }
    .accessibilityLabel(t("Server"))
    .accessibilityValue(session.server)
    .tint(Tokens.primary)
    .sheet(isPresented: $showing) { ServerSheet(session: session) }
  }
}

private struct ServerSheet: View {
  let session: Session
  @Environment(\.dismiss) private var dismiss
  @State private var address: String
  @State private var enabled: Bool
  @State private var client: String
  @State private var secret = ""
  @State private var check: Task<Void, Never>?
  private var checking: Bool { check != nil }
  @State private var error: String?
  @FocusState private var focused: Bool

  init(session: Session) {
    self.session = session
    _address = State(initialValue: session.server)
    let access = session.endpoint?.access
    _enabled = State(initialValue: access != nil)
    _client = State(initialValue: access?.clientId ?? "")
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField(t("Server URL"), text: $address)
            .keyboardType(.URL).focused($focused).submitLabel(.go).onSubmit { save() }
          Toggle(t("Cloudflare Access protected"), isOn: $enabled)
        } header: {
          Text(t("Point this app at your self-hosted Tangow origin, the same HTTPS URL you open in a browser."))
            .textCase(nil)
        }
        if enabled {
          Section {
            TextField(t("Client ID"), text: $client).submitLabel(.done)
            SecureField(keeping ? t("Client secret (saved)") : t("Client secret"), text: $secret)
              .submitLabel(.done)
          } header: {
            Text(t("Enter the service token this server’s Access policy allows.")).textCase(nil)
          }
        }
        if let error { Text(error).foregroundStyle(Tokens.destructive) }
        if !session.signedIn, !session.server.isEmpty || !address.isEmpty {
          Button(t("Use default server")) { save(reset: true) }
        }
      }
      .disabled(checking)
      .onChange(of: address) { secret = ""; error = nil }
      .onChange(of: enabled) { secret = ""; error = nil }
      .onChange(of: client) { error = nil }
      .onChange(of: secret) { error = nil }
      .textInputAutocapitalization(.never).autocorrectionDisabled()
      .navigationTitle(t("Server")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(t("Cancel")) { check?.cancel(); dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(checking ? t("Checking…") : t("Save")) { save() }.disabled(checking)
        }
      }
    }
    .interactiveDismissDisabled(checking)
    .tint(Tokens.primary)
  }

  private var keeping: Bool {
    address == session.server && session.endpoint?.access?.clientId == client
  }

  private func save(reset: Bool = false) {
    guard !checking else { return }
    focused = false
    error = nil
    check = Task {
      defer { check = nil }
      do {
        try await session.chooseServer(address, id: enabled ? client : "", secret: enabled ? secret : "", reset: reset)
        secret = ""
        dismiss()
      } catch Failure.rejected(let message) { self.error = message }
      catch { self.error = t("Could not save the server URL") }
    }
  }
}
