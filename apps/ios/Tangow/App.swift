import SwiftUI

@main struct TangowApp: App {
  @Environment(\.scenePhase) private var phase
  @State private var session = Session()
  var body: some Scene {
    WindowGroup {
      if session.unreadable {
        ContentUnavailableView {
          Text("Could not read the local session")
        } actions: {
          Button("Try again.") { session.restore() }
          Button("Sign out", role: .destructive) { Task { await session.logout() } }
        }
        .onChange(of: phase) { _, next in if next == .active { session.restore() } }
      } else if session.needsRemoval {
        ContentUnavailableView {
          Text("Could not clear the local session")
        } actions: {
          Button("Try again.") { Task { await session.logout() } }
        }
      } else if session.signedIn {
        Tabs(session: session).environment(\.faces, session.engine)
      } else {
        SignIn(session: session)
      }
    }
  }
}

struct Tabs: View {
  @Environment(\.scenePhase) private var phase
  let session: Session
  @State private var tab = "home"

  var body: some View {
    TabView(selection: $tab) {
      if let primary = session.primary {
        Tab(value: "primary") {
          // A new primary bot replaces the conversation and what was opened from it.
          NavigationStack { ThreadView(conversation: session.conversation(with: primary)) }
            .id(primary.id)
        } label: {
          Label {
            Text(primary.name)
          } icon: {
            if let portrait = stamp(primary.avatar) { Image(uiImage: portrait) }
          }
        }
      }
      Tab("Home", systemImage: "house", value: "home") { Home(session: session) }
      Tab(value: "search", role: .search) { SearchTab(session: session) }
    }
    .task(id: phase) { await session.poll(active: phase == .active) }
    .onChange(of: session.primary?.id) {
      if tab == "primary" && session.primary == nil { tab = "home" }
    }
  }

  /// The tab bar draws images at their own size and in its own colour, unless told otherwise.
  private func stamp(_ avatar: String) -> UIImage? {
    guard let still = UIImage(named: avatar) ?? UIImage(named: "scout") else { return nil }
    let frame = CGRect(x: 0, y: 0, width: 28, height: 28)
    return UIGraphicsImageRenderer(bounds: frame).image { _ in
      UIBezierPath(ovalIn: frame).addClip()
      still.draw(in: frame)
    }.withRenderingMode(.alwaysOriginal)
  }
}

struct SignIn: View {
  let session: Session
  @State private var server = ""
  @State private var email = ""
  @State private var password = ""
  @FocusState private var focus: Field?
  enum Field { case server, email, password }
  var ready: Bool {
    !session.busy && !server.isEmpty && !email.isEmpty && !password.isEmpty
  }

  func submit() {
    guard ready else { return }
    focus = nil
    Task { await session.login(server: server, email: email, password: password) }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Server", text: $server).keyboardType(.URL).focused($focus, equals: .server)
            .submitLabel(.next).onSubmit { focus = .email }
          TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress)
            .focused($focus, equals: .email).submitLabel(.next).onSubmit { focus = .password }
          SecureField("Password", text: $password).textContentType(.password)
            .focused($focus, equals: .password).submitLabel(.go).onSubmit(submit)
        } footer: {
          if let error = session.error { Text(error).foregroundStyle(Tokens.destructive) }
        }
        Button(action: submit) {
          HStack {
            Spacer()
            if session.busy { ProgressView() } else { Text("Sign in") }
            Spacer()
          }
        }.disabled(!ready)
      }
      .disabled(session.busy)
      .textInputAutocapitalization(.never).autocorrectionDisabled()
      .navigationTitle("Tangow")
    }
  }
}
