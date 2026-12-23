import SwiftUI

/// One row of a conversation.
struct RowView: View {
  let row: Row
  /// The bot's name, for VoiceOver.
  let author: String

  var body: some View {
    VStack(spacing: 14) {
      if let marker = row.marker {
        Text(marker).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
          .padding(.top, 14)
      }
      content.frame(maxWidth: .infinity)
    }
    .padding(.top, row.marker == nil ? row.gap : 0)
  }

  @ViewBuilder private var content: some View {
    switch row.kind {
    case .user, .bot: message
    case .unsupported:
      HStack {
        Text(row.text).font(.subheadline).foregroundStyle(Tokens.mutedForeground)
          .padding(.horizontal, 16).padding(.vertical, 11)
          .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Tokens.border))
        Spacer(minLength: 0)
      }
    case .line:
      Text(row.text).font(.footnote).foregroundStyle(Tokens.mutedForeground).lineLimit(2)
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

  private var message: some View {
    let mine = row.kind == .user
    let who = mine ? "You" : author
    return HStack(spacing: 0) {
      if mine { Spacer(minLength: 72) }
      VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
        if let title = row.title {
          Text(title).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
        }
        if let quote = row.quote {
          Text(quote).font(.footnote).foregroundStyle(Tokens.mutedForeground).lineLimit(2)
        }
        VStack(alignment: .leading, spacing: 9) {
          ForEach(row.blocks.indices, id: \.self) { index in
            BlockView(block: row.blocks[index]).equatable()
          }
        }
        .foregroundStyle(mine ? Tokens.chatUserForeground : Tokens.foreground)
        .tint(mine ? Tokens.chatUserForeground : Tokens.foreground)
        .padding(.horizontal, 16).padding(.vertical, 11)
        .background(mine ? Tokens.chatUser : Tokens.chatBot, in: .rect(cornerRadius: 20))
        // The bubble grows a moment after its words, which must not show below it.
        .clipShape(.rect(cornerRadius: row.writing ? 20 : 0))
        if !row.reactions.isEmpty {
          HStack(spacing: 4) {
            ForEach(row.reactions, id: \.emoji) { reaction in
              Text(reaction.count > 1 ? "\(reaction.emoji) \(reaction.count)" : reaction.emoji)
                .font(.footnote).padding(.horizontal, 8).padding(.vertical, 4)
                .background(Tokens.chatBot, in: .capsule)
            }
          }
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel { words in
        Text(who)
        words
      }
      if !mine { Spacer(minLength: 64) }
    }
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
