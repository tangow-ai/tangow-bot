import SwiftUI

struct PromptView: View {
  let card: Decision
  @State private var edit = false
  private var p: Prompt { card.prompt }
  private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: Tokens.decisionRadius) }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let to = p.sentTo {
        SentDraft(prompt: p, to: to)
      } else if p.kind == "question" {
        Questions(card: card)
      } else if p.kind == "draft" {
        Mail(card: card, edit: $edit)
      } else if let label = p.secret {
        ProtectedEntry(card: card, label: label)
      } else if p.kind == "choice" {
        FocusChoice(card: card)
      } else {
        Approval(card: card, edit: $edit)
      }
      if !p.status.isEmpty && p.sentTo == nil {
        HStack(spacing: 6) {
          if p.checked == true { Image(systemName: "checkmark").accessibilityHidden(true) }
          Text(p.status).foregroundStyle(Tokens.mutedForeground)
        }.font(.subheadline)
      }
      if let reason = card.question?.error ?? card.error {
        Text(reason).foregroundStyle(Tokens.destructive).font(.footnote)
          .onAppear { AccessibilityNotification.Announcement(reason).post() }
      }
      if card.busy { ProgressView().frame(maxWidth: .infinity) }
    }
    .frame(maxWidth: p.key.isEmpty && p.kind != "draft" ? nil : .infinity, alignment: .leading)
    .padding(p.key.isEmpty ? 16 : 20)
    .background(p.key.isEmpty ? Tokens.chatBot : Tokens.surface, in: shape)
    .edge(Tokens.cardEdge, of: shape)
    .background {
      if !p.key.isEmpty {
        shape.inset(by: 12).fill(Tokens.surface).shadow(
          color: Tokens.decisionLift, radius: 16, y: 14)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .buttonStyle(.plain)
    .disabled(card.busy || p.key.isEmpty)
    .sensoryFeedback(.selection, trigger: card.taps)
    .sensoryFeedback(.impact(weight: .light), trigger: card.commits)
    .onDisappear { Task { await card.disappear() } }
    .sheet(isPresented: $edit) { EditDecision(card: card) }
  }
}

private struct Tile: View {
  let label: String
  var detail: String?
  var picked = false
  var other = false
  let act: () -> Void
  var body: some View {
    Button(action: act) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 4) {
          Text(label).font(.body.weight(.medium)).foregroundStyle(
            other ? Tokens.mutedForeground : Tokens.foreground)
          if let detail { Text(detail).font(.footnote).foregroundStyle(Tokens.mutedForeground) }
        }
        Spacer(minLength: 0)
        if picked || other {
          Image(systemName: other ? "pencil" : "checkmark").accessibilityHidden(true)
        }
      }
      .padding(.horizontal, 16).padding(.vertical, 14).frame(minHeight: 52)
      .contentShape(Rectangle())
      .overlay(
        RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(
          picked ? Tokens.foreground : Tokens.optionRing,
          lineWidth: picked ? Tokens.selectedRing : 1))
    }.accessibilityLabel(label).accessibilityValue(detail ?? "").accessibilityAddTraits(
      picked ? .isSelected : [])
  }
}

private struct Action: View {
  let label: String
  var kind = "allow"
  var lock = false
  var height = Tokens.mobileStack
  let act: () -> Void
  var body: some View {
    Button(action: act) {
      HStack(spacing: 6) {
        if lock { Image(systemName: "lock.fill").font(.footnote).accessibilityHidden(true) }
        Text(label).font(.body.weight(.medium)).multilineTextAlignment(.center)
      }.padding(.horizontal, 16).padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: kind == "deny" ? 40 : height)
        .foregroundStyle(kind == "allow" ? Tokens.primaryForeground : Tokens.foreground)
        .background(
          kind == "allow" ? Tokens.primary : kind == "always" ? Tokens.secondary : Color.clear,
          in: Capsule()
        )
        .contentShape(Rectangle())
    }.accessibilityLabel(label)
  }
}

private struct Questions: View {
  let card: Decision
  @Environment(\.scenePhase) private var phase
  private func act(_ name: String, _ value: String = "") {
    Task { await card.intent(name, value) }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let q = card.question {
        ForEach(q.lines) { line in
          Button {
            act("reopen", line.id)
          } label: {
            HStack {
              Text(line.label).foregroundStyle(Tokens.mutedForeground)
              Text(line.value)
              Spacer()
              Image(systemName: "pencil").accessibilityHidden(true)
            }.font(.subheadline).padding(.vertical, 10)
          }
        }
        if !q.header.isEmpty {
          Text(q.header).font(.footnote).foregroundStyle(Tokens.mutedForeground)
        }
        ForEach(q.markdown.indices, id: \.self) { i in BlockView(block: q.markdown[i]) }
        if !card.prompt.detail.isEmpty { Text(card.prompt.detail).font(.footnote) }
        ForEach(q.options) { option in
          Tile(label: option.label, detail: option.detail, picked: q.selected.contains(option.id)) {
            card.taps += 1
            act("tap", option.id)
          }
        }
        if let field = q.field {
          AnswerField(card: card, field: field, other: !q.options.isEmpty, label: q.fieldAction).id(
            q.id)
        } else if q.id != nil {
          Tile(label: "Other…", other: true) { act("openOther") }
        }
        if q.skip { Action(label: "Skip", kind: "deny") { act("skip") } }
        if let primary = q.primary { Action(label: primary) { act("confirm") } }
      } else {
        ProgressView()
      }
    }.task { await card.intent("view") }
      .task(id: card.question?.timer?.id) {
        guard let timer = card.question?.timer else { return }
        do {
          try await Task.sleep(for: .milliseconds(timer.delay))
          guard phase == .active else { return }
          act("fire", String(timer.id))
        } catch {}
      }
      .onChange(of: phase) { if phase != .active { act("interrupt") } }
  }
}

private struct AnswerField: View {
  let card: Decision
  let field: QuestionView.Field
  let other: Bool
  let label: String
  @FocusState private var focused: Bool
  @State private var typed: String?
  var body: some View {
    HStack {
      TextField(
        other ? "Other…" : "Type your answer",
        text: Binding(
          get: { typed ?? field.text },
          set: { value in
            typed = value
            Task {
              await card.intent("typeOther", value)
              if typed == value { typed = nil }
            }
          })
      )
      .accessibilityLabel(other ? "Other answer" : "Answer")
      .focused($focused)
      .submitLabel(label == "Send" ? .send : .next)
      .onSubmit { Task { await card.intent("confirm") } }
      Button {
        Task { await card.intent("confirm") }
      } label: {
        Image(systemName: "arrow.up").frame(width: 32, height: 32).foregroundStyle(
          Tokens.primaryForeground
        ).background(Tokens.primary, in: Circle())
      }.accessibilityLabel(label).opacity(field.canSend ? 1 : 0.3).disabled(!field.canSend)
    }.padding(.leading, 16).padding(8)
      .overlay(
        RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(
          focused ? Tokens.foreground : Tokens.optionRingHover,
          lineWidth: focused ? Tokens.selectedRing : 1)
      )
      .onAppear { if other && field.text.isEmpty { focused = true } }
  }
}

private struct FocusChoice: View {
  let card: Decision
  var body: some View {
    Text(card.prompt.title).font(.headline)
    if !card.prompt.detail.isEmpty {
      Text(card.prompt.detail).foregroundStyle(Tokens.mutedForeground)
    }
    if !card.prompt.key.isEmpty {
      ForEach(card.prompt.actions) { option in
        if option.id == "_dismissed" {
          Action(label: option.label, kind: "deny") { Task { await card.send(option.id) } }
        } else {
          Tile(label: option.label) {
            card.taps += 1
            Task { await card.send(option.id) }
          }
        }
      }
    }
  }
}

private struct ProtectedEntry: View {
  let card: Decision
  let label: String
  @State private var secret = ""
  var body: some View {
    Text(card.prompt.title).font(.headline)
    if !card.prompt.detail.isEmpty { Text(card.prompt.detail).font(.footnote) }
    if !card.prompt.key.isEmpty {
      SecureField(label, text: $secret).textContentType(.none).autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .padding(14).overlay(
          RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.border)
        )
        .onSubmit { save() }.onDisappear { secret = "" }
      Action(label: "Save") { save() }.disabled(secret.isEmpty).opacity(secret.isEmpty ? 0.5 : 1)
    }
  }
  private func save() {
    guard !secret.isEmpty else { return }
    Task { if await card.send("", secret: secret) { secret = "" } }
  }
}

private struct Approval: View {
  let card: Decision
  @Binding var edit: Bool
  var body: some View {
    let p = card.prompt
    if p.kind != "routine" {
      HStack {
        if !p.key.isEmpty { Circle().frame(width: 6, height: 6) }
        Text("Needs your call")
      }.font(.footnote).foregroundStyle(Tokens.mutedForeground)
    }
    Text(
      p.kind == "bot" && card.edited ? "Create bot “" + (card.fields["name"] ?? "") + "”?" : p.title
    ).font(.headline).accessibilityAddTraits(.isHeader)
    if let r = p.routine {
      VStack(alignment: .leading, spacing: 4) {
        Label(r.name, systemImage: "repeat").font(.headline)
        Text(r.schedule).foregroundStyle(Tokens.mutedForeground)
        Text(r.prompt)
        if r.notify { Text("Notifies you each run").foregroundStyle(Tokens.mutedForeground) }
      }.font(.footnote).padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.border))
    } else if p.kind == "bot" && card.edited {
      VStack(alignment: .leading) {
        Text("Instructions").font(.caption).foregroundStyle(Tokens.mutedForeground)
        Text(card.fields["instructions"] ?? "")
      }
      if let detail = p.readonly, !detail.isEmpty { Text(detail).font(.subheadline) }
    } else if !p.detail.isEmpty {
      Text(p.detail).font(.subheadline).foregroundStyle(Tokens.mutedForeground)
    }
    if !p.key.isEmpty {
      ForEach(p.actions) { option in
        Action(
          label: option.label, kind: option.id, lock: option.id == "allow" && p.kind != "routine"
        ) { Task { await card.send(option.id) } }.padding(.top, option.id == "allow" ? 8 : 0)
        if option.id == "allow" && !p.fields.isEmpty {
          Action(label: "Edit", kind: "deny") { edit = true }
        }
      }
    }
  }
}

private struct Mail: View {
  let card: Decision
  @Binding var edit: Bool
  var body: some View {
    let p = card.prompt
    HStack {
      Label(p.app ?? "", systemImage: p.chat == true ? "message" : "envelope")
      Spacer()
      if !p.detail.isEmpty {
        Text("Not sent").foregroundStyle(Tokens.destructive)
      } else if card.edited {
        Text("Edited")
      }
    }.font(.footnote).foregroundStyle(Tokens.mutedForeground)
    Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 6) {
      if let account = p.account {
        GridRow {
          Text("From").foregroundStyle(Tokens.mutedForeground)
          Text(account)
        }
      }
      ForEach(p.fields) { field in
        let value = card.fields[field.id] ?? field.value
        if field.id != "text" && !value.isEmpty {
          GridRow {
            Text(field.label).foregroundStyle(Tokens.mutedForeground)
            Text(value)
          }
        }
      }
    }.font(.subheadline).padding(.vertical, 4)
    Button {
      edit = true
    } label: {
      HStack(alignment: .top) {
        Text(card.fields["text"] ?? "").frame(maxWidth: .infinity, alignment: .leading)
        if !p.key.isEmpty {
          Image(systemName: "pencil").font(.footnote).foregroundStyle(Tokens.mutedForeground)
        }
      }.padding(.horizontal, 16).padding(.vertical, 12).background(
        Tokens.well, in: RoundedRectangle(cornerRadius: Tokens.linkRadius))
    }.accessibilityLabel("Edit").accessibilityValue(card.fields["text"] ?? "")
    if !p.detail.isEmpty { Text(p.detail).foregroundStyle(Tokens.destructive) }
    if card.discarding {
      HStack {
        Text("Discarded")
        Button("Undo") { card.undo() }.underline()
      }
    } else if !p.key.isEmpty {
      HStack(spacing: 8) {
        Button {
          card.discard()
        } label: {
          disc("trash")
        }.accessibilityLabel("Discard")
        ShareLink(item: card.fields["text"] ?? "") { disc("square.and.arrow.up") }
          .accessibilityLabel("Share")
        if let send = p.actions.first(where: { $0.id == "allow" }) {
          Action(label: send.label, lock: true, height: Tokens.mobileAction) {
            Task { await card.send("allow") }
          }
        }
      }.padding(.top, 8)
    }
  }
  private func disc(_ icon: String) -> some View {
    Image(systemName: icon).frame(width: Tokens.mobileAction, height: Tokens.mobileAction)
      .background(Tokens.secondary, in: Circle())
  }
}
private struct SentDraft: View {
  let prompt: Prompt
  let to: String
  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "checkmark").frame(width: 32, height: 32).foregroundStyle(.white)
        .background(Tokens.success, in: Circle())
      VStack(alignment: .leading) {
        HStack {
          Text("Sent").font(.headline)
          Spacer()
          if let at = prompt.sentAt,
            let date = try? Date(
              at, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: at.contains(".")))
          {
            Text(date, style: .time).font(.caption)
          }
        }
        Text("to " + to).font(.subheadline)
        Label(prompt.sentLine ?? "", systemImage: prompt.chat == true ? "message" : "envelope")
          .font(.subheadline).padding(.top, 8)
      }
    }
  }
}

private struct EditDecision: View {
  let card: Decision
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      Form {
        ForEach(card.prompt.fields.filter(\.editable)) { f in
          Section(f.label) {
            TextField(
              f.label,
              text: Binding(get: { card.fields[f.id] ?? f.value }, set: { card.fields[f.id] = $0 }),
              axis: f.id == "text" || f.id == "instructions" ? .vertical : .horizontal
            )
            .accessibilityLabel(f.label)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
          }
        }
        if let detail = card.prompt.readonly, !detail.isEmpty { Text(detail) }
      }.navigationTitle(card.prompt.kind == "bot" ? "Create bot" : "Edit message")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { dismiss() } }
    }
  }
}
