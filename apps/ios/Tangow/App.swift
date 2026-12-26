import SwiftUI

@main struct TangowApp: App {
  @Environment(\.scenePhase) private var phase
  @State private var session = Session()
  var body: some Scene {
    WindowGroup {
      Group {
        if session.unreadable {
          ContentUnavailableView {
            Text(t("Could not read the local session"))
          } actions: {
            Button(t("Try again.")) { session.restore() }
            Button(t("Sign out"), role: .destructive) { Task { await session.logout() } }
          }
          .onChange(of: phase) { _, next in if next == .active { session.restore() } }
        } else if session.needsRemoval {
          ContentUnavailableView {
            Text(t("Could not clear the local session"))
          } actions: {
            Button(t("Try again.")) { Task { await session.logout() } }
          }
        } else if session.signedIn {
          Tabs(session: session).environment(\.faces, session.engine)
            .overlay(alignment: .top) {
              if session.selected != nil {
                ComputerProgress(api: Services(session), model: session.computers)
                  .id(session.selected)
                  // Keep the inline navigation bar and Expo's gap clear.
                  .padding(.top, 56 + 8)
              }
            }
        } else {
          SignIn(session: session)
        }
      }
      .environment(\.locale, Language.shared.locale)
      .environment(\.layoutDirection, .leftToRight)
      .toggleStyle(Switch())
      .preferredColorScheme(session.scheme)
    }
  }
}

/// One color for every switch. In dark mode the app's own tint is white, like the thumb.
private struct Switch: ToggleStyle {
  func makeBody(configuration: Configuration) -> some View {
    Toggle(configuration).toggleStyle(.switch).tint(Tokens.success)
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
      Tab(value: Place.turns) {
        TurnFeed(session: session, taps: taps[.turns, default: 0])
          .toolbarVisibility(.hidden, for: .tabBar)
      }
      Tab(value: Place.library) {
        LibraryTab(session: session, taps: taps[.library, default: 0])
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
    .task(id: phase) {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await session.account.load(session)
        do { try await Task.sleep(for: .seconds(300)) } catch { return }
      }
    }
    .task(id: phase) { await session.poll(active: phase == .active) }
    .onChange(of: session.primary?.id) {
      if place == .primary && session.primary == nil { place = .home }
    }
  }

  private var bar: Bar {
    Bar(waiting: session.hasTurns, primary: session.primary, place: $place) {
      taps[place, default: 0] += 1
    }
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
          TextField(t("Server"), text: $server).keyboardType(.URL).focused($focus, equals: .server)
            .submitLabel(.next).onSubmit { focus = .email }
          TextField(t("Email"), text: $email).textContentType(.username).keyboardType(.emailAddress)
            .focused($focus, equals: .email).submitLabel(.next).onSubmit { focus = .password }
          SecureField(t("Password"), text: $password).textContentType(.password)
            .focused($focus, equals: .password).submitLabel(.go).onSubmit(submit)
        } footer: {
          if let error = session.error { Text(error).foregroundStyle(Tokens.destructive) }
        }
        Button(action: submit) {
          HStack {
            Spacer()
            if session.busy { ProgressView() } else { Text(t("Sign in")) }
            Spacer()
          }
        }.disabled(!ready)
      }
      .disabled(session.busy)
      .textInputAutocapitalization(.never).autocorrectionDisabled()
      .navigationTitle(t("Tangow"))
    }
  }
}

struct TurnFeed: View {
  let session: Session
  let taps: Int
  @State private var path: [WaitingItem] = []
  @State private var position = ScrollPosition(edge: .top)
  @Environment(\.dynamicTypeSize) private var size
  @State private var secrets: [String: String] = [:]
  @Environment(\.bar) private var bar
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 20) {
          Text(t("Your turn")).font(.largeTitle).accessibilityAddTraits(.isHeader)
            .padding(.top, 12)
          ForEach(session.turns) { item in
            VStack(alignment: .leading, spacing: 8) {
              Button {
                if let space = item.chat.spaceId { session.select(space) }
                path.append(item)
              } label: {
                HStack(spacing: 8) {
                  Portrait(character: item.avatar, status: "", working: false, size: 20)
                  let time = threadTime(item.time, now: .now, calendar: .current)
                  if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 4) {
                      Text(item.sender)
                      HStack {
                        if session.pages.count > 1 { Text(item.space).lineLimit(1) }
                        Spacer(minLength: 0)
                        if let time { Text(time).fixedSize() }
                      }.foregroundStyle(Tokens.mutedForeground)
                    }
                  } else {
                    Text(item.sender).lineLimit(1)
                    if session.pages.count > 1 {
                      Text("· " + item.space).lineLimit(1).layoutPriority(1)
                        .foregroundStyle(Tokens.mutedForeground)
                    }
                    Spacer(minLength: 0)
                    if let time { Text(time).fixedSize().foregroundStyle(Tokens.mutedForeground) }
                  }
                  Image(systemName: "chevron.right").foregroundStyle(Tokens.mutedForeground)
                }.font(.caption).contentShape(Rectangle())
              }.buttonStyle(.plain)
                .accessibilityLabel(t("Open the conversation with {name}", ["name": item.sender]))
                .accessibilityValue(item.space)
              content(item)
            }
            .transition(
              reduced ? .identity : .opacity.combined(with: .scale(scale: 0.9, anchor: .top)))
          }
        }.padding(.horizontal).padding(.bottom, bar)
          .animation(reduced ? nil : Tokens.slide, value: session.receipts.keys.sorted())
          .animation(reduced ? nil : Tokens.slide, value: session.turns.map(\.id))
      }
      .overlay {
        if session.turns.isEmpty {
          if let error = session.error {
            Text(error)
          } else if !session.pages.isEmpty {
            VStack(spacing: 12) {
              Image(systemName: "tray").font(.system(size: 32))
              Text(t("Nothing on your plate."))
            }
            .foregroundStyle(Tokens.mutedForeground).padding(.bottom, 104)
          }
        }
      }
      .scrollPosition($position)
      .onDisappear { secrets = [:] }
      .onChange(of: session.turns.map(\.id)) { _, ids in
        secrets = secrets.filter { ids.contains($0.key) }
      }
      .onChange(of: session.receipts.keys.sorted()) { _, ids in
        for id in ids { secrets[id] = nil }
      }
      .scrollDismissesKeyboard(.interactively)
      .refreshable { await session.refresh(again: true) }
      .onChange(of: taps) {
        if path.isEmpty { position.scrollTo(edge: .top) } else { path = [] }
      }
      .toolbar(.hidden, for: .navigationBar)
      .onAmbient(header: true)
      .navigationDestination(for: WaitingItem.self) { item in
        ThreadView(conversation: session.conversation(with: item.chat), entry: item.entryId)
      }
    }
  }

  @ViewBuilder private func content(_ item: WaitingItem) -> some View {
    let talk = session.conversation(with: item.chat)
    if let receipt = session.receipts[item.id] {
      if let line = receipt.line {
        Label(line, systemImage: "checkmark").font(.footnote).foregroundStyle(
          Tokens.mutedForeground)
        if let bubble = receipt.bubble, !bubble.isEmpty {
          Text(bubble).foregroundStyle(Tokens.chatUserForeground)
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(Tokens.chatUser, in: .rect(cornerRadius: 20))
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
      } else {
        PromptView(card: Decision(receipt, row: item.id, in: talk))
      }
    } else if let card = talk.card(item) {
      PromptView(
        card: card,
        protectedValue: Binding(get: { secrets[item.id] ?? "" }, set: { secrets[item.id] = $0 }))
    } else {
      Text(t("Open Tangow to see this"))
    }
  }
}
