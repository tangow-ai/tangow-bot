import SwiftUI

struct OrganizePage: View {
  let session: Session
  let space: String
  @State private var route = FilingRoute()
  @Environment(\.dismiss) private var dismiss
  @State private var preview: [FilingRow]?

  var body: some View {
    List {
      if let page = session.pages.first(where: { $0.id == space }) {
        let rows = preview ?? page.layout
        ForEach(rows) { row in
          HStack {
            VStack(alignment: .leading) {
              if let chat = row.chat {
                HStack {
                  Mark(chat: chat)
                  Text(row.name).lineLimit(1)
                  Spacer()
                  if chat.shared != true && chat.pinned != true {
                    Menu {
                      FilingMenu(session: session, page: page, chat: chat, route: route)
                    } label: {
                      Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
                    }.accessibilityLabel(t("Move {name}", ["name": row.name]))
                  }
                }
              } else {
                heading(row, page: page)
              }
              FilingFailure(session: session, space: space, row: row.id)
              if row.zone == "bots" { FilingFailure(session: session, space: space, row: "direct") }
            }
            if movable(row, page) {
              Image(systemName: "line.3.horizontal").foregroundStyle(Tokens.mutedForeground)
                .accessibilityHidden(true)
            }
          }
        }.onMove { from, to in
          guard preview == nil, let index = from.first, movable(rows[index], page) else { return }
          var moved = rows
          moved.move(fromOffsets: from, toOffset: to)
          preview = moved
          drop(rows, index, to)
        }
        Button(t("New section"), systemImage: "plus.circle") {
          route.draft = session.filing.editor(space)
        }
      }
    }

    .navigationTitle(t("Organize"))
    .tint(Tokens.primary)
    .aboveBar()
    .sheet(item: $route.draft) { SectionEditor(session: session, draft: $0) }
    .onChange(of: session.selected, initial: true) { if session.selected != space { dismiss() } }
    .refreshable { await session.refresh(again: true) }
  }

  func movable(_ row: FilingRow, _ page: SpacePage) -> Bool {
    if let chat = row.chat { return chat.shared != true && chat.pinned != true }
    return row.sectionId != nil || (row.zone == "bots" && page.hidden != nil)
  }

  func drop(_ rows: [FilingRow], _ from: Int, _ to: Int) {
    Task {
      guard let fields = try? await session.engine?.drop(rows, from: from, to: to) else {
        preview = nil
        return
      }
      await session.filing.submit(fields, space: space, session: session) { preview = nil }
    }
  }

  @ViewBuilder func heading(_ row: FilingRow, page: SpacePage) -> some View {
    let rows = page.layout
    let headings = rows.indices.filter { rows[$0].chat == nil && movable(rows[$0], page) }
    HStack {
      if let icon = row.icon {
        Image(uiImage: UIImage(named: icon + ".webp") ?? UIImage()).resizable().scaledToFit().frame(
          width: 26, height: 26)
      }
      if let id = row.sectionId {
        Button {
          route.draft = session.filing.editor(space, section: id)
        } label: {
          Text(row.name).lineLimit(1).bold().foregroundStyle(Tokens.foreground)
        }.buttonStyle(.borderless)
      } else {
        Text(row.name).lineLimit(1).bold()
      }
      Spacer()
      if row.zone == "bots", let hidden = page.hidden {
        Toggle(
          t("Direct messages"),
          isOn: Binding(
            get: { !hidden },
            set: { shown in
              Task {
                await session.filing.submit(
                  ["hidden": String(!shown)], space: space, session: session)
              }
            })
        ).labelsHidden().fixedSize()
      }
      if let index = headings.firstIndex(where: { rows[$0].id == row.id }), headings.count > 1 {
        Menu {
          if index > 0 {
            Button(t("Move up"), systemImage: "arrow.up") {
              drop(rows, headings[index], headings[index - 1])
            }
          }
          if index + 1 < headings.count {
            Button(t("Move down"), systemImage: "arrow.down") {
              drop(rows, headings[index], headings[index + 1] + 1)
            }
          }
        } label: {
          Image(systemName: "arrow.up.arrow.down").frame(width: 44, height: 44)
        }
        .accessibilityLabel(t("Move {name}", ["name": row.name]))
      }
    }.frame(minHeight: 44)
  }
}

struct SectionEditor: View {
  let session: Session
  @Bindable var draft: SectionDraft
  @State private var deleting = false
  @Environment(\.dismiss) private var dismiss
  @FocusState private var focused: Bool
  var exists: Bool {
    guard session.selected == draft.space,
      let page = session.pages.first(where: { $0.id == draft.space })
    else { return false }
    if let chat = draft.chat { return session.roster[chat.id]?.spaceId == draft.space }
    return draft.section == nil || page.named.contains { $0.id == draft.section }
  }

  func save(remove: Bool = false) {
    Task { if await draft.save(session, remove: remove) { dismiss() } }
  }

  var body: some View {
    NavigationStack {
      Form {
        if !draft.loaded && draft.error == nil { ProgressView() }
        if draft.loaded {
          TextField(
            t("Section name"),
            text: Binding(
              get: { draft.name },
              set: {
                draft.name = limited($0, old: draft.name, limit: 60)
              })
          ).focused($focused).submitLabel(.done).onSubmit { focused = false }
          Section(t("Object")) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4)) {
              ForEach(draft.icons, id: \.self) { icon in
                Button {
                  draft.icon = icon
                } label: {
                  Image(uiImage: UIImage(named: icon + ".webp") ?? UIImage()).resizable()
                    .scaledToFit().frame(width: 44, height: 44)
                    .padding(6).background(
                      draft.icon == icon ? Tokens.pressed : .clear, in: .circle)
                }.buttonStyle(.plain).accessibilityLabel(label(icon))
                  .accessibilityAddTraits(draft.icon == icon ? .isSelected : [])
              }
            }
          }
          if draft.section != nil {
            Button(t("Delete section"), role: .destructive) { deleting = true }
          }
        }
        if let failure = draft.error {
          Text(failure).foregroundStyle(Tokens.destructive)
          Button(t("Retry")) {
            if draft.failedDelete {
              deleting = true
            } else if draft.loaded {
              save()
            } else {
              Task { await draft.load(session) }
            }
          }.disabled(!draft.failedDelete && draft.loaded && !draft.valid)
        }
      }
      .disabled(draft.busy)
      .navigationTitle(draft.section == nil ? t("New section") : t("Section"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(t("Cancel")) {
            if !draft.busy { session.filing.drafts[draft.key] = nil }
            dismiss()
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(t("Save")) { save() }.disabled(!draft.valid)
        }
      }
      .alert(t("Delete “{name}”?", ["name": draft.original?.name ?? ""]), isPresented: $deleting) {
        Button(t("Cancel"), role: .cancel) {}
        Button(t("Delete section"), role: .destructive) { save(remove: true) }
      } message: {
        Text(t("Its conversations move to Other."))
      }
    }.tint(Tokens.primary)
      .task {
        await draft.load(session)
        focused = draft.loaded && draft.section == nil
      }
      .onChange(of: exists, initial: true) { if !exists { dismiss() } }
      .onDisappear {
        if !draft.busy && draft.error == nil { session.filing.drafts[draft.key] = nil }
      }
  }

  func label(_ icon: String) -> String {
    switch icon {
    case "briefcase": t("Briefcase")
    case "house": t("House")
    case "beanies": t("Beanies")
    case "safe": t("Safe")
    case "suitcase": t("Suitcase")
    case "book": t("Book")
    case "bulb": t("Light bulb")
    default: t("Clay")
    }
  }
}
