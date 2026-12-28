import SwiftUI

struct Settings: View {
  @State private var model: SettingsModel
  @Environment(\.dynamicTypeSize) private var size

  let open: (MemoryRecord.Source) -> Void
  init(session: Session, open: @escaping (MemoryRecord.Source) -> Void) {
    _model = State(initialValue: SettingsModel(session))
    self.open = open
  }

  var body: some View {
    @Bindable var session = model.session
    let language = Language.shared
    Form {
      Section {
        if let profile = model.profile {
          let layout =
            size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
          NavigationLink {
            ProfilePage(session: session, profile: profile, account: session.account)
          } label: {
            layout {
              if let photo = session.account.photo {
                Image(uiImage: photo).resizable().scaledToFill().frame(width: 50, height: 50).clipShape(Circle())
              } else {
                Text(profile.initials).font(.headline).padding().background(
                  Tokens.background, in: Circle()
                ).accessibilityHidden(true)
              }
              VStack(alignment: .leading) {
                Text(profile.displayName).font(.headline)
                if let email = profile.email {
                  Text(email).lineLimit(size.isAccessibilitySize ? nil : 1).truncationMode(.middle)
                    .accessibilityLabel(email).foregroundStyle(.secondary)
                }
              }
            }
          }
        }
        ServerButton(session: session)
      }
      Section {
        NavigationLink(t("Connections")) { Models(session: session, connections: true) }
        NavigationLink(t("Memory")) { PersonalMemory(session: session, open: open) }
        Picker(t("Language"), selection: Binding(get: { language.code }, set: { code in
          Task { await session.choose(code) }
        })) {
          ForEach(language.choices, id: \.self) { code in Text(language.label(code)).tag(code) }
          if !language.choices.contains(language.code) {
            Text(language.label(language.code)).tag(language.code)
          }
        }.disabled(session.changingLanguage)
        Picker(t("Appearance"), selection: $session.appearance) {
          Text(t("System")).tag("system")
          Text(t("Light")).tag("light")
          Text(t("Dark")).tag("dark")
        }
      }
      Section {
        if model.loading { ProgressView(t("Loading…")) }
        if model.failed && !model.loading {
          VStack(alignment: .leading) {
            Text(t("Could not load settings")).foregroundStyle(Tokens.destructive)
            Button(t("Try again.")) { Task { await model.load() } }
          }
        }
      }
      Section {
        if let page = session.pages.first(where: { $0.id == session.selected }) {
          SpaceSettings(session: session, page: page)
        }
        NavigationLink(t("Models")) { Models(session: session) }
        NavigationLink(t("Voice")) { VoiceSettings(session: session) }
        NavigationLink {
          ComputerSettings(api: Services(session), model: session.computers)
        } label: {
          LabeledContent(t("Computer")) {
            if session.computers.rows?.contains(where: \.available) == true {
              Text(t("Update available"))
            }
          }
        }
        NavigationLink(t("Integrations")) {
          Integrations(session: session, owner: model.profile?.isDeploymentOwner == true)
        }
        NavigationLink(t("Custom apps")) { CustomApps(session: session) }
        NavigationLink(t("Skills")) { Skills(api: Services(session)) }
        NavigationLink(t("Usage")) { Usage(api: Services(session)) }
      }
      if let review = model.review {
        Section(t("Action confirmations")) {
          Toggle(
            isOn: Binding(
              get: { review.enabled }, set: { enabled in Task { await model.save(enabled) } })
          ) {
            VStack(alignment: .leading) {
              Text(t("Auto-review bot actions"))
              Text(
                review.enabled && !review.checkerAvailable
                  ? t("Add a model in Settings to use this.")
                  : t("You'll be asked to confirm actions flagged as dangerous.")
              ).font(.footnote).foregroundStyle(.secondary)
            }
          }.disabled(model.busy)
          if model.hint {
            Text(t("Improve accuracy by setting up a decision model.")).font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
      }
      archive(t("Archived bots"), model.bots)
      archive(t("Archived channels"), model.groups)
      Section {
        Button(t("Sign out"), role: .destructive) { Task { await model.session.logout() } }
      } footer: {
        if let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
          let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String {
          Text(verbatim: "\(version) (\(build))").frame(maxWidth: .infinity)
        }
      }
    }
    .scrollContentBackground(.hidden).background { Ambient() }
    .navigationTitle(t("Settings"))
    .navigationBarTitleDisplayMode(.inline)
    .task { await model.load() }
    .task { await session.computers.load(Services(session)) }
    .alert(item: $model.issue) { issue in Alert(title: Text(issue.id), message: Text(issue.message))
    }
    .alert(
      model.confirmation.map { $0.bot ? t("Delete {name}?", ["name": $0.name]) : $0.name } ?? "",
      isPresented: Binding(
        get: { model.confirmation != nil }, set: { if !$0 { model.confirmation = nil } }),
      presenting: model.confirmation
    ) { item in
      if item.bot {
        Button(t("Keep memories")) { model.submit(false) }
        Button(t("Delete memories too"), role: .destructive) { model.submit(true) }
      } else {
        Button(item.leave ? t("Leave channel") : t("Delete"), role: .destructive) { model.submit(false) }
      }
      Button(t("Cancel"), role: .cancel) {}
    } message: { item in
      if item.bot {
        Text(
          t("Its conversation, files, and routines will be permanently deleted. What should happen to its memories?")
        )
      } else if !item.leave {
        Text(t("Delete this channel? Bots and their solo threads are kept."))
      }
    }
  }

  @ViewBuilder private func archive(_ title: String, _ items: [Archived]) -> some View {
    if !items.isEmpty {
      Section(title) {
        ForEach(items) { item in
          ViewThatFits(in: .horizontal) {
            HStack {
              Text(item.name).fixedSize()
              Spacer()
              actions(item).fixedSize()
            }
            VStack(alignment: .leading) {
              Text(item.name)
              actions(item)
            }
          }
        }
      }.buttonStyle(.borderless).disabled(model.busy)
    }
  }

  private func actions(_ item: Archived) -> some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
    return layout {
      if !item.leave {
        Button(t("Restore")) { Task { await model.change(item) } }.accessibilityLabel(
          t("Restore {name}", ["name": item.name]))
      }
      Button(item.leave ? t("Leave") : t("Delete"), role: .destructive) { model.confirmation = item }
        .accessibilityLabel(item.leave ? t("Leave {name}", ["name": item.name]) : t("Delete {name}", ["name": item.name]))
    }
  }
}
