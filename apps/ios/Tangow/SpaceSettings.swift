import SwiftUI

@MainActor @Observable final class SpaceEdit {
  var name = ""
  var saving = false
  var error: String?
  func save(_ api: Services, _ page: SpacePage) async {
    let value = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !saving, page.canRename, !value.isEmpty, value != page.name else { return }
    saving = true
    defer { saving = false }
    do {
      _ = try await api.raw("spaces/rename", ["id": page.id, "name": value])
      error = nil
      Task { await api.session.refresh(again: true) }
    } catch {
      self.error = settingsFailure(error, t("Could not rename space"))
    }
  }
}

struct SpaceSettings: View {
  let session: Session
  let page: SpacePage
  @State private var editing = false
  var body: some View {
    let edit = session.spaceEdits[page.id] ?? SpaceEdit()
    let api = Services(session)
    if session.pages.count > 1 || page.canRename {
      Menu {
        if session.pages.count > 1 {
          Picker(t("Switch space"), selection: Binding(get: { page.id }, set: session.select)) {
            ForEach(session.pages) { Text($0.name).tag($0.id) }
          }.pickerStyle(.inline)
        }
        if page.canRename {
          Button(t("Rename space…"), systemImage: "pencil") {
            begin(edit)
          }
        }
      } label: {
        HStack {
          Text(page.name).foregroundStyle(Tokens.foreground).bold()
          Spacer()
          Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(.secondary)
        }.frame(minHeight: 44).contentShape(Rectangle())
      }
      .tint(Tokens.primary)
      .accessibilityIdentifier("space.menu")
      .disabled(edit.saving)
      .alert(t("Rename space"), isPresented: $editing) {
        TextField(
          t("Space"),
          text: Binding(
            get: { edit.name },
            set: { value in
              edit.name = String(decoding: value.utf16.prefix(60), as: UTF16.self)
            }))
        Button(t("Cancel"), role: .cancel) { edit.error = nil }
        Button(t("Save")) { Task { await edit.save(api, page) } }
      }
      if let error = edit.error {
        Text(error).foregroundStyle(Tokens.destructive)
        Button(t("Try again.")) { begin(edit) }.disabled(edit.saving)
      }
    } else {
      Text(page.name).bold()
    }
  }

  private func begin(_ edit: SpaceEdit) {
    session.spaceEdits[page.id] = edit
    if edit.error == nil { edit.name = page.name }
    editing = true
  }
}
