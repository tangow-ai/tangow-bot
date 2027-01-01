import SwiftUI

struct GroupPage: View {
  let session: Session
  @State private var form: GroupForm
  var open: (Chat) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var memory: BotModel?
  @State private var document: MemoryTarget?
  @State private var query = ""
  @State private var confirm = false
  @FocusState private var focused: Bool

  init(_ session: Session, _ form: GroupForm, open: @escaping (Chat) -> Void = { _ in }) {
    self.session = session
    _form = State(initialValue: form)
    self.open = open
    if !form.kind.id.isEmpty {
      _memory = State(initialValue: BotModel(session, id: "", channel: form))
    }
  }

  private var editing: Bool { !form.kind.id.isEmpty }
  private var space: Bool { form.kind == .space }

  var body: some View {
    ScrollViewReader { reader in
      content.onChange(of: form.error, initial: true) {
        if form.error != nil { reader.scrollTo("failure", anchor: .center) }
      }
    }
  }

  @ViewBuilder private func failure(_ action: String) -> some View {
    if let error = form.error, form.failedAction == action {
      SettingsError(message: error).id("failure")
    }
  }

  private var content: some View {
    Form {
      failure("save")
      if editing && form.original == nil {
        if form.loadError == nil { ProgressView() }
      } else if let group = form.original, !group.manage {
        Section {
          Text(group.name).font(.headline)
          if !group.description.isEmpty { Text(group.description).textSelection(.enabled) }
        }
        members(group.people, group.bots, editable: false)
        channelMemory
        failure("groups/leave")
        Button(t("Leave channel"), role: .destructive) { confirm = true }
      } else {
        fields.disabled(form.checking)
        if !space {
          members(
            options(form.availablePeople, form.original?.people),
            options(form.availableBots, form.original?.bots), editable: true
          )
          .disabled(form.checking)
        }
        if !editing {
          Section {
            failure("")
            Button(action: submit) {
              Text(action).foregroundStyle(
                form.valid ? Tokens.primaryForeground : Tokens.foreground
              ).frame(maxWidth: .infinity)
            }.controlSize(.large).buttonStyle(.borderedProminent).tint(
              form.valid ? Tokens.primary : Tokens.mutedForeground
            ).disabled(!form.valid)
          }.listRowBackground(Color.clear)
        }
        if editing {
          channelMemory
          Section {
            failure("groups/archive")
            Button(t("Archive channel")) {
              Task { await form.remove(session, path: "groups/archive") }
            }
            failure("groups/remove")
            Button(t("Delete channel"), role: .destructive) { confirm = true }
          }
        }
      }
      if let error = form.loadError { retry(error) }

    }
    .disabled(form.busy)
    .tint(Tokens.primary)
    .navigationTitle(form.kind.title).navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if form.original?.manage == true {
        ToolbarItem(placement: .confirmationAction) {
          Button(action, action: submit).disabled(!form.valid || form.busy).tint(Tokens.primary)
        }
      }
    }
    .aboveBar()
    .alert(form.original?.name ?? "", isPresented: $confirm) {
      Button(t("Cancel"), role: .cancel) {}
      if form.original?.manage == true {
        Button(t("Delete"), role: .destructive) {
          Task { await form.remove(session, path: "groups/remove") }
        }
      } else {
        Button(t("Leave channel"), role: .destructive) {
          Task { await form.remove(session, path: "groups/leave") }
        }
      }
    } message: {
      if form.original?.manage == true {
        Text(t("Delete this channel? Bots and their solo threads are kept."))
      }
    }
    .sheet(item: $document, onDismiss: { memory?.memoryVersion += 1 }) { target in
      if let memory, memory.current {
        FreshMemory(page: memory, target: target) { _ in }
      }
    }
    .onChange(of: form.finished) { if form.finished { document = nil; dismiss() } }
    .onChange(of: session.revision) { document = nil; dismiss() }
    .task(id: memory?.memoryVersion) {
      if let memory { await memory.accountMemory.load(memory) }
    }
    .task {
      if space { focused = true }
      await form.load(session)
    }
  }

  @ViewBuilder private var channelMemory: some View {
    if let memory, memory.current {
      let list = memory.accountMemory
      if list.groups != nil {
        if list.failed { Button(t("Retry")) { memory.memoryVersion += 1 } }
        AccountRows(page: memory, list: list, document: $document)
      } else {
        Section(t("Memory")) {
          if list.failed {
            Button(t("Retry")) { memory.memoryVersion += 1 }
          } else {
            ProgressView(t("Loading…"))
          }
        }
      }
    }
  }

  private var action: String {
    if form.busy { return editing ? t("Saving…") : t("Creating…") }
    if form.checking { return t("Retry") }
    return editing ? t("Save") : space ? t("Create space") : t("Create channel")
  }

  private func submit() {
    Task {
      if editing { await form.save(session) } else { await form.create(session, open: open) }
    }
  }

  private var fields: some View {
    Group {
      Section(t("Name")) {
        TextField(
          space ? t("Customer support") : editing ? t("Channel name") : t("Name this channel"),
          text: Binding(
            get: { form.name },
            set: {
              form.name = limited($0, old: form.name, limit: space ? 60 : 80)
            })
        )
        .focused($focused).submitLabel(.done).onSubmit {
          focused = false
          if space { submit() }
        }
      }
      if !space, let limits = form.limits {
        Section(t("Description")) {
          TextField(
            t("What this channel is for"),
            text: Binding(
              get: { form.description },
              set: {
                form.description = limited($0, old: form.description, limit: limits.description)
              }), axis: .vertical
          ).lineLimit(3...10)
        }
      }
    }
  }

  private func options(_ rows: [MemberOption], _ kept: [MemberOption]?) -> [MemberOption] {
    let ids = Set(rows.map(\.id))
    return rows + (kept ?? []).filter { !ids.contains($0.id) }
  }

  @ViewBuilder private func members(
    _ people: [MemberOption], _ bots: [MemberOption], editable: Bool
  ) -> some View {
    if people.count + bots.count > 10 {
      TextField(t("Search"), text: $query).autocorrectionDisabled().submitLabel(.done)
    }
    if !people.isEmpty || form.peopleError != nil {
      Section(t("People")) {
        rows(people, editable, people: true)
        if let message = form.peopleError { retry(message) }
      }
    }
    Section(t("Bots")) {
      rows(bots, editable, people: false)
      if let message = form.botError { retry(message) }
    }
    if editing && editable && form.bots.count > 1 {
      let selected = form.bots.compactMap { id in bots.first { $0.id == id } }
      let lead =
        [form.lead, form.original?.lead ?? ""].first(where: form.bots.contains) ?? form.bots.first
        ?? ""
      HStack {
        if let row = selected.first(where: { $0.id == lead }), let avatar = row.avatar {
          Portrait(character: avatar, status: row.status ?? "", working: false, size: 28)
        }
        Picker(t("Lead bot"), selection: Binding(get: { lead }, set: { form.lead = $0 })) {
          ForEach(selected) { row in Text(row.name).tag(row.id) }
        }
      }
    }
  }

  @ViewBuilder private func rows(_ rows: [MemberOption], _ editable: Bool, people: Bool)
    -> some View
  {
    ForEach(rows.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }) {
      row in
      if editable {
        let picked = people ? form.people : form.bots
        let full = !people && picked.count >= (form.limits?.max ?? 0)
        Toggle(
          isOn: Binding(
            get: { picked.contains(row.id) },
            set: { on in
              guard !form.busy, !on || !full else { return }
              var ids = picked.filter { $0 != row.id }
              if on { ids.append(row.id) }
              if people {
                form.people = ids
              } else {
                let previous = form.original?.bots.map(\.id) ?? []
                form.bots = previous.filter(ids.contains) + ids.filter { !previous.contains($0) }
              }
            })
        ) { MemberLabel(row: row) }
        .disabled(full && !picked.contains(row.id))
      } else {
        MemberLabel(row: row)
      }
    }
  }

  private func retry(_ message: String) -> some View {
    Section {
      SettingsError(message: message)
      Button(t("Retry")) { Task { await form.load(session) } }
    }
  }
}

private struct MemberLabel: View {
  let row: MemberOption
  var body: some View {
    HStack {
      if let avatar = row.avatar {
        Portrait(character: avatar, status: row.status ?? "", working: false)
      } else if let person = row.person {
        BotShare.PersonPhoto(person: person)
      }
      Text(row.name).foregroundStyle(.primary)
    }.frame(minHeight: 44)
  }
}
