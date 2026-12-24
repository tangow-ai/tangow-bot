import SwiftUI

/// Home's measures, those of `apps/mobile/components/home/styles.ts`.
private enum Measure {
  static let margin: CGFloat = 16
  static let object: CGFloat = 26
  static let mark: CGFloat = 40
  static let gap: CGFloat = 12
  static let row: CGFloat = 56
  static let section: CGFloat = 20
}

struct Home: View {
  let session: Session
  /// Counts the taps on Home while it is open.
  let taps: Int
  @Binding var settings: Bool
  /// The tab bar, for Home's page to carry while Settings slides over it, as in Expo.
  let bar: () -> Bar
  @State private var path: [Chat] = []
  @State private var position = ScrollPosition(edge: .top)
  @State private var today = Date.now
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        LazyVStack(spacing: 0) {
          ForEach(session.sections ?? []) {
            SectionBlock(section: $0, today: today, session: session)
          }
        }
        .padding(.bottom, Measure.section + 12)
        .animation(reduced ? nil : .smooth(duration: 0.25), value: session.sections?.map(\.folded))
      }
      .scrollPosition($position)
      .onAmbient(header: true)
      .overlay {
        if session.error == nil {
          if let sections = session.sections {
            if sections.isEmpty {
              ContentUnavailableView(
                "No conversations yet", systemImage: "bubble.left.and.bubble.right")
            }
          } else {
            ProgressView("Loading…")
          }
        }
      }
      // Room of its own, so the last chats can be scrolled clear of it.
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if let error = session.error {
          Button {
            Task { await session.refresh() }
          } label: {
            VStack {
              Text(error).foregroundStyle(Tokens.destructive)
              Text("Try again.")
            }
          }.buttonStyle(.glass).padding(.bottom)
        }
      }
      .aboveBar()
      .overlay { if settings { bar() } }
      .navigationDestination(isPresented: $settings) { Settings(session: session) }
      .navigationDestination(for: Chat.self) { chat in
        ThreadView(conversation: session.conversation(with: chat))
      }
      .refreshable { await session.refresh() }
      .navigationTitle(session.space ?? "").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          AccountButton(initials: session.initials, action: { settings = true })
        }
      }
    }
    .onChange(of: taps) {
      if !path.isEmpty {
        path = []
      } else if reduced {
        position.scrollTo(edge: .top)
      } else {
        withAnimation { position.scrollTo(edge: .top) }
      }
    }
    // Midnight, or another time zone, changes what a time reads as.
    .onReceive(
      NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)
    ) { _ in today = .now }
  }
}

/// A section: its header, over the card of its rows.
private struct SectionBlock: View {
  let section: ChatSection
  let today: Date
  let session: Session

  var body: some View {
    VStack(spacing: 0) {
      if let title = section.title {
        Button {
          Task { await session.fold(section.id) }
        } label: {
          SectionHeader(section: section, title: title)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title).accessibilityValue(section.state)
        .accessibilityAddTraits(.isHeader)
      }
      if !section.rows.isEmpty { card.transition(.opacity) }
    }
    .padding(.top, Measure.section)
  }

  private var card: some View {
    let shape = RoundedRectangle(cornerRadius: Tokens.cardRadius)
    let edge = Tokens.inboxCardEdge
    return VStack(spacing: 0) {
      ForEach(section.rows) { chat in
        NavigationLink(value: chat) { ChatRow(chat: chat, today: today) }
          .buttonStyle(Dimming(opacity: 0.55))
          .overlay(alignment: .top) {
            if chat.id != section.rows.first?.id {
              Tokens.border.frame(height: Tokens.hairline)
                .padding(.leading, Measure.margin + Measure.mark + Measure.gap)
            }
          }
      }
    }
    .clipShape(shape)
    .background {
      shape.fill(Tokens.inboxCard.shadow(.drop(color: edge.lift, radius: edge.blur / 2, y: edge.y)))
    }
    .edge(edge, of: shape)
    .padding(.horizontal, Measure.margin)
  }
}

struct SectionHeader: View {
  let section: ChatSection
  let title: String
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    HStack(spacing: 8) {
      if let object = section.object {
        Image(uiImage: object).resizable().scaledToFit()
          .frame(width: Measure.object, height: Measure.object)
      }
      Text(title).font(.title3.weight(.bold)).foregroundStyle(Tokens.foreground)
        .lineLimit(size.isAccessibilitySize ? nil : 1).multilineTextAlignment(.leading)
      Spacer(minLength: 0)
      if section.news { Circle().fill(Tokens.foreground).frame(width: 10, height: 10) }
      Image(systemName: "chevron.down").font(.system(size: 14, weight: .medium))
        .foregroundStyle(Tokens.mutedForeground)
        .rotationEffect(.degrees(section.folded ? -90 : 0)).frame(width: 18, height: 18)
    }
    .padding(.horizontal, Measure.margin).padding(.top, 4).padding(.bottom, 6)
    .frame(minHeight: 44).contentShape(.rect)
  }
}

extension ChatSection {
  /// The clay object beside its name.
  var object: UIImage? { icon.flatMap { UIImage(named: $0 + ".webp") } }
}

func threadTime(_ raw: String, now: Date, calendar: Calendar) -> String? {
  guard
    let date = try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  else { return nil }
  let today = calendar.startOfDay(for: now)
  let day = calendar.startOfDay(for: date)
  let difference = calendar.dateComponents([.day], from: day, to: today).day ?? 0
  if difference <= 0 {
    return String(
      format: "%d:%02d", calendar.component(.hour, from: date),
      calendar.component(.minute, from: date))
  }
  if difference == 1 { return "Yesterday" }
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.calendar = calendar
  formatter.timeZone = calendar.timeZone
  let yearAgo = calendar.date(byAdding: .year, value: -1, to: today) ?? today
  formatter.dateFormat = difference < 7 ? "EEE" : day < yearAgo ? "MMM d, yyyy" : "MMM d"
  return formatter.string(from: date)
}

/// What stands for a chat in a list: a bot's portrait, or a group's `#`.
struct Mark: View {
  let chat: Chat

  var body: some View {
    if chat.isGroup {
      Text("#").font(.system(size: 26, weight: .semibold))
        .foregroundStyle(chat.fresh ? Tokens.foreground : Tokens.foregroundSubtle)
        .frame(width: Measure.mark, height: Measure.mark)
    } else {
      Portrait(character: chat.avatar, status: chat.status, working: chat.working)
    }
  }
}

/// One line per chat. What the row no longer shows, VoiceOver still reads.
struct ChatRow: View {
  let chat: Chat
  let today: Date
  @Environment(\.dynamicTypeSize) private var size
  var time: String? { chat.updatedAt.flatMap { threadTime($0, now: today, calendar: .current) } }

  var body: some View {
    let large = size.isAccessibilitySize
    let line =
      large
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
      : AnyLayout(HStackLayout(spacing: 8))
    HStack(spacing: Measure.gap) {
      Mark(chat: chat)
        .opacity(chat.muted ? 0.55 : 1)
      line {
        Text(chat.name).font(.body).fontWeight(chat.fresh ? .bold : .regular)
          .foregroundStyle(chat.muted ? Tokens.foregroundSubtle : Tokens.foreground)
          .lineLimit(large ? nil : 1).multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
        if let time {
          Text(time).font(.subheadline).monospacedDigit().fixedSize()
            .foregroundStyle(chat.fresh ? Tokens.foreground : Tokens.mutedForeground)
            .opacity(chat.muted ? 0.75 : 1)
        }
      }
    }
    .padding(.horizontal, Measure.margin).padding(.vertical, 8)
    .frame(minHeight: Measure.row).contentShape(.rect)
    .accessibilityElement()
    .accessibilityLabel(chat.spoken(at: time))
  }
}
