import SwiftUI

struct Routines: View {
  let page: BotModel
  @State private var query = ""
  @Environment(\.dynamicTypeSize) private var size
  private var store: RoutineStore { page.routines }

  var body: some View {
    if store.failed {
      Button(t("Try again.")) { Task { await store.read(page) } }
    }
    if let list = store.list {
      if list.rows.isEmpty {
        NavigationLink(t("New routine")) { RoutineScreen(page, "") }.disabled(page.locked)
      } else {
        Section {
          if list.rows.count > 10 { TextField(t("Search"), text: $query) }
          ForEach(
            list.rows.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
          ) { row in
            let key = row.id + ":active"
            let layout =
              size.isAccessibilitySize
              ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
            layout {
              NavigationLink {
                RoutineScreen(page, row.id)
              } label: {
                HStack {
                  Circle().fill(!row.active ? Color.secondary : row.failed ? .red : .green).frame(
                    width: 8, height: 8)
                  VStack(alignment: .leading) {
                    Text(row.name)
                    Text(row.cadence).font(.footnote).foregroundStyle(.secondary)
                  }
                }
              }.buttonStyle(.plain).accessibilityLabel(
                [
                  row.name,
                  !row.active ? t("Paused") : row.failed ? t("Last run failed") : t("Active"),
                  row.cadence,
                ].joined(separator: ", "))
              Toggle(
                t("Active: {name}", ["name": row.name]),
                isOn: Binding(
                  get: { store.saving.contains(key) ? store.attempts[key] == "true" : row.active },
                  set: { value in
                    Task {
                      await store.save(page, id: row.id, field: "active", value: String(value))
                    }
                  })
              ).labelsHidden().disabled(page.locked || store.saving.contains(key))
            }
            if let issue = store.issues[key], let value = store.attempts[key] {
              Text(issue).foregroundStyle(.red)
              Button(t("Retry")) {
                Task { await store.save(page, id: row.id, field: "active", value: value) }
              }.disabled(page.locked)
            }
          }
        } header: {
          HStack {
            Text(list.summary)
            Spacer()
            if !page.locked {
              NavigationLink {
                RoutineScreen(page, "")
              } label: {
                Label(t("New routine"), systemImage: "plus").labelStyle(.iconOnly).frame(
                  minWidth: 44, minHeight: 44
                ).foregroundStyle(Tokens.primary)
              }
            }
          }
        }
      }
    } else if !store.failed {
      ProgressView(t("Loading…"))
    }
  }
}

struct RoutineScreen: View {
  @State private var model: RoutineModel
  @State private var selection: RoutineTriggers.Selection?
  @State private var report: BotActivity.Item?
  @State private var deleting = false
  @State private var destination: Chat?
  @State private var jump = ""
  @FocusState private var focus: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  private var page: BotModel { model.page }
  private var fresh: Bool { model.id.isEmpty }
  init(_ page: BotModel, _ id: String) { _model = State(initialValue: RoutineModel(page, id: id)) }

  var body: some View {
    Form {
      if model.missing {
        Text(t("This routine no longer exists"))
      } else if let form = model.form {
        Section {
          input("name", t("Name"), t("Name this routine"))
          if !fresh {
            toggle("active", t("Active"))
            if let row = model.store.row(model.id), !model.store.failed {
              Text(row.cadence).foregroundStyle(row.failed ? Color.red : .secondary).font(.footnote)
            }
          }
        }
        Section(t("Instruction")) {
          input("prompt", t("Instruction"), t("What should this routine do each time it runs?"))
        }
        RoutineTriggers(model: model, form: form, selection: $selection)
        Section {
          if fresh { toggle("active", t("Active")) }
          if form.inbound { toggle("requireToolApproval", t("Ask before every action")) }
          toggle("notify", t("Notify me"))
        }
        if !fresh {
          if !page.locked {
            Section(t("Activity")) {
              let running = model.store.running.contains(model.id)
              Button(running ? t("Running…") : t("Test run")) { Task { await model.test() } }
                .disabled(running || model.locked)
              if let reason = model.runError { Text(reason).foregroundStyle(.red) }
            }
          }
          BotHistory(page: page, report: $report)
          if !page.locked {
            Button(t("Delete routine"), role: .destructive) { deleting = true }
              .disabled(model.locked || model.store.running.contains(model.id))
          }
        }
      } else if model.error == nil {
        ProgressView(t("Loading…"))
      }
      if let error = model.error {
        Text(error).foregroundStyle(.red)
        if model.form == nil { Button(t("Retry")) { Task { await model.load() } } }
      }
    }.tint(Tokens.primary).aboveBar().scrollDismissesKeyboard(.immediately)
      .navigationTitle(fresh ? t("New routine") : "").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if fresh {
          Button(model.store.creating ? t("Creating…") : t("Create")) {
            Task { await model.create() }
          }
          .disabled(model.locked || model.form == nil)
        }
      }
      .onChange(of: focus) { old, _ in if let old { Task { await model.commit(old) } } }
      .onDisappear { if let focus { Task { await model.commit(focus) } } }
      .onChange(of: model.removed || !page.current || page.gone) { dismiss() }
      .task(id: phase) { if phase == .active { await model.choices() } }
      .task(id: phase) {
        guard phase == .active else { return }
        if selection == nil { await model.load() }
        while !Task.isCancelled && !model.missing {
          if !fresh { await page.loadActivity() }
          do { try await Task.sleep(for: .seconds(10)) } catch { return }
          if model.retryChoices { await model.choices() }
          if selection == nil && !fresh && focus == nil && model.store.saving.isEmpty {
            await page.read()
            await model.load()
          }
        }
      }
      .alert(t("Delete {name}?", ["name": model.fields["name"] ?? ""]), isPresented: $deleting) {
        Button(t("Delete"), role: .destructive) { Task { await model.delete() } }
        Button(t("Cancel"), role: .cancel) {}
      } message: {
        Text(t("This cannot be undone."))
      }
      .sheet(item: $selection) { item in
        TriggerSheet(model: model, item: item)
      }
      .sheet(item: $report) { item in
        RunReport(page: page, item: item) { chat, entry in
          report = nil
          jump = entry
          destination = chat
        }
      }
      .navigationDestination(item: $destination) {
        ThreadView(conversation: page.session.conversation(with: $0), entry: jump)
      }
  }

  @ViewBuilder private func input(_ field: String, _ label: String, _ placeholder: String)
    -> some View
  {
    let name = field == "name"
    let text = Binding(
      get: { model.value(field) },
      set: { value in
        if name && value.contains(where: { $0.isNewline }) {
          focus = nil
          return
        }
        model.change(
          field,
          name
            ? limited(String(value.prefix { !$0.isNewline }), old: model.value(field), limit: 80)
            : value)
      })
    TextField(placeholder, text: text, axis: .vertical).accessibilityLabel(label)
      .font(name && !fresh ? .headline : .body).lineLimit(name ? 1...4 : 3...12)
      .focused($focus, equals: field).disabled(
        model.locked || model.store.saving.contains(model.id + ":" + field)
      )
      .onSubmit { if name { focus = nil } }
    status(field)
  }

  @ViewBuilder private func toggle(_ field: String, _ label: String) -> some View {
    Toggle(
      label,
      isOn: Binding(
        get: { model.value(field) == "true" },
        set: { value in
          model.change(field, String(value))
          Task { await model.commit(field) }
        })
    ).disabled(model.locked || model.store.saving.contains(model.id + ":" + field))
    status(field)
  }

  @ViewBuilder private func status(_ field: String) -> some View {
    let key = model.id + ":" + field
    if let issue = model.store.issues[key] {
      let conflict = model.store.conflicts.contains(key)
      if !conflict { Text(issue).foregroundStyle(.red) }
      Button(conflict ? issue : t("Retry")) {
        Task {
          await model.commit(field, restore: conflict)
          if conflict { focus = field }
        }
      }
      .disabled(model.locked)
    }
  }
}
