import SwiftUI

/// Someone or something a message can name, as the engine words it.
struct Mention: Codable, Hashable {
  enum Kind: String, Codable { case bot, group, routine, connector, everyone }
  let kind: Kind
  let id, name: String
  let subtitle, color, botId, connectionId, authStatus: String?
  var key: String { "\(kind.rawValue):\(id)" }
}

/// Where the picked names of a draft stand, counted in UTF-16 as the field does.
struct Names: Equatable {
  var draft = ""
  var ranges: [NSRange] = []
}

/// The names picked in a draft, and the list offered for the one being typed. The engine holds the
/// rules and answers a moment after each key, which never waits for it.
@MainActor @Observable final class Mentions {
  private(set) var options: [Mention] = []
  private(set) var names = Names()
  @ObservationIgnored private(set) var picked: [Mention] = []
  @ObservationIgnored private weak var talk: Conversation?
  @ObservationIgnored private var caret: Int?
  /// The draft or the caret changed since the engine was last asked.
  @ObservationIgnored private var behind = false
  @ObservationIgnored private var reading = false
  @ObservationIgnored private var stocking = false

  init(_ talk: Conversation) { self.talk = talk }

  /// Follows the draft and its caret, which is nil while text is selected.
  func read(at caret: Int?) {
    guard let talk else { return }
    self.caret = caret
    behind = !picked.isEmpty || talk.draft.contains("@")
    guard behind else { return show([], Names()) }
    guard !reading else { return }
    reading = true
    Task {
      while behind { await catchUp() }
      reading = false
    }
  }

  private func catchUp() async {
    behind = false
    guard let talk else { return }
    let draft = talk.draft
    guard
      let found = try? await talk.session?.engine?.mentions(
        talk.chat, draft, caret: caret, picked: picked),
      !behind, draft == talk.draft
    else { return }
    picked = found.picked
    show(
      talk.dictation.on ? [] : found.options,
      Names(draft: draft, ranges: found.names.map { NSRange(location: $0.start, length: $0.length) }))
  }

  private func show(_ options: [Mention], _ names: Names) {
    if self.options != options { self.options = options }
    if self.names != names { self.names = names }
  }

  /// Puts a name of the list in place of the one being typed.
  func choose(_ mention: Mention) async {
    guard let talk else { return }
    let draft = talk.draft
    let caret = caret
    guard
      let next = try? await talk.session?.engine?.mention(
        draft, caret: caret, picked: picked, chosen: mention)
    else { return }
    // A key pressed meanwhile counts: the name goes where it is typed now.
    guard draft == talk.draft, caret == self.caret else { return await choose(mention) }
    close()
    picked = next.picked
    talk.place(next.draft, caret: next.caret)
  }

  func close() { show([], names) }

  /// The draft left, and its names with it.
  func clear() {
    picked = []
    read(at: nil)
  }

  /// Puts back those of a draft that came back.
  func restore(_ mentions: [Mention]) {
    picked = mentions + picked.filter { one in !mentions.contains { $0.key == one.key } }
    read(at: nil)
  }

  /// Reads what the conversation's space offers beside its bots and groups. A part that cannot be
  /// read is left out, as in Expo.
  func stock() async {
    guard !stocking, let talk, let session = talk.session, let engine = session.engine else { return }
    stocking = true
    defer { stocking = false }
    let chat = talk.chat
    guard let reads = try? await engine.sources(chat) else { return }
    let answers = await withTaskGroup(of: (Int, String).self) { group in
      for (index, read) in reads.enumerated() {
        group.addTask { @MainActor in
          (index, (try? await session.ask(for: chat, { _ in read }, then: { $1 })) ?? "")
        }
      }
      var answers = [String](repeating: "", count: reads.count)
      for await (index, answer) in group { answers[index] = answer }
      return answers
    }
    guard session.engine === engine, (try? await engine.stock(chat, answers)) != nil else { return }
    if !options.isEmpty || talk.draft.contains("@") { read(at: caret) }
  }
}

/// Expo's list above the field: ten names at most, a mark and a line of detail each. It scrolls when
/// the keyboard and the largest text leave too little room.
struct MentionPicker: View {
  let mentions: Mentions
  @ScaledMetric(relativeTo: .subheadline) private var name = 14
  @ScaledMetric(relativeTo: .caption) private var detail = 12.5

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Tokens.banner)
    if !mentions.options.isEmpty {
      ScrollView {
        VStack(spacing: 0) {
          ForEach(mentions.options, id: \.key) { mention in
            Button {
              Task { await mentions.choose(mention) }
            } label: {
              row(mention)
            }
            .buttonStyle(Highlight())
            .accessibilityLabel("@\(mention.name)").accessibilityValue(mention.subtitle ?? "")
          }
        }
      }
      .scrollBounceBehavior(.basedOnSize)
      .background(Tokens.card).clipShape(shape)
      .overlay { shape.strokeBorder(Tokens.border) }
      .accessibilityElement(children: .contain).accessibilityIdentifier("mentions")
    }
  }

  private func row(_ mention: Mention) -> some View {
    HStack(alignment: .top, spacing: 10) {
      MentionMark(mention: mention)
      VStack(alignment: .leading, spacing: 2) {
        Text("@\(mention.name)").font(.system(size: name)).foregroundStyle(Tokens.foreground)
        if let subtitle = mention.subtitle {
          Text(subtitle).font(.system(size: detail)).foregroundStyle(Tokens.mutedForeground)
            .lineLimit(1)
        }
      }
      .multilineTextAlignment(.leading)
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 14).padding(.vertical, 10).contentShape(.rect)
  }

  private struct Highlight: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.background(configuration.isPressed ? Tokens.pressed : .clear)
    }
  }
}

private struct MentionMark: View {
  let mention: Mention
  @ScaledMetric(relativeTo: .subheadline) private var size = 16

  var body: some View {
    Group {
      switch mention.kind {
      case .routine: symbol("clock")
      case .connector: symbol("puzzlepiece.extension")
      case .group: letter("G")
      case .everyone: letter("@")
      case .bot:
        RoundedRectangle(cornerRadius: size / 4)
          .fill(mention.color.flatMap(Color.init(hex:)) ?? Tokens.mutedForeground)
      }
    }
    .frame(width: size, height: size)
  }
  private func symbol(_ name: String) -> some View {
    Image(systemName: name).resizable().scaledToFit().foregroundStyle(Tokens.mutedForeground)
  }
  private func letter(_ text: String) -> some View {
    Text(text).font(.system(size: size * 9 / 16)).foregroundStyle(Tokens.foreground)
      .frame(width: size, height: size).background(Tokens.muted, in: .circle)
  }
}

extension Color {
  /// A bot's color, as the server writes it: `#RRGGBB`.
  fileprivate init?(hex: String) {
    guard hex.count == 7, hex.hasPrefix("#"), let value = UInt32(hex.dropFirst(), radix: 16) else {
      return nil
    }
    self.init(
      red: Double(value >> 16) / 255, green: Double(value >> 8 & 255) / 255,
      blue: Double(value & 255) / 255)
  }
}
