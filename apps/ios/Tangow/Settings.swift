import SwiftUI

struct Settings: View {
  @State private var model: SettingsModel
  @Environment(\.dynamicTypeSize) private var size

  init(session: Session) { _model = State(initialValue: SettingsModel(session)) }

  var body: some View {
    Form {
      Section {
        if let profile = model.profile {
          let layout =
            size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
          layout {
            Text(profile.initials).font(.headline).padding().background(
              Tokens.background, in: Circle()
            ).accessibilityHidden(true)
            VStack(alignment: .leading) {
              Text(profile.displayName).font(.headline)
              if let email = profile.email {
                Text(email).lineLimit(size.isAccessibilitySize ? nil : 1).truncationMode(.middle)
                  .accessibilityLabel(email).foregroundStyle(.secondary)
              }
            }
          }
        }
        LabeledContent("Server") { Text(model.session.server).textSelection(.enabled) }
      }
      Section {
        if model.loading { ProgressView("Loading…") }
        if model.failed && !model.loading {
          VStack(alignment: .leading) {
            Text("Could not load settings").foregroundStyle(Tokens.destructive)
            Button("Try again.") { Task { await model.load() } }
          }
        }
      }
      if let review = model.review {
        Section("Action confirmations") {
          Toggle(
            isOn: Binding(
              get: { review.enabled }, set: { enabled in Task { await model.save(enabled) } })
          ) {
            VStack(alignment: .leading) {
              Text("Auto-review bot actions")
              Text(
                review.enabled && !review.checkerAvailable
                  ? "Add a model in Tangow to use this."
                  : "You'll be asked to confirm actions flagged as dangerous."
              ).font(.footnote).foregroundStyle(.secondary)
            }
          }.disabled(model.busy)
          if model.hint {
            Text("Improve accuracy by setting up a decision model.").font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
      }
      archive("Archived bots", model.bots)
      archive("Archived groups", model.groups)
      Section { Button("Sign out", role: .destructive) { Task { await model.session.logout() } } }
    }
    .scrollContentBackground(.hidden).background { Ambient() }
    .navigationTitle("Settings")
    .navigationBarTitleDisplayMode(.inline)
    .task { await model.load() }
    .alert(item: $model.issue) { issue in Alert(title: Text(issue.id), message: Text(issue.message))
    }
    .alert(
      model.confirmation.map { $0.bot ? "Delete \($0.name)?" : $0.name } ?? "",
      isPresented: Binding(
        get: { model.confirmation != nil }, set: { if !$0 { model.confirmation = nil } }),
      presenting: model.confirmation
    ) { item in
      if item.bot {
        Button("Keep memories") { model.submit(false) }
        Button("Delete memories too", role: .destructive) { model.submit(true) }
      } else {
        Button(item.leave ? "Leave group" : "Delete", role: .destructive) { model.submit(false) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { item in
      if item.bot {
        Text(
          "Its conversation, files, and routines will be permanently deleted. What should happen to its memories?"
        )
      } else if !item.leave {
        Text("Delete this group? Bots and their solo threads are kept.")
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
        Button("Restore") { Task { await model.change(item) } }.accessibilityLabel(
          "Restore \(item.name)")
      }
      Button(item.leave ? "Leave" : "Delete", role: .destructive) { model.confirmation = item }
        .accessibilityLabel("\(item.leave ? "Leave" : "Delete") \(item.name)")
    }
  }
}
