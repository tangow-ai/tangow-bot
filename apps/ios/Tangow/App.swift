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
  @State private var place = Place.home
  @State private var taps: [Place: Int] = [:]
  @State private var room: CGFloat = 0
  @State private var settings = false

  var body: some View {
    TabView(selection: $place) {
      if let primary = session.primary {
        Tab(value: Place.primary) {
          // A new primary bot replaces the conversation and what was opened from it.
          NavigationStack { ThreadView(conversation: session.conversation(with: primary)) }
            .id(primary.id).toolbarVisibility(.hidden, for: .tabBar)
        }
      }
      Tab(value: Place.home) {
        Home(session: session, taps: taps[.home, default: 0], settings: $settings) { bar }
          .toolbarVisibility(.hidden, for: .tabBar)
      }
      Tab(value: Place.search) {
        SearchTab(session: session, taps: taps[.search, default: 0])
          .toolbarVisibility(.hidden, for: .tabBar)
      }
    }
    .environment(\.bar, room)
    // Measured from behind: around the tabs, a reader keeps the composer from rising with the
    // keyboard on iOS 27.
    .background {
      Color.clear.ignoresSafeArea(.keyboard).onGeometryChange(for: CGFloat.self) {
        Bar.height(over: $0.safeAreaInsets.bottom)
      } action: {
        room = $0
      }
    }
    .overlay { if !settings { bar } }
    .task(id: phase) { await session.poll(active: phase == .active) }
    .onChange(of: session.primary?.id) {
      if place == .primary && session.primary == nil { place = .home }
    }
  }

  private var bar: Bar {
    Bar(primary: session.primary, place: $place) { taps[place, default: 0] += 1 }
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
