import SwiftUI

/// Someone or something a message can name, as the engine words it.
struct Mention: Codable, Hashable {
  enum Kind: String, Codable { case bot, group, routine, connector, everyone }
  let kind: Kind
  let id, name: String
  let subtitle, color, botId, connectionId, authStatus: String?
  var key: String { "\(kind.rawValue):\(id)" }
}

/// A name picked in the draft: where it stands, its `@` included, counted in UTF-16 as the field
/// does.
struct Pick: Equatable {
  let mention: Mention
  var range: NSRange
  /// Names what sending it starts, so a routine that ran is not run again by the next try.
  let run: UUID
}

/// The names picked in a draft, and the list offered for the one being typed. Picks follow each
/// change of the draft at once. The engine holds the rules of the list and answers a moment after
/// each key, which never waits for it.
@MainActor @Observable final class Mentions {
  var writing: Writing? { talk?.writing }
  private(set) var options: [Mention] = []
  private(set) var picks: [Pick] = []
  @ObservationIgnored private weak var talk: Conversation?
  @ObservationIgnored private var caret: Int?
  /// The draft or the caret changed since the engine was last asked.
  @ObservationIgnored private var behind = false
  @ObservationIgnored private var reading = false
  @ObservationIgnored private var stocking = false

  init(_ talk: Conversation) { self.talk = talk }

  /// Moves the picks after a change of the draft, which put `length` units in `range`. One it
  /// touched is only words from now on, and so is one that no longer stands apart.
  func follow(_ range: NSRange, by length: Int, in draft: String) {
    guard !picks.isEmpty else { return }
    let text = draft as NSString
    picks = picks.compactMap { pick in
      var pick = pick
      if range.upperBound <= pick.range.location {
        pick.range.location += length - range.length
      } else if range.location < pick.range.upperBound {
        return nil
      }
      let apart = !text.joins(pick.range.location - 1) && !text.joins(pick.range.upperBound)
      return apart ? pick : nil
    }
  }

  /// Offers names for the one typed at the caret, which is nil while text is selected.
  func read(at caret: Int?) {
    self.caret = caret
    writing?.read(caret)
    behind = caret != nil && talk?.draft.contains("@") == true
    guard behind else { return show([]) }
    guard !reading else { return }
    reading = true
    Task {
      while behind { await catchUp() }
      reading = false
    }
  }

  private func catchUp() async {
    behind = false
    guard let talk, let caret else { return }
    let draft = talk.draft
    guard
      let found = try? await talk.session?.engine?.mentions(
        talk.chat, draft, caret: caret, past: picks.map(\.range.location)),
      !behind, draft == talk.draft, caret == self.caret
    else { return }
    show(talk.dictation.on ? [] : found)
  }

  private func show(_ options: [Mention]) {
    if self.options != options { self.options = options }
  }

  /// Puts a name of the list in place of the one being typed.
  func choose(_ mention: Mention) async {
    guard let talk, let caret else { return }
    let draft = talk.draft
    guard let next = try? await talk.session?.engine?.mention(draft, caret: caret, mention)
    else { return }
    // A key pressed meanwhile counts: the name goes where it is typed now.
    guard draft == talk.draft, caret == self.caret else { return await choose(mention) }
    talk.place(next.words, over: NSRange(next.start..<next.end))
    let run = picks.first { $0.mention.key == mention.key }?.run ?? UUID()
    let range = NSRange(location: next.start, length: 1 + mention.name.utf16.count)
    picks.append(Pick(mention: mention, range: range, run: run))
    picks.sort { $0.range.location < $1.range.location }
    close()
  }

  func close() { show([]); writing?.hide() }

  /// The draft left, and its names with it.
  func clear() {
    picks = []
    read(at: nil)
  }

  /// Puts back those of a draft that came back at the start.
  func restore(_ earlier: [Pick]) { picks = earlier + picks }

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
    read(at: caret)
  }
}

extension NSString {
  /// Whether a name could go on with the character there, as the shared rules read it: a letter, a
  /// digit, `_` or `-`.
  fileprivate func joins(_ index: Int) -> Bool {
    guard index >= 0, index < length else { return false }
    // Some letters take two units, and `index` may be on either.
    let first = UTF16.isTrailSurrogate(character(at: index)) ? max(0, index - 1) : index
    let units = NSRange(first..<min(length, first + 2))
    guard let one = substring(with: units).unicodeScalars.first else { return false }
    if one == "_" || one == "-" { return true }
    switch one.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
      .decimalNumber, .letterNumber, .otherNumber:
      return true
    default: return false
    }
  }

  /// The one stretch in which `next` differs, and what it holds there.
  func change(to next: NSString) -> (range: NSRange, words: String) {
    let most = min(length, next.length)
    var start = 0
    while start < most, character(at: start) == next.character(at: start) { start += 1 }
    var end = 0
    while end < most - start,
      character(at: length - 1 - end) == next.character(at: next.length - 1 - end)
    { end += 1 }
    return (
      NSRange(start..<(length - end)),
      next.substring(with: NSRange(start..<(next.length - end)))
    )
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
    let choices = mentions.writing?.options ?? []
    if !mentions.options.isEmpty || !choices.isEmpty {
      ScrollView {
        VStack(spacing: 0) {
          ForEach(choices) { option in
            Button { mentions.writing?.choose(option) } label: {
              HStack {
                Image(systemName: option.action == nil ? "cube" : "gearshape").foregroundStyle(Tokens.mutedForeground)
                VStack(alignment: .leading) {
                  Text(option.name).font(.subheadline).foregroundStyle(Tokens.foreground)
                  if let detail = option.detail {
                    Text(detail).font(.caption).lineLimit(1).foregroundStyle(Tokens.mutedForeground)
                  }
                }
                Spacer()
              }.padding(.horizontal, 14).frame(minHeight: 44).contentShape(.rect)
            }.buttonStyle(Highlight())
              .accessibilityLabel(option.action == nil ? t("Skill {name}", ["name": option.name]) : option.name)
          }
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
