import SwiftUI

/// One row of a conversation.
struct RowView: View {
  let row: Row
  /// The bot's name in a chat with one bot, for VoiceOver.
  let author: String
  var decision: Decision?
  var openReport: ((Row.Report) -> Void)?
  /// How many times each reaction appeared or grew while on screen, whoever sent it.
  @State private var pops: [String: Int] = [:]
  @Environment(\.accessibilityReduceMotion) private var reduced
  private var mine: Bool { row.kind == .user }
  /// Whose words these are, and the routine they report on.
  private var who: String {
    guard let speaker = row.speaker else { return mine ? t("You") : author }
    return [speaker.name, row.title].compactMap { $0 }.joined(separator: " · ")
  }

  var body: some View {
    VStack(spacing: 14) {
      if let marker = row.marker {
        Text(marker).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
          .padding(.top, 14)
      }
      reportedContent
    }
    .padding(.top, row.marker == nil ? row.gap : 0)
    .sensoryFeedback(.success, trigger: row.prompt) { old, next in
      old?.key.isEmpty == false && next?.key.isEmpty == true && old?.kind == next?.kind
        && next?.settled == true
    }
    .onChange(of: row.reactions) { old, new in
      guard !reduced else { return }
      for reaction in new
      where reaction.count > old.first(where: { $0.emoji == reaction.emoji })?.count ?? 0 {
        pops[reaction.emoji, default: 0] += 1
      }
    }
  }

  @ViewBuilder private var reportedContent: some View {
    if let report = row.activity?.report, let openReport {
      if row.kind == .failure {
        Button {
          openReport(report)
        } label: {
          content
        }.buttonStyle(.plain)
      } else {
        VStack(alignment: .leading, spacing: 4) {
          Button {
            openReport(report)
          } label: {
            Text(verbatim: report.title).font(Font.caption.weight(.bold)).foregroundStyle(Tokens.mutedForeground)
              .frame(minHeight: 44, alignment: .bottom)
          }.buttonStyle(.plain)
          content.frame(maxWidth: .infinity)
        }
      }
    } else {
      content.frame(maxWidth: .infinity)
    }
  }

  @ViewBuilder private var content: some View {
    switch row.kind {
    case .user, .person, .bot:
      if let computer = row.computer {
        reacted { signed { ComputerCard(card: computer) } }
      } else if let child = row.activity?.child {
        reacted { signed { ChildCard(child: child) } }
      } else if let decision {
        reacted { signed { PromptView(card: decision).id(decision.prompt.kind == "draft" ? decision.row : decision.prompt.key) } }
      } else {
        message
      }
    case .unsupported:
      reacted {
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
          .accessibilityLabel(t("Failed"))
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

  /// Puts a message's reactions under it, clear of its author's portrait.
  private func reacted(@ViewBuilder _ content: () -> some View) -> some View {
    VStack(alignment: mine ? .trailing : .leading, spacing: 6) {
      content()
      if !row.reactions.isEmpty {
        Wrap(trailing: mine) {
          ForEach(row.reactions, id: \.emoji) {
            ReactionPill(reaction: $0, pops: pops[$0.emoji] ?? 0)
          }
        }
        .padding(.leading, row.speaker == nil ? 0 : Tokens.message + 8)
      }
    }
    .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
  }

  private func name(of speaker: Speaker) -> Text {
    guard let title = row.title, row.activity?.report == nil else { return Text(speaker.name) }
    return Text("\(speaker.name)\(Text(" · \(title)").foregroundStyle(Tokens.mutedForeground))")
  }

  @ViewBuilder private var message: some View {
    // VoiceOver finds each thing that opens on its own.
    let table = row.blocks.contains {
      if case .table = $0 { return true }
      return false
    }
    if row.share == nil, row.files == nil, !table { drawn.spoken(by: who) } else { drawn }
  }

  private var drawn: some View {
    reacted {
      signed {
        if let share = row.share {
          VStack(alignment: mine ? .trailing : .leading, spacing: 6) {
            quote
            if let images = row.images {
              Span(share: share, ratio: Tokens.stackRatio) {
                ImagePile(images: images, author: who, mine: mine)
              }
            }
            if let widget = row.widget { WidgetCard(file: widget) }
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
    }
  }

  @ViewBuilder private var quote: some View {
    if let quote = row.quote {
      Text(quote).font(.footnote).foregroundStyle(Tokens.mutedForeground).lineLimit(2)
    }
  }

  private var words: some View {
    ForEach(row.blocks.indices, id: \.self) { index in
      BlockView(block: row.blocks[index], tableSource: row.tableSource,
        tableIndex: row.tableSource == nil ? 0 : row.blocks.prefix(index).filter {
          if case .table = $0 { return true }
          return false
        }.count).equatable()
    }
  }

  private var bubble: some View {
    // A person's words, whoever they are, wear the user color.
    let person = row.kind != .bot
    return VStack(alignment: mine ? .trailing : .leading, spacing: row.quote == nil ? 4 : 6) {
      if let title = row.title, row.speaker == nil, row.activity?.report == nil {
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

/// Expo's `ReactionPill`: it pops each time `pops` counts one more.
private struct ReactionPill: View {
  let reaction: Reaction
  let pops: Int
  /// Expo's line of the same type, a little taller than the system's.
  @ScaledMetric(relativeTo: .footnote) private var line = 18

  var body: some View {
    Text(reaction.count > 1 ? "\(reaction.emoji) \(reaction.count.formatted(.number.locale(Language.shared.locale)))" : reaction.emoji)
      .font(.footnote).foregroundStyle(Tokens.foreground).lineLimit(1)
      .frame(minHeight: line).padding(.horizontal, 8).padding(.vertical, 2)
      .background(Tokens.muted, in: .capsule)
      .overlay { Capsule().strokeBorder(Tokens.border, lineWidth: Tokens.hairline) }
      .keyframeAnimator(initialValue: 1.0, trigger: pops) { pill, scale in
        pill.scaleEffect(scale)
      } keyframes: { _ in
        MoveKeyframe(0)
        CubicKeyframe(1.25, duration: 0.12)
        CubicKeyframe(1, duration: 0.12)
      }
  }
}

/// Side by side, then on further lines.
private struct Wrap: Layout {
  let trailing: Bool
  private let gap: CGFloat = 4

  private func lines(_ sizes: [CGSize], in width: CGFloat) -> [Range<Int>] {
    var lines: [Range<Int>] = []
    var filled: CGFloat = 0
    for (index, size) in sizes.enumerated() {
      filled += gap + size.width
      if let line = lines.last, filled <= width {
        lines[lines.count - 1] = line.lowerBound..<index + 1
      } else {
        lines.append(index..<index + 1)
        filled = size.width
      }
    }
    return lines
  }
  private func size(of line: ArraySlice<CGSize>) -> CGSize {
    CGSize(
      width: line.map(\.width).reduce(-gap) { $0 + $1 + gap }, height: line.map(\.height).max() ?? 0)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    let lines = lines(sizes, in: proposal.width ?? .infinity).map { size(of: sizes[$0]) }
    return CGSize(
      width: lines.map(\.width).max() ?? 0,
      height: lines.map(\.height).reduce(-gap) { $0 + $1 + gap })
  }
  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    var y = bounds.minY
    for line in lines(sizes, in: bounds.width) {
      let whole = size(of: sizes[line])
      var x = trailing ? bounds.maxX - whole.width : bounds.minX
      for index in line {
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: .unspecified)
        x += sizes[index].width + gap
      }
      y += whole.height + gap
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

/// A bot's portrait, alive while it writes, or a person's photo or initials.
struct SpeakerMark: View {
  @Environment(\.displayScale) private var scale
  @State private var photo: (value: String, image: UIImage)?
  private var edge: Int { Int(ceil(size * scale)) }
  @Environment(\.shelf) private var shelf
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
        .overlay {
          if let value = speaker.image,
            let image = photo?.value == value ? photo?.image : shelf?.media?.heldProfile(value, edge: edge)
          {
            Image(uiImage: image).resizable().scaledToFill().clipShape(Circle())
          }
        }
        .task(id: speaker.image) {
          guard let value = speaker.image,
            let image = await shelf?.media?.profile(value, edge: edge), !Task.isCancelled
          else { return }
          photo = (value, image)
        }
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
  var tableSource: String?
  var tableIndex = 0

  var body: some View {
    switch block {
    case .text(let line):
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        if let marker = line.marker { Text(marker).monospacedDigit() }
        if line.icons.isEmpty { Text(line.text) } else { MentionLine(line: line) }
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
      TableButton(rows: rows, source: tableSource, index: tableIndex)
    case .image(let url, let alt): MarkdownPicture(url: url, alt: alt).id(url)
    case .rule: Tokens.border.frame(height: 1)
    }
  }

  private struct TableButton: View {
    let rows: [[AttributedString]]
    let source: String?
    let index: Int
    @Environment(\.shelf) private var shelf
    var body: some View {
      ScrollView(.horizontal) {
        if let shelf, rows.count > 1 {
          Button { shelf.table(rows, source: source, index: index) } label: { grid }
            .buttonStyle(.plain).accessibilityLabel(Text(t("Table")) + Text(", ") + Text(rows.count == 2 ? t("1 row") : t("{count} rows", ["count": rows.count - 1])))
            .accessibilityHint(t("Opens the full table"))
        } else { grid }
      }
    }

    private var grid: some View {
      Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 8) {
        ForEach(rows.indices, id: \.self) { index in
          if index > 0 { Divider() }
          GridRow {
            ForEach(rows[index].indices, id: \.self) { column in
              Text(rows[index][column]).fontWeight(index == 0 ? .semibold : nil)
                .lineLimit(shelf == nil ? nil : (index == 0 || rows[index].count > 3 ? 2 : 3))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: shelf == nil ? nil : 220, alignment: .leading)
            }
          }
        }
      }.font(.subheadline).fixedSize()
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

private struct MentionLine: View {
  let line: Block.Line
  @Environment(\.shelf) private var shelf
  @Environment(\.displayScale) private var scale
  @State private var images: [Artifact: UIImage] = [:]
  private var pixels: CGSize { CGSize(width: 16 * scale, height: 16 * scale) }

  private func icon(_ artifact: Artifact?) -> Image {
    guard let artifact,
      let cg = (images[artifact] ?? shelf?.media?.held(artifact, filling: pixels, .whole))?.cgImage
    else { return Image(systemName: "link") }
    return Image(uiImage: UIImage(
      cgImage: cg, scale: CGFloat(max(cg.width, cg.height)) / 16, orientation: .up))
  }

  private var content: Text {
    let text = line.text
    var start = text.startIndex
    var result = Text("")
    for run in text.runs {
      guard let url = run.link, let artifact = line.icons[url] else { continue }
      let before = Text(AttributedString(text[start..<run.range.lowerBound]))
      let mark = Text(icon(artifact)).font(.system(size: 10, weight: .bold))
      let words = Text(AttributedString(text[run.range]))
      result = Text("\(result)\(before)\(mark)\u{00a0}\(words)")
      start = run.range.upperBound
    }
    return Text("\(result)\(Text(AttributedString(text[start...])))")
  }

  var body: some View {
    content.task(id: line.icons) {
      guard let shelf, let media = shelf.media else { return }
      let chat = shelf.chat, size = pixels
      await withTaskGroup(of: (Artifact, UIImage?).self) { group in
        var loaded: [Artifact: UIImage] = [:]
        for artifact in Set(line.icons.values.compactMap({ $0 })) {
          if let cached = media.held(artifact, filling: size, .whole) {
            loaded[artifact] = cached
            continue
          }
          group.addTask {
            (artifact, try? await media.picture(artifact, in: chat, filling: size, .whole))
          }
        }
        for await (artifact, image) in group { loaded[artifact] = image }
        if !Task.isCancelled { images = loaded }
      }
    }
  }
}
