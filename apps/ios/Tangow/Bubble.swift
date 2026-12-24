import SwiftUI

/// One row of a conversation.
struct RowView: View {
  let row: Row
  /// The bot's name in a chat with one bot, for VoiceOver.
  let author: String
  var decision: Decision?
  private var mine: Bool { row.kind == .user }
  /// Whose words these are, and the routine they report on.
  private var who: String {
    guard let speaker = row.speaker else { return mine ? "You" : author }
    return [speaker.name, row.title].compactMap { $0 }.joined(separator: " · ")
  }

  var body: some View {
    VStack(spacing: 14) {
      if let marker = row.marker {
        Text(marker).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
          .padding(.top, 14)
      }
      content.frame(maxWidth: .infinity)
    }
    .padding(.top, row.marker == nil ? row.gap : 0)
    .sensoryFeedback(.success, trigger: row.prompt) { old, next in
      old?.key.isEmpty == false && next?.key.isEmpty == true && old?.kind == next?.kind
        && next?.settled == true
    }
  }

  @ViewBuilder private var content: some View {
    switch row.kind {
    case .user, .person, .bot:
      if let decision {
        signed { PromptView(card: decision).id(decision.prompt) }
      } else {
        message
      }
    case .unsupported:
      signed {
        HStack {
          Text(row.text).font(.subheadline).foregroundStyle(Tokens.mutedForeground)
            .padding(.horizontal, 16).padding(.vertical, 11)
            .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Tokens.border))
            .accessibilityLabel { words in
              if row.speaker != nil { Text(who) }
              words
            }
          Spacer(minLength: 0)
        }
      }
    case .line:
      HStack(spacing: 8) {
        if let symbol = row.questionLine {
          Image(systemName: symbol).font(.footnote).accessibilityHidden(true)
        }
        Text(row.text)
        if row.questionLine != nil { Spacer() }
      }.padding(.horizontal, row.questionLine != nil ? 16 : 0).font(
        row.questionLine != nil ? .subheadline : .footnote
      ).foregroundStyle(
        Tokens.mutedForeground
      ).lineLimit(row.questionLine != nil ? 1 : 2)
        .multilineTextAlignment(.center).padding(.vertical, 8)
    case .divider:
      HStack(spacing: 10) {
        rule
        Text(row.text).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
          .layoutPriority(1)
        rule
      }
    case .failure:
      HStack(spacing: 10) {
        Image(systemName: "xmark.circle.fill").foregroundStyle(Tokens.destructive)
          .accessibilityLabel("Failed")
        Text(row.text).font(.subheadline.weight(.medium))
        Spacer(minLength: 0)
        if let count = row.count {
          Text(count).font(.caption).foregroundStyle(Tokens.mutedForeground)
        }
      }
      .frame(minHeight: 44).accessibilityElement(children: .combine)
    }
  }

  private var rule: some View { Tokens.border.frame(height: 1) }

  /// Puts a group's message under its author's name and beside their portrait.
  @ViewBuilder private func signed(@ViewBuilder _ content: () -> some View) -> some View {
    if let speaker = row.speaker {
      Signed(name: row.named ? name(of: speaker) : nil) {
        if row.faced { SpeakerMark(speaker: speaker, live: row.writing) }
      } content: {
        content()
      }
    } else {
      content()
    }
  }

  private func name(of speaker: Speaker) -> Text {
    guard let title = row.title else { return Text(speaker.name) }
    return Text("\(speaker.name)\(Text(" · \(title)").foregroundStyle(Tokens.mutedForeground))")
  }

  @ViewBuilder private var message: some View {
    // VoiceOver finds each thing that opens on its own.
    if row.share == nil, row.files == nil { drawn.spoken(by: who) } else { drawn }
  }

  private var drawn: some View {
    VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
      signed {
        if let share = row.share {
          VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
            quote
            if let images = row.images {
              Span(share: share, ratio: Tokens.stackRatio) {
                ImagePile(images: images, author: who, mine: mine)
              }
            }
            if let card = row.card { CardView(card: card, author: who, share: share) }
          }
          .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
        } else {
          HStack(spacing: 0) {
            if mine { Spacer(minLength: 72) }
            bubble
            if !mine { Spacer(minLength: row.speaker == nil ? 64 : 40) }
          }
        }
      }
      if !row.reactions.isEmpty {
        HStack(spacing: 4) {
          ForEach(row.reactions, id: \.emoji) { reaction in
            Text(reaction.count > 1 ? "\(reaction.emoji) \(reaction.count)" : reaction.emoji)
              .font(.footnote).padding(.horizontal, 8).padding(.vertical, 4)
              .background(Tokens.chatBot, in: .capsule)
          }
        }
        .padding(.leading, row.speaker == nil ? 0 : Tokens.message + 8)
      }
    }
    .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
  }

  @ViewBuilder private var quote: some View {
    if let quote = row.quote {
      Text(quote).font(.footnote).foregroundStyle(Tokens.mutedForeground).lineLimit(2)
    }
  }

  private var words: some View {
    ForEach(row.blocks.indices, id: \.self) { index in
      BlockView(block: row.blocks[index]).equatable()
    }
  }

  private var bubble: some View {
    // A person's words, whoever they are, wear the user color.
    let person = row.kind != .bot
    return VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
      if let title = row.title, row.speaker == nil {
        Text(title).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
      }
      quote
      VStack(alignment: .leading, spacing: 9) {
        if let files = row.files {
          if !row.blocks.isEmpty {
            VStack(alignment: .leading, spacing: 9) { words }.spoken(by: who)
          }
          ForEach(files.indices, id: \.self) { FileRow(file: files[$0], author: who) }
        } else {
          words
        }
      }
      .foregroundStyle(person ? Tokens.chatUserForeground : Tokens.foreground)
      .tint(person ? Tokens.chatUserForeground : Tokens.foreground)
      .padding(.horizontal, 16).padding(.vertical, 11)
      .background(person ? Tokens.chatUser : Tokens.chatBot, in: .rect(cornerRadius: 20))
      // The bubble grows a moment after its words, which must not show below it.
      .clipShape(.rect(cornerRadius: row.writing ? 20 : 0))
    }
  }
}

extension View {
  /// Reads as one, after the name of its author.
  fileprivate func spoken(by who: String) -> some View {
    accessibilityElement(children: .combine).accessibilityLabel { words in
      Text(who)
      words
    }
  }
}

/// Expo's `MessageRow`: a column for the portrait, kept when there is none, and the name above.
struct Signed<Mark: View, Content: View>: View {
  let name: Text?
  @ViewBuilder let mark: Mark
  @ViewBuilder let content: Content
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    HStack(alignment: .bottom, spacing: 8) {
      ZStack { mark }.frame(width: Tokens.message)
      VStack(alignment: .leading, spacing: 1) {
        if let name {
          name.font(.footnote.weight(.medium)).foregroundStyle(Tokens.foreground)
            .lineLimit(size.isAccessibilitySize ? nil : 1).padding(.leading, 12).accessibilityHidden(true)
        }
        content
      }
    }
  }
}

/// A bot's portrait, alive while it writes, or a person's initials.
struct SpeakerMark: View {
  let speaker: Speaker
  let live: Bool
  var size = Tokens.message

  var body: some View {
    if let avatar = speaker.avatar {
      Portrait(character: avatar, status: live ? "running" : "", working: live, size: size)
    } else {
      Text(speaker.initials ?? "").font(.system(size: (size * 0.4).rounded(), weight: .semibold))
        .foregroundStyle(Tokens.chatUserForeground)
        .frame(width: size, height: size).background(Tokens.chatUser, in: .circle)
        .accessibilityHidden(true)
    }
  }
}

/// Up to three bots side by side, then how many more.
struct Members: View {
  let bots: [Speaker]
  private let size: CGFloat = 28

  var body: some View {
    HStack(spacing: -7) {
      ForEach(bots.prefix(3)) { SpeakerMark(speaker: $0, live: false, size: size) }
      if bots.count > 3 {
        Text("+\(bots.count - 3)").font(.system(size: 12, weight: .semibold))
          .foregroundStyle(Tokens.foreground).frame(width: size, height: size)
          .background(Tokens.muted, in: .circle)
          .overlay { Circle().strokeBorder(Tokens.background, lineWidth: 2) }
      }
    }
  }
}

/// Several bots in the place of one portrait, as in Expo's `GroupAvatar`.
struct Pile: View {
  let bots: [Speaker]

  var body: some View {
    let pair = bots.count == 2
    let size = (Tokens.message * (pair ? 0.65 : 0.54)).rounded()
    let places: [Alignment] =
      pair ? [.topLeading, .bottomTrailing] : [.top, .bottomLeading, .bottomTrailing]
    let shown = bots.count > 3 ? 2 : bots.count
    ZStack {
      ForEach(0..<shown, id: \.self) { index in
        SpeakerMark(speaker: bots[index], live: false, size: size)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: places[index])
      }
      if bots.count > 3 {
        Text("+\(bots.count - 2)").font(.system(size: 10, weight: .semibold))
          .foregroundStyle(Tokens.foreground).frame(width: size, height: size)
          .background(Tokens.muted, in: .circle)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
      }
    }
    .frame(width: Tokens.message, height: Tokens.message)
  }
}

struct BlockView: View, Equatable {
  let block: Block

  var body: some View {
    switch block {
    case .text(let line):
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        if let marker = line.marker { Text(marker).monospacedDigit() }
        Text(line.text)
      }
      .font(font(line.level)).lineSpacing(2)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.leading, CGFloat(max(0, line.depth - 1)) * 18)
      .padding(.leading, line.quoted ? 12 : 0)
      .overlay(alignment: .leading) {
        if line.quoted { Tokens.border.frame(width: 3).clipShape(.capsule) }
      }
    case .code(let code):
      ScrollView(.horizontal) {
        Text(code).font(.footnote.monospaced()).fixedSize().padding(12)
      }
      .scrollIndicators(.hidden)
      .background(Tokens.background, in: .rect(cornerRadius: 8))
    case .table(let rows):
      ScrollView(.horizontal) {
        Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
          ForEach(rows.indices, id: \.self) { index in
            if index > 0 { Divider() }
            GridRow {
              ForEach(rows[index].indices, id: \.self) { column in
                Text(rows[index][column]).fontWeight(index == 0 ? .semibold : nil)
              }
            }
          }
        }.font(.subheadline).fixedSize()
      }
      .scrollIndicators(.hidden)
    case .rule: Tokens.border.frame(height: 1)
    }
  }

  private func font(_ level: Int?) -> Font {
    switch level {
    case nil: .callout
    case 1: .title2.bold()
    case 2: .title3.bold()
    default: .headline
    }
  }
}
