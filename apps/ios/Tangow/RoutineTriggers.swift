import SwiftUI

struct TriggerEditor: Decodable {
  struct Preset: Decodable {
    let freq, unit, cron: String
    let n: Int
  }
  struct Clock: Decodable { let hour, minute: Int }
  let edit, kind, mode: String
  let remove: String?
  let arm: Bool
  let runAt: Double?
  let preset: Preset?
  let clock: Clock?
  let units: [RoutineForm.Option]
}

struct RoutineTriggers: View {
  let model: RoutineModel
  let form: RoutineForm
  struct Selection: Identifiable {
    let id = UUID()
    let form: RoutineForm
    let source: String
    let title: String
    let args: [String: String]
  }
  @Binding var selection: Selection?
  var body: some View {
    Section(t("When to run")) {
      ForEach(form.triggers) { trigger in
        Button {
          selection = Selection(
            form: form, source: model.source, title: trigger.title, args: ["edit": trigger.edit])
        } label: {
          VStack(alignment: .leading) {
            Text(trigger.title)
            if let detail = trigger.detail {
              Text(detail + " · " + (form.zone ?? TimeZone.current.identifier)).font(.footnote)
                .foregroundStyle(.secondary)
            }
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain)
      }
      Menu(t("Add trigger")) {
        Menu(t("On a schedule")) {
          ForEach(form.frequencies) { option in
            Button(option.label) {
              selection = Selection(
                form: form, source: model.source, title: t("On a schedule"),
                args: ["freq": option.id])
            }
          }
        }
        if model.inbound {
          if model.providers.contains("slack") {
            add(t("Slack message"), "message", form.message != nil, "slack")
          }
          if model.providers.contains("teams") {
            add(t("Teams message"), "message", form.message != nil, "teams")
          }
          add(t("Git event"), "github", form.github)
          add(t("Webhook"), "webhook", form.webhook)
        }
      }
    }.disabled(model.locked)
  }

  private func add(_ label: String, _ kind: String, _ disabled: Bool, _ provider: String = "")
    -> some View
  {
    Button(label) {
      selection = Selection(
        form: form, source: model.source,
        title: kind == "webhook" ? t("When a webhook fires") : label,
        args: ["kind": kind, "provider": provider])
    }.disabled(disabled)
  }
}

struct TriggerSheet: View {
  let model: RoutineModel
  var form: RoutineForm { item.form }
  var source: String { item.source }
  let item: RoutineTriggers.Selection
  @State private var editor: TriggerEditor?
  @State private var args = [String: String]()
  @State private var conflict = false
  @State private var failure: String?
  @State private var busy = false
  @State private var confirm = false
  @Environment(\.dismiss) private var dismiss
  private var page: BotModel { model.page }

  var body: some View {
    NavigationStack {
      Form {
        if let editor {
          if let preset = editor.preset, let clock = editor.clock {
            Picker(t("How often"), selection: binding("freq", preset.freq)) {
              ForEach(form.frequencies) { Text($0.label).tag($0.id) }
            }
            if editor.mode == "interval" {
              Picker(t("Interval amount"), selection: binding("n", String(preset.n))) {
                ForEach(Set([1, 2, 3, 5, 10, 15, 30, 45, preset.n]).sorted(), id: \.self) {
                  Text($0.formatted(.number.locale(Language.shared.locale))).tag(String($0))
                }
              }
              Picker(t("Interval unit"), selection: binding("unit", preset.unit)) {
                ForEach(editor.units) { Text($0.label).tag($0.id) }
              }
            } else if editor.mode == "advanced" {
              TextField("*/3 * * * *", text: binding("cron", preset.cron)).accessibilityLabel(
                t("Cron expression")
              )
              .textInputAutocapitalization(.never).autocorrectionDisabled()
            } else if editor.mode != "hour" {
              let calendar = Calendar.current
              DatePicker(
                t("Time of day"),
                selection: Binding(
                  get: {
                    calendar.date(
                      bySettingHour: clock.hour, minute: clock.minute, second: 0, of: Date())
                      ?? Date()
                  },
                  set: { date in
                    args["hour"] = String(calendar.component(.hour, from: date))
                    args["minute"] = String(calendar.component(.minute, from: date))
                  }), displayedComponents: .hourAndMinute)
            }
            if editor.arm {
              DatePicker(
                t("Run at"),
                selection: Binding(
                  get: {
                    editor.runAt.map(Date.init(timeIntervalSince1970:)) ?? Date()
                  }, set: { args["runAt"] = String($0.timeIntervalSince1970) }), in: Date()...)
            }
          } else if editor.kind == "message" {
            Text(t("Runs when this bot receives a verified message from this provider."))
          } else if model.inbound {
            InboundDetails(page: page, kind: editor.kind, saved: !model.id.isEmpty)
          }
          if let effect = editor.remove {
            Button(t("Remove"), role: .destructive) {
              if effect == "confirm" { confirm = true } else { save(true) }
            }.alert(
              editor.kind == "github"
                ? t("Remove Git event?")
                : editor.kind == "webhook" ? t("Remove webhook?") : t("Remove message trigger?"),
              isPresented: $confirm
            ) {
              Button(t("Remove"), role: .destructive) { save(true) }
              Button(t("Cancel"), role: .cancel) {}
            }
          }
        }

        if let failure { Text(failure).foregroundStyle(.red) }
      }.disabled(busy || model.locked)
        .navigationTitle(item.title).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(t("Cancel")) { dismiss() }.disabled(busy)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button(t("Done")) { save(false) }.disabled(busy || editor == nil || model.locked)
          }
        }
    }.tint(Tokens.primary).interactiveDismissDisabled(busy)
      .alert(t("Discard changes?"), isPresented: $conflict) {
        Button(t("Discard"), role: .destructive) {
          Task { await model.load(); dismiss() }
        }
        Button(t("Cancel"), role: .cancel) {}
      } message: { Text(t("Could not save")) }
      .task { await model.choices() }
      .task(id: args) {
        do {
          let next: TriggerEditor = try await page.routineValue("editor", source, parameters)
          if !Task.isCancelled { editor = next }
        } catch { if !Task.isCancelled { failure = t("Could not save") } }
      }
  }

  private var parameters: [String: String] {
    var values = item.args.merging(args) { _, new in new }
    values["draft"] = form.draft
    if let editor { values["edit"] = editor.edit }
    return values
  }
  private func binding(_ key: String, _ fallback: String) -> Binding<String> {
    Binding(get: { args[key] ?? fallback }, set: { args[key] = $0 })
  }
  private func save(_ remove: Bool) {
    guard !busy, !model.locked else { return }
    busy = true
    var values = parameters
    values["remove"] = String(remove)
    Task {
      defer { busy = false }
      do {
        let result: RoutineChange = try await page.routineValue("change", source, values)
        if let error = result.error {
          failure = error
          return
        }
        if let form = result.form { model.form = form }
        if let patch = result.patch, patch != "{}" {
          guard try await model.saveTriggers(form, patch, result.needsKey == true) else {
            conflict = true
            failure = t("Could not save")
            return
          }
        }
        dismiss()
      } catch {
        failure = settingsFailure(error, t("Could not save"))
      }
    }
  }
}
