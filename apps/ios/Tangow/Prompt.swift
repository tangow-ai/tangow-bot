import SwiftUI

private struct CardType: ViewModifier {
  @ScaledMetric var size: CGFloat
  let weight: Font.Weight
  func body(content: Content) -> some View {
    content.font(.system(size: size, weight: weight))
  }
}
extension View {
  fileprivate func cardType(_ size: CGFloat, _ weight: Font.Weight = .regular) -> some View {
    modifier(CardType(size: size, weight: weight))
  }
  fileprivate func cardTitle(_ settled: Bool) -> some View {
    cardType(settled ? 16 : 17, settled ? .medium : .semibold).tracking(-0.34)
  }
}
struct PromptView: View {
  let card: Decision
  @Environment(\.shelf) private var shelf
  var feedRoute: FollowRoute?
  var protectedValue: Binding<String>? = nil
  @State private var localSecret = ""
  @State private var edit = false
  private var p: Prompt { card.prompt }
  private var pill: Bool {
    p.kind == "draft" && (card.discarding || card.pending == "deny" || (p.key.isEmpty && p.sentTo == nil))
  }
  private var compact: Bool { pill || p.key.isEmpty }
  private var shape: RoundedRectangle {
    RoundedRectangle(cornerRadius: compact ? 20 : Tokens.decisionRadius)
  }
  var body: some View {
    VStack(alignment: .leading, spacing: compact ? 4 : p.kind == "draft" ? 12 : 8) {
      if let app = p.connector {
        AppAuthorization(card: card, app: app).id(p.key)
      } else if pill {
        HStack(spacing: 6) {
          Image(systemName: p.chat == true ? "message" : "envelope").accessibilityHidden(true)
          Text(p.status.isEmpty ? t("Discarded") : p.status)
          if card.discarding {
            Text("·")
            Button(t("Undo")) { card.undo() }.underline().foregroundStyle(Tokens.foreground)
          }
        }.cardType(13).foregroundStyle(Tokens.mutedForeground)
      } else if let to = p.sentTo {
        SentDraft(prompt: p, to: to)
      } else if p.kind == "question" {
        Questions(card: card)
      } else if p.kind == "draft" {
        Mail(route: shelf?.route ?? feedRoute, card: card, edit: $edit)
      } else if let label = p.secret {
        ProtectedEntry(card: card, label: label, secret: protectedValue ?? $localSecret)
          .onDisappear { localSecret = "" }
      } else if p.kind == "choice" {
        FocusChoice(card: card)
      } else {
        Approval(card: card, edit: $edit)
      }
      if p.connector == nil && !pill && !p.status.isEmpty && p.sentTo == nil {
        HStack(spacing: 6) {
          if p.checked == true { Image(systemName: "checkmark").accessibilityHidden(true) }
          if let name = p.created, p.status.hasSuffix(name) {
            let prefix = Text(String(p.status.dropLast(name.count))).foregroundColor(
              Tokens.mutedForeground)
            let line = Text("\(prefix)\(Text(name).fontWeight(.semibold))")
            if let id = p.routineId, let thread = card.conversation, thread.chat.shared != true,
              let bot = thread.chat.isGroup ? p.routineBot : thread.chat.id {
              Button { thread.routineLink = .init(bot: bot, id: id) } label: { line }
                .buttonStyle(.plain).accessibilityAddTraits(.isLink)
            } else { line }
          } else {
            Text(p.status).foregroundStyle(Tokens.mutedForeground)
          }
        }.font(.footnote)
      }
      if let channel = p.destination, let route = shelf?.route ?? feedRoute {
        Button {
          route.entry = nil
          route.helper = card.open(channel)
        } label: {
          Text(t("Open channel")).font(.subheadline.weight(.medium))
            .padding(.horizontal, 14).frame(minHeight: 36)
            .background(Tokens.foreground.opacity(0.08), in: Capsule())
            .frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
      }
      if !pill,
        let reason = card.question?.error ?? card.error ?? (edit ? nil : card.invalid)
      {
        Text(reason).foregroundStyle(Tokens.destructive).font(.footnote)
          .onAppear { AccessibilityNotification.Announcement(reason).post() }
      }

    }
    .frame(maxWidth: compact && p.sentTo == nil ? nil : .infinity, alignment: .leading)
    .foregroundStyle(Tokens.foreground)
    .padding(.horizontal, compact ? 16 : 20).padding(.vertical, compact ? 12 : 20)
    .background(p.key.isEmpty ? Tokens.chatBot : Tokens.surface, in: shape)
    .edge(compact ? Tokens.settledEdge : Tokens.cardEdge, of: shape)
    .background {
      if compact {
        shape.fill(Tokens.chatBot).shadow(
          color: Tokens.settledEdge.lift, radius: Tokens.settledEdge.blur / 2,
          y: Tokens.settledEdge.y)
      } else if !p.key.isEmpty {
        shape.inset(by: 12).fill(Tokens.surface).shadow(
          color: Tokens.decisionLift, radius: 16, y: 14)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .buttonStyle(.plain)
    .disabled(card.busy || (p.key.isEmpty && p.destination == nil))
    .sensoryFeedback(.selection, trigger: card.taps)
    .sensoryFeedback(.impact(weight: .light), trigger: card.commits)
    .onDisappear { Task { await card.disappear() } }
    .task(id: p.key) { if !p.key.isEmpty && !p.fields.isEmpty { _ = await card.validate() } }
    .onChange(of: p.key) { if p.key.isEmpty { edit = false } }
    .sheet(isPresented: $edit) { EditDecision(card: card) }
  }
}

private struct Tile: View {
  let label: String
  var detail: String?
  var picked = false
  var other = false
  var filled = false
  let act: () -> Void
  var body: some View {
    Button(action: act) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 0) {
          Text(label).font(.body.weight(.medium)).foregroundStyle(
            filled ? Tokens.primaryForeground : other ? Tokens.mutedForeground : Tokens.foreground)
          if let detail { Text(detail).font(.footnote).foregroundStyle(Tokens.mutedForeground) }
        }
        Spacer(minLength: 0)
        Image(systemName: other ? "pencil" : "checkmark").font(.subheadline).frame(width: 15)
          .foregroundStyle(other ? Tokens.mutedForeground : Tokens.foreground).opacity(
            other || picked ? 1 : 0
          ).accessibilityHidden(true)
      }
      .padding(.horizontal, 16).padding(.vertical, 14).frame(minHeight: 52)
      .contentShape(Rectangle())
      .background(
        filled ? Tokens.primary : Color.clear, in: RoundedRectangle(cornerRadius: Tokens.linkRadius)
      )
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
        Text(label).cardType(14, kind == "allow" ? .medium : .regular).multilineTextAlignment(
          .center)
      }.padding(.horizontal, 16).padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: kind == "deny" ? 40 : height)
        .foregroundStyle(
          kind == "allow"
            ? Tokens.primaryForeground
            : kind == "always" ? Tokens.foreground : Tokens.mutedForeground
        )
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
  private func emphasized(_ block: Block) -> Block {
    guard case .text(var line) = block else { return block }
    for run in line.text.runs where run.inlinePresentationIntent?.contains(.stronglyEmphasized) == true {
      line.text[run.range].font = Font.body.weight(.heavy)
    }
    return .text(line)
  }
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
              Text(line.label).foregroundStyle(Tokens.mutedForeground).containerRelativeFrame(
                .horizontal
              ) { width, _ in width * 0.36 }
              Text(line.value)
              Spacer()
              Image(systemName: "chevron.right").font(.caption).accessibilityHidden(true)
            }.font(.headline).frame(minHeight: 44)
          }
        }
        if !q.header.isEmpty {
          let heading = Text(q.heading ?? "").fontWeight(.medium)
          let progress = Text(q.progress ?? "").fontWeight(.semibold).foregroundColor(
            Tokens.mutedForeground)
          Text("\(heading)\(progress)").font(.body)
        }
        ForEach(q.markdown.indices, id: \.self) { i in
          BlockView(block: emphasized(q.markdown[i])).fontWeight(.semibold).tracking(-0.34)
        }
        if !card.prompt.detail.isEmpty {
          Text(card.prompt.detail).font(.footnote).foregroundStyle(Tokens.mutedForeground)
        }
        ForEach(q.options) { option in
          Tile(
            label: option.label, detail: option.detail, picked: q.selected.contains(option.id),
            filled: q.busy && q.selected.contains(option.id)
          ) {
            card.taps += 1
            act("tap", option.id)
          }
        }
        if let field = q.field {
          AnswerField(card: card, field: field, other: !q.options.isEmpty, action: q.fieldAction).id(
            q.id)
        } else if q.id != nil {
          Tile(label: t("Other…"), other: true) { act("openOther") }
        }
        if q.skip {
          HStack {
            Spacer()
            Button(t("Skip")) { act("skip") }.cardType(14).foregroundStyle(Tokens.mutedForeground)
              .frame(minHeight: 44)
          }
        }
        if let primary = q.primary {
          Action(label: card.busy ? t("Sending…") : primary) { act("confirm") }
        }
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
  let action: QuestionView.FieldAction
  @FocusState private var focused: Bool
  @State private var typed: String?
  var body: some View {
    HStack {
      TextField(
        other ? t("Other…") : t("Type your answer"),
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
      .accessibilityLabel(other ? t("Other answer") : t("Answer"))
      .focused($focused)
      .submitLabel(action == .send ? .send : .next)
      .onSubmit { Task { await card.intent("confirm") } }
      Button {
        Task { await card.intent("confirm") }
      } label: {
        Image(systemName: action == .next ? "checkmark" : "arrow.up").cardType(14, .semibold).frame(
          width: 32, height: 32
        ).foregroundStyle(
          Tokens.primaryForeground
        ).background(Tokens.primary, in: Circle())
      }.accessibilityLabel(action == .send ? t("Send") : t("Next")).opacity(field.canSend ? 1 : 0.3).disabled(!field.canSend)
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
    Text(card.prompt.title).cardTitle(card.prompt.key.isEmpty)
    if !card.prompt.detail.isEmpty {
      Text(card.prompt.detail).font(.footnote).foregroundStyle(Tokens.mutedForeground)
    }
    if !card.prompt.key.isEmpty {
      ForEach(card.prompt.actions) { option in
        if option.id == "_dismissed" {
          Action(label: option.label, kind: "deny") { Task { await card.send(option.id) } }
        } else {
          Tile(label: option.label, filled: card.pending == option.id) {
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
  @Binding var secret: String
  var body: some View {
    Text(card.prompt.title).cardTitle(card.prompt.key.isEmpty)
    if !card.prompt.detail.isEmpty {
      Text(card.prompt.detail).font(.footnote).foregroundStyle(Tokens.mutedForeground)
    }
    if !card.prompt.key.isEmpty {
      SecureField(label, text: $secret).textContentType(.none).autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .font(.callout).padding(.horizontal, 14).padding(.vertical, 10).frame(minHeight: 44)
        .overlay(
          RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.outline)
        )
        .onSubmit { save() }
      Action(label: card.busy ? t("Saving…") : t("Save")) { save() }.disabled(secret.isEmpty).padding(.top, 8)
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
    if p.kind != "routine" && p.kind != "channel" {
      HStack(spacing: 8) {
        if !p.key.isEmpty { Circle().fill(Tokens.foreground).frame(width: 6, height: 6) }
        Text(t("Needs your call"))
      }.font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
    }
    Text(
      p.kind == "bot" && card.edited ? t("Create bot “{name}”?", ["name": card.fields["name"] ?? ""]) : p.title
    ).cardTitle(p.key.isEmpty).accessibilityAddTraits(.isHeader)
    if let channel = p.channel {
      VStack(alignment: .leading, spacing: 4) {
        if let space = channel.space { Text(space).foregroundStyle(Tokens.mutedForeground) }
        Label(channel.name, systemImage: "number").font(.caption.weight(.semibold))
        if let section = channel.section { Text(section).foregroundStyle(Tokens.mutedForeground) }
        Text(channel.bots).foregroundStyle(Tokens.mutedForeground)
        Text(channel.brief).fixedSize(horizontal: false, vertical: true)
      }.font(.footnote).padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.border, lineWidth: 0.5))
    } else if let r = p.routine {
      VStack(alignment: .leading, spacing: 4) {
        Label(r.name, systemImage: "repeat").font(.caption.weight(.semibold))
        Text(r.schedule).foregroundStyle(Tokens.mutedForeground)
        Text(r.prompt)
        if r.notify { Text(t("Notifies you each run")).foregroundStyle(Tokens.mutedForeground) }
      }.font(.footnote).padding(.horizontal, 12).padding(.vertical, 10).frame(
        maxWidth: .infinity, alignment: .leading
      )
      .overlay(
        RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(
          Tokens.border, lineWidth: 0.5))
    } else if p.kind == "bot" && card.edited {
      VStack(alignment: .leading) {
        Text(t("Instructions")).font(.caption).foregroundStyle(Tokens.mutedForeground)
        Text(card.fields["instructions"] ?? "")
      }
      if let detail = p.readonly, !detail.isEmpty { Text(detail).font(.subheadline) }
    } else if !p.detail.isEmpty {
      Text(p.detail).font(.footnote).foregroundStyle(Tokens.mutedForeground).fixedSize(
        horizontal: false, vertical: true)
    }
    if !p.key.isEmpty {
      ForEach(p.actions) { option in
        Action(
          label: card.pending == option.id ? t("Sending…") : option.label, kind: option.id,
          lock: option.id == "allow" && p.kind != "routine" && p.kind != "channel"
        ) { Task { await card.send(option.id) } }.disabled(
          option.id == "allow" && card.invalid != nil
        ).padding(.top, option.id == "allow" ? 8 : 0)
        if option.id == "allow" && !p.fields.isEmpty {
          Action(label: t("Edit"), kind: "deny") { edit = true }
        }
      }
    }
  }
}

private struct Mail: View {
  let route: FollowRoute?
  let card: Decision
  @Binding var edit: Bool
  var body: some View {
    let p = card.prompt
    let message = card.fields["text"] ?? ""
    HStack(spacing: 8) {
      Label(p.app ?? "", systemImage: p.chat == true ? "message" : "envelope")
      Spacer()
      if edit || card.edited || !p.detail.isEmpty {
        Circle().frame(width: 6, height: 6)
        Text(edit ? t("Editing") : !p.detail.isEmpty ? t("Not sent") : t("Edited"))
      }
    }.font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
    VStack(alignment: .leading, spacing: 8) {
      MailLine(role: "from", label: t("From"), value: p.account ?? "", owner: p.owner ?? "")
      ForEach(p.fields) { field in
        let value = card.fields[field.id] ?? field.value
        if field.id != "text" && !value.isEmpty { MailLine(role: field.id, label: field.label, value: value) }
      }
    }
    Button {
      edit = true
    } label: {
      ZStack(alignment: .topTrailing) {
        Text(message).frame(maxWidth: .infinity, alignment: .leading).padding(
          .trailing, 24)
        if !p.key.isEmpty {
          Image(systemName: "pencil").cardType(14).foregroundStyle(Tokens.mutedForeground)
        }
      }.padding(.horizontal, 16).padding(.vertical, 12).background(
        Tokens.well, in: RoundedRectangle(cornerRadius: Tokens.linkRadius))
    }.accessibilityLabel(t("Edit")).accessibilityValue(message)
    if !p.detail.isEmpty { Text(p.detail).font(.footnote).foregroundStyle(Tokens.mutedForeground) }
    if !p.key.isEmpty {
      HStack(spacing: 8) {
        Button {
          card.discard()
        } label: {
          disc("trash")
        }.accessibilityLabel(t("Discard"))
        ShareLink(item: message) { disc("square.and.arrow.up") }
          .accessibilityLabel(t("Share"))
        if let send = p.actions.first(where: { $0.id == "allow" }) {
          if p.reconnect == true && !card.reconnectOpened, let route {
            Action(label: send.label, height: Tokens.mobileAction) {
              guard card.selectSpace(card.space) != nil else { return }
              card.reconnectOpened = true
              route.integrations = true
            }
          } else {
            Action(
              label: card.pending == "allow" ? t("Sending…") : p.reconnect == true ? t("Try again") : send.label,
              lock: true, height: Tokens.mobileAction
            ) { Task { await card.send("allow") } }.disabled(card.invalid != nil)
          }
        }
      }.padding(.top, 4)
    }
  }
  private func disc(_ icon: String) -> some View {
    Image(systemName: icon).cardType(icon == "trash" ? 15 : 17).frame(
      width: Tokens.mobileAction, height: Tokens.mobileAction
    )
    .background(Tokens.secondary, in: Circle())
  }
}
private struct MailLine: View {
  let role, label, value: String
  var owner: String?
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
      : AnyLayout(HStackLayout(spacing: 0))
    layout {
      Text(label).foregroundStyle(Tokens.mutedForeground).frame(
        width: size.isAccessibilitySize ? nil : 72, alignment: .leading)
      HStack(spacing: 6) {
        if let owner {
          Text(owner.isEmpty ? "?" : String(owner.prefix(1))).font(.caption).frame(
            width: 24, height: 24
          ).foregroundStyle(Tokens.primaryForeground).background(Tokens.primary, in: Circle()).accessibilityHidden(true)
          if !owner.isEmpty { Text(owner).fontWeight(.medium) }
        }
        if !value.isEmpty {
          Text(
            verbatim: value.contains("@")
              ? value.map(String.init).joined(separator: "\u{200B}") : value
          )
          .fontWeight(role == "to" ? .medium : nil)
          .foregroundStyle(role == "from" ? Tokens.mutedForeground : Tokens.foreground)
          .accessibilityLabel(value)
        }
      }
    }.font(.subheadline).frame(minHeight: 24).accessibilityElement(children: .combine)
  }
}
private struct SentDraft: View {
  let prompt: Prompt
  let to: String
  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Image(systemName: "checkmark").frame(width: 32, height: 32).foregroundStyle(Tokens.primaryForeground)
        .background(Tokens.success, in: Circle())
      VStack(alignment: .leading) {
        HStack {
          Text(t("Sent")).font(.headline)
          Spacer()
          if let at = prompt.sentAt,
            let date = try? Date(
              at, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: at.contains(".")))
          {
            Text(date, style: .time).font(.caption).foregroundStyle(Tokens.mutedForeground)
          }
        }
        Text(t("to {name}", ["name": to])).cardType(13).foregroundStyle(Tokens.mutedForeground).lineLimit(1)
        HStack {
          Image(systemName: prompt.chat == true ? "message" : "envelope")
            .cardType(16).foregroundStyle(Tokens.mutedForeground)
          Text(prompt.sentLine ?? "").font(.subheadline)
        }.padding(.top, 8)
      }
    }
  }
}

private struct EditDecision: View {
  let card: Decision
  @Environment(\.dismiss) private var dismiss
  @State private var opening: [String: String] = [:]
  @State private var expanded = false
  @State private var saving = false
  var body: some View {
    let folded = card.prompt.fields.filter {
      $0.editable && ["cc", "bcc"].contains($0.id) && $0.value.isEmpty
        && (opening[$0.id] ?? "").isEmpty
    }
    NavigationStack {
      Form {
        if let reason = card.invalid { Text(reason).foregroundStyle(Tokens.destructive) }
        ForEach(card.prompt.fields.filter(\.editable)) { f in
          if expanded || !folded.contains(f) {
            Section(f.label) {
              TextField(
                f.label,
                text: Binding(
                  get: { card.fields[f.id] ?? f.value },
                  set: {
                    card.fields[f.id] = $0
                    card.invalid = nil
                  }), axis: f.id == "text" || f.id == "instructions" ? .vertical : .horizontal
              )
              .accessibilityLabel(f.label).textInputAutocapitalization(
                f.id == "text" ? .sentences : .never
              ).autocorrectionDisabled(f.id != "text")
            }
          }
        }
        if !expanded && !folded.isEmpty {
          Button(folded.map(\.label).joined(separator: "/")) { expanded = true }
        }
        if let detail = card.prompt.readonly, !detail.isEmpty { Text(detail) }
      }.navigationTitle(card.prompt.kind == "bot" ? t("Create bot") : t("Edit message"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(t("Cancel")) {
              card.fields = opening
              card.invalid = nil
              dismiss()
            }
          }
          ToolbarItem(placement: .confirmationAction) {
            Button(t("Done")) {
              saving = true
              Task {
                if await card.validate() {
                  card.error = nil
                  dismiss()
                }
                saving = false
              }
            }.disabled(saving || (card.prompt.kind == "bot"
              && (card.fields["name"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
          }
        }
    }.onAppear { opening = card.fields }
      .onChange(of: card.prompt) { old, next in
        // Cancel restores local edits made before opening, plus any fresh server fields.
        opening = Dictionary(uniqueKeysWithValues: next.fields.map { field in
          let previous = old.fields.first { $0.id == field.id }
          if field.editable, previous?.editable == true, let value = opening[field.id],
            value != previous?.value { return (field.id, value) }
          return (field.id, field.value)
        })
      }.interactiveDismissDisabled(card.fields != opening)
  }
}
