import SwiftUI

struct Prompt: Decodable, Hashable {
  struct Option: Decodable, Hashable, Identifiable {
    let id, label: String
    let detail: String?
  }
  struct Question: Decodable, Hashable, Identifiable {
    let id, text: String
    let header: String?
    let options: [Option]
    let multiSelect, required: Bool
  }
  struct Field: Decodable, Hashable, Identifiable {
    let id, label, value: String
    let editable: Bool
  }
  let key, title, detail, status: String
  let secret: String?
  let undo, hold: Int?
  let questions: [Question]
  let actions: [Option]
  let fields: [Field]
}

private struct Response: Encodable {
  var ids: [String] = []
  var text = ""
}
private struct Input: Encodable {
  var action = ""
  var fields: [String: String] = [:]
  var answers: [Response] = []
}

struct PromptView: View {
  let prompt: Prompt
  let submit: (String, String) async -> Bool
  @State private var input = Input()
  @State private var secret = ""
  @State private var step = 0
  @State private var editing = false
  @State private var busy = false
  @State private var failed = false
  @State private var discard = false
  @State private var taps = 0
  @State private var pending: String?
  @Environment(\.scenePhase) private var phase

  private var active: Bool { !prompt.key.isEmpty }
  private var ready: Bool { input.answers.count == prompt.questions.count }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if prompt.questions.isEmpty {
        Text(prompt.title).font(.headline)
        if !prompt.detail.isEmpty { Text(prompt.detail).foregroundStyle(.secondary) }
        fields
      }
      if !prompt.status.isEmpty { Text(prompt.status).foregroundStyle(.secondary) }
      if active && ready {
        if discard {
          HStack {
            Text("Discarded")
            Button("Undo") { discard = false }
          }
        } else {
          controls.disabled(busy)
        }
        if busy { ProgressView() }
        if failed { Text("Could not send answer").foregroundStyle(Tokens.destructive) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading).padding()
    .background(Tokens.surface, in: RoundedRectangle(cornerRadius: Tokens.cardRadius))
    .tint(Tokens.primary)
    .overlay(RoundedRectangle(cornerRadius: Tokens.cardRadius).strokeBorder(Tokens.border))
    .buttonStyle(.bordered)
    .sensoryFeedback(.selection, trigger: taps)
    .onAppear {
      if !ready || (!prompt.fields.isEmpty && input.fields.isEmpty) {
        input.answers = prompt.questions.map { _ in Response() }
        for f in prompt.fields { input.fields[f.id] = f.value }
      }
    }
    .onChange(of: phase) {
      if phase != .active { pending = nil }
    }
    .task(id: pending) {
      guard let pending, let hold = prompt.hold else { return }
      do {
        try await Task.sleep(for: .milliseconds(hold))
        guard self.pending == pending, phase == .active else { return }
        advance()
      } catch {}
    }
    .onDisappear {
      pending = nil
      secret = ""
      discard = false
    }
    .task(id: discard) {
      guard discard, let delay = prompt.undo else { return }
      do {
        try await Task.sleep(for: .milliseconds(delay))
        discard = false
        send("deny")
      } catch {}
    }
    .sheet(
      isPresented: $editing,
      onDismiss: {
        if !busy && !failed { secret = "" }
      }
    ) {
      NavigationStack {
        Form {
          if let label = prompt.secret {
            Text(prompt.title)
            if !prompt.detail.isEmpty { Text(prompt.detail) }
            SecureField(label, text: $secret).textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          } else if step < prompt.questions.count {
            Text(prompt.questions[step].text)
            TextField("Answer", text: $input.answers[step].text, axis: .vertical)
          } else {
            ForEach(prompt.fields.filter(\.editable)) { f in
              Section(f.label) {
                TextField(
                  f.label,
                  text: Binding(
                    get: { input.fields[f.id] ?? f.value }, set: { input.fields[f.id] = $0 }),
                  axis: .vertical
                )
                .textInputAutocapitalization(.never).autocorrectionDisabled()
              }
            }
          }
        }
        .navigationTitle(prompt.secret ?? "Edit").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          Button(prompt.secret == nil ? "Done" : "Save") {
            editing = false
            if prompt.secret != nil { send("") }
          }.disabled(prompt.secret != nil && secret.isEmpty)
        }
      }
    }
  }

  @ViewBuilder private var fields: some View {
    ForEach(prompt.fields) { field in
      let value = input.fields[field.id] ?? field.value
      if !value.isEmpty {
        VStack(alignment: .leading) {
          Text(field.label).font(.caption).foregroundStyle(.secondary)
          Text(value)
        }
      }
    }
  }

  @ViewBuilder private var controls: some View {
    if let label = prompt.secret {
      Button(label) {
        failed = false
        editing = true
      }.buttonStyle(.borderedProminent)
    } else if !prompt.questions.isEmpty {
      questions
    } else {
      if prompt.fields.contains(where: \.editable) {
        Button("Edit") { editing = true }
      }
      if prompt.undo != nil { ShareLink(item: input.fields["text"] ?? "") }
      ForEach(prompt.actions) { action in
        Button {
          if action.id == "deny" && prompt.undo != nil { discard = true } else { send(action.id) }
        } label: {
          Text(action.label).frame(maxWidth: .infinity, minHeight: 44)
            .foregroundStyle(action.id == "allow" ? Tokens.primaryForeground : Tokens.primary)
        }
        .tint(action.id == "allow" ? Tokens.primary : Tokens.border)
        .buttonStyle(.borderedProminent)
      }
    }
  }

  @ViewBuilder private var questions: some View {
    ForEach(0..<step, id: \.self) { i in
      let q = prompt.questions[i]
      let a = input.answers[i]
      let labels =
        q.options.filter { a.ids.contains($0.id) }.map(\.label) + [a.text].filter { !$0.isEmpty }
      Button {
        pending = nil
        step = i
      } label: {
        Text(
          (q.header ?? q.text) + " — "
            + (labels.isEmpty ? "Skipped" : labels.joined(separator: ", ")))
      }
    }
    if step == prompt.questions.count {
      Button("Send") { send("") }
    } else {
      let q = prompt.questions[step]
      let a = input.answers[step]
      if let header = q.header { Text(header).font(.caption) }
      Text(q.text).font(.headline).fixedSize(horizontal: false, vertical: true)
      ForEach(q.options) { option in
        let picked = a.ids.contains(option.id)
        Button {
          taps += 1
          if !q.multiSelect {
            input.answers[step] = Response(ids: [option.id])
            pending = option.id
          } else if picked {
            input.answers[step].ids.removeAll { $0 == option.id }
          } else {
            input.answers[step].ids.append(option.id)
          }
        } label: {
          HStack {
            VStack(alignment: .leading) {
              Text(option.label)
              if let detail = option.detail { Text(detail).font(.caption) }
            }
            Spacer()
            if picked { Image(systemName: "checkmark") }
          }.frame(minHeight: 44)
        }.accessibilityAddTraits(picked ? .isSelected : [])
      }
      Button(a.text.isEmpty ? (q.options.isEmpty ? "Type your answer" : "Other…") : a.text) {
        pending = nil
        if !q.multiSelect { input.answers[step].ids = [] }
        editing = true
      }
      if !q.required {
        Button("Skip") {
          input.answers[step] = Response()
          advance()
        }
      }
      if q.multiSelect || q.options.isEmpty || !a.text.isEmpty {
        Button(sends ? "Send" : "Next") { advance() }
          .disabled(a.ids.isEmpty && a.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
  }

  private var sends: Bool {
    prompt.questions.count == 1
      || (step == prompt.questions.count - 1 && prompt.questions[step].multiSelect)
  }

  private func advance() {
    pending = nil
    if sends { send("") } else { step += 1 }
  }

  private func send(_ action: String) {
    guard !busy,
      let data = try? JSONEncoder().encode(
        Input(action: action, fields: input.fields, answers: input.answers))
    else { return }
    taps += 1
    busy = true
    failed = false
    Task {
      if await submit(String(decoding: data, as: UTF8.self), secret) {
        secret = ""
      } else {
        busy = false
        failed = true
      }
    }
  }
}
