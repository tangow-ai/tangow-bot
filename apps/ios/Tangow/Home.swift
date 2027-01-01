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
  @State private var path = NavigationPath()
  @State private var bot: Chat?
  @State private var route = FilingRoute()
  @State private var creating: GroupForm?
  @State private var progress = PageProgress()
  @State private var width: CGFloat = 0
  @State private var target = ScrollPosition(idType: String.self)
  @State private var today = Date.now
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if session.pages.isEmpty {
          Color.clear
        } else if session.pages.count == 1, let page = session.pages.first {
          SpaceList(
            page: page, session: session, today: today, taps: taps, active: path.isEmpty, bot: $bot)
        } else {
          ScrollView(.horizontal) {
            // Not lazy: iOS 27 sends a page that was let go back to its top.
            HStack(spacing: 0) {
              ForEach(session.homePages, id: \.self) { id in
                SpaceList(
                  page: session.pages.first { $0.id == id }, session: session, today: today,
                  taps: taps, active: path.isEmpty, bot: $bot
                )
                .containerRelativeFrame(.horizontal)
                .accessibilityHidden(id != session.homeID)
              }
            }.scrollTargetLayout()
          }
          .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
          .scrollIndicators(.hidden, axes: .horizontal)
          .scrollTargetBehavior(.paging)
          .modifier(StartingPage(session: session))
          .scrollPosition($target, anchor: .leading)
          .onScrollGeometryChange(for: CGFloat.self) { g in
            g.contentOffset.x / max(1, g.containerSize.width)
          } action: { _, value in
            progress.value = value
          }
          .onScrollPhaseChange { _, phase, context in
            if phase != .decelerating { progress.swiped = phase == .interacting }
            if phase == .idle, !settings, path.isEmpty, context.geometry.containerSize.width > 0 {
              let g = context.geometry
              let index = Int((g.contentOffset.x / max(1, g.containerSize.width)).rounded())
              if session.homePages.indices.contains(index) {
                session.chooseHome(session.homePages[index])
              }
            }
          }
          .onChange(of: session.homeID) { _, selected in
            if let selected, target.viewID(type: String.self) != selected {
              target.scrollTo(id: selected, anchor: .leading)
            }
          }
          .onChange(of: session.homePages, initial: true) {
            if let selected = session.homeID { target.scrollTo(id: selected, anchor: .leading) }
          }
        }
      }
      .environment(route)
      .sheet(item: $route.draft) { SectionEditor(session: session, draft: $0) }
      .navigationDestination(item: $route.organizing) { OrganizePage(session: session, space: $0) }
      .onGeometryChange(for: CGFloat.self) {
        $0.size.width
      } action: {
        width = $0
      }
      .onAmbient(header: true)
      .overlay {
        if session.error == nil && session.pages.isEmpty { ProgressView(t("Loading…")) }
      }
      // Room of its own, so the last chats can be scrolled clear of it.
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if let error = session.error {
          Button {
            Task { await session.refresh() }
          } label: {
            VStack {
              Text(error).foregroundStyle(Tokens.destructive)
              Text(t("Try again."))
            }
          }.buttonStyle(.glass).padding(.bottom)
        }
      }
      .aboveBar()
      .overlay { if settings { bar() } }
      .sheet(item: $creating) { form in
        NavigationStack {
          GroupPage(session, form) { chat in
            if creating === form { path.append(chat) }
          }.toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button(t("Cancel"), systemImage: "xmark") { creating = nil }
            }
          }
        }.tint(Tokens.primary)
      }
      .navigationDestination(item: $bot) { chat in
        if chat.isGroup, let space = chat.spaceId {
          GroupPage(session, session.form(.edit(chat.id), in: space))
        } else {
          BotPage(session, chat, settings: true)
        }
      }
      .navigationDestination(isPresented: $settings) {
        Settings(session: session) { source in
          settings = false
          path.append(source)
        }.id(session.selected)
      }
      .navigationDestination(for: MemoryRecord.Source.self) { source in
        MemoryChat(session: session, source: source)
      }
      .navigationDestination(for: Chat.self) { chat in
        ThreadView(conversation: session.conversation(with: chat), fromHome: true)
      }

      .navigationTitle(session.space ?? "").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if session.pages.count > 1 {
          ToolbarItem(placement: .principal) {
            SpaceMenu(
              session: session, progress: progress,
              width: max(0, width - 2 * (Measure.margin + 44 + 8))
            ) { id in
              session.chooseHome(id)
              withAnimation(reduced ? nil : .smooth) { target.scrollTo(id: id, anchor: .leading) }
            }
          }
        }
        if let space = session.selected {
          ToolbarItem(placement: .topBarTrailing) {
            Menu {
              Button(t("New bot")) {
                let draft = session.form(.bot, in: space)
                Task {
                  await draft.create(session) { chat in
                    if path.isEmpty && !settings && bot == nil && creating == nil {
                      path.append(chat)
                    }
                  }
                  if session.selected == space, session.forms[draft.key] === draft,
                    let error = draft.error
                  {
                    session.updateError = error
                  }
                }
              }.disabled(session.forms[FormKey(kind: .bot, space: space)]?.busy == true)
              Button(t("New channel")) { creating = session.form(.group, in: space) }
              Button(t("New space")) { creating = session.form(.space, in: space) }
              Button(t("New section")) { route.draft = session.filing.editor(space) }
            } label: {
              Label(t("Create"), systemImage: "plus")
            }
            .disabled(session.removingSpace)
          }
        }
        ToolbarItem(placement: .topBarLeading) {
          AccountButton(
            photo: session.account.photo, initials: session.initials, action: { settings = true })
        }
      }
    }
    .alert(
      session.updateError ?? "",
      isPresented: Binding(
        get: { session.updateError != nil }, set: { if !$0 { session.updateError = nil } }
      )
    ) {}
    .onChange(of: taps) { path = NavigationPath() }
    // Midnight, or another time zone, changes what a time reads as.
    .onReceive(
      NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)
    ) { _ in today = .now }
  }
}

/// Keep the initial offset fixed while the person pages through the list.
private struct StartingPage: ViewModifier {
  @State private var anchor: UnitPoint

  init(session: Session) {
    let index = session.homePages.firstIndex { $0 == session.homeID } ?? 0
    _anchor = State(
      initialValue: UnitPoint(
        x: CGFloat(index) / CGFloat(max(1, session.homePages.count - 1)), y: 0))
  }

  func body(content: Content) -> some View {
    content.defaultScrollAnchor(anchor, for: .initialOffset)
  }
}

@Observable private final class PageProgress {
  var value: CGFloat = 0
  /// The pages move under the person's finger, or from its push.
  @ObservationIgnored var swiped = false
}

private struct SpaceMenu: View {
  let session: Session
  let progress: PageProgress
  let width: CGFloat
  let choose: (String) -> Void
  @State private var removing: SpacePage?
  var body: some View {
    let pages = session.pages
    let ids = session.homePages
    let index = min(max(0, Int(progress.value.rounded())), ids.count - 1)
    if ids.indices.contains(index) {
      let page = pages.first { $0.id == ids[index] }
      Menu {
        Picker(t("Space"), selection: Binding(get: { session.homeID ?? "" }, set: choose)) {
          ForEach(pages) { page in
            let news = page.id != session.homeID && page.unread
            Text((news ? "● " : "") + page.name)
              .accessibilityLabel(news ? t("{name}, unread", ["name": page.name]) : page.name)
              .tag(page.id)
          }
          if let key = pages.first?.allKey { Text(t("All spaces")).tag(key) }
        }.pickerStyle(.inline)
        if let page, page.canDelete, page.id == session.homeID {
          Button(t("Delete space"), role: .destructive) { removing = page }
            .disabled(session.removingSpace)
        }
      } label: {
        VStack(spacing: 3) {
          Text(page?.name ?? t("All spaces")).font(.headline).lineLimit(1).frame(maxWidth: width)
          HStack(spacing: 6) {
            ForEach(ids.indices, id: \.self) { i in
              let amount = max(0, 1 - abs(progress.value - CGFloat(i)))
              Capsule().frame(width: 6 + 10 * amount, height: 6).opacity(0.22 + 0.78 * amount)
            }
          }.accessibilityHidden(true)
        }.frame(width: width).foregroundStyle(Tokens.foreground)
      }.alert(
        t("Delete {name}?", ["name": removing?.name ?? ""]),
        isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
        presenting: removing
      ) { page in
        Button(t("Cancel"), role: .cancel) {}
        Button(t("Delete"), role: .destructive) {
          Task {
            do { try await session.removeSpace(page.id) } catch is CancellationError {} catch {
              session.updateError = settingsFailure(error, t("Could not delete space"))
            }
          }
        }
      } message: { _ in
        Text(t("This removes the empty space for everyone."))
      }
      .sensoryFeedback(trigger: index) { progress.swiped ? .selection : nil }
      .accessibilityValue(
        page == nil
          ? "" : t("Space {index} of {count}", ["index": index + 1, "count": pages.count]))
    }
  }
}

private struct SpaceList: View {
  let page: SpacePage?
  let session: Session
  let today: Date
  let taps: Int
  let active: Bool
  @Binding var bot: Chat?
  @State private var position = ScrollPosition(edge: .top)
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    ScrollView {
      Group {
        if let page {
          LazyVStack(spacing: 0) { blocks(page) }
        } else {
          // Lazy height estimates can loop during a swipe between short and tall spaces.
          VStack(spacing: 0) {
            ForEach(session.pages) { space in
              VStack(spacing: 0) {
                SpaceHeading(space: space, session: session, position: $position)
                  .zIndex(1)
                if !space.folded {
                  blocks(space)
                  Color.clear.frame(height: 52)
                }
              }
              .coordinateSpace(name: "space")
            }
          }
        }
      }
      .coordinateSpace(name: "spaces")
      .animation(reduced ? nil : .smooth, value: page == nil ? session.pages.map(\.folded) : [])
      .padding(.bottom, Measure.section + 12)
      .animation(reduced ? nil : .smooth(duration: 0.25), value: page?.sections.map(\.folded))
    }
    .scrollPosition($position)
    .refreshable { await session.refresh() }
    .onChange(of: taps) { old, new in
      if active && session.homeID == (page?.id ?? session.pages.first?.allKey) && new > old {
        withAnimation(reduced ? nil : .default) { position.scrollTo(edge: .top) }
      }
    }
    .overlay {
      if page?.sections.isEmpty == true && session.error == nil {
        Text(t("Tap + to create a bot")).foregroundStyle(.secondary)
      }
    }
  }

  func blocks(_ page: SpacePage) -> some View {
    ForEach(page.sections) {
      SectionBlock(bot: $bot, section: $0, today: today, session: session, page: page)
    }
  }
}

/// The heading travels only as far as the bottom of its own space.
private struct SpaceHeading: View {
  let space: SpacePage
  let session: Session
  @Binding var position: ScrollPosition
  // Only the tap reads this. Scrolling must not invalidate the list.
  @State private var pinnedTop: CGFloat?

  var body: some View {
    Button {
      let top = pinnedTop
      Task {
        await session.fold(space.foldKey)
        if let top { position.scrollTo(y: top) }
      }
    } label: {
      HStack {
        Text(space.name).font(.title2.bold())
        Spacer()
        if space.foldNews { Circle().frame(width: 10, height: 10) }
        Image(systemName: space.folded ? "chevron.forward" : "chevron.down")
          .foregroundStyle(Tokens.mutedForeground)
      }.padding(.horizontal, Measure.margin).frame(minHeight: Measure.row)
        .background {
          Rectangle().fill(.regularMaterial)
            .visualEffect { effect, geometry in
              effect.opacity(
                geometry.frame(in: .scrollView(axis: .vertical)).minY
                  + (geometry.bounds(of: .named("space"))?.minY ?? 0) < 0 ? 1 : 0)
            }
        }
        .contentShape(.rect)
    }.buttonStyle(.plain).accessibilityAddTraits(.isHeader)
      .accessibilityValue(
        space.folded
          ? space.foldNews ? t("Collapsed, unread") : t("Collapsed") : t("Expanded")
      )
      .visualEffect { effect, geometry in
        let y = geometry.frame(in: .scrollView(axis: .vertical)).minY
        let height = geometry.bounds(of: .named("space"))?.height ?? 0
        return effect.offset(y: max(0, min(-y, height - geometry.size.height)))
      }
      .onGeometryChange(for: CGFloat?.self) { geometry in
        geometry.frame(in: .scrollView(axis: .vertical)).minY < 0
          ? geometry.frame(in: .named("spaces")).minY : nil
      } action: {
        pinnedTop = $0
      }
  }
}

/// A section: its header, over the card of its rows.
private struct SectionBlock: View {
  @Environment(FilingRoute.self) private var route
  @Binding var bot: Chat?
  let section: ChatSection
  let today: Date
  let session: Session
  let page: SpacePage

  var body: some View {
    VStack(spacing: 0) {
      if let title = section.title {
        Button {
          Task { await session.fold(section.id) }
        } label: {
          SectionHeader(section: section, title: title)
        }
        .buttonStyle(.plain)
        .contextMenu {
          if page.id == session.selected, section.namedID != nil || section.direct != nil {
            if let id = section.namedID {
              Button(t("Edit section"), systemImage: "pencil") {
                route.draft = session.filing.editor(page.id, section: id)
              }
            }
            Button(t("Organize"), systemImage: "list.bullet") { route.organizing = page.id }
            if let action = section.direct {
              Button(action == "hide" ? t("Hide direct messages") : t("Show direct messages")) {
                Task {
                  await session.filing.submit(
                    ["hidden": String(action == "hide"), "row": section.id], space: page.id,
                    session: session)
                }
              }
            }
          }
        }
        .accessibilityLabel(title).accessibilityValue(section.state)
        .accessibilityAddTraits(.isHeader)
      }
      FilingFailure(session: session, space: page.id, row: section.id)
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
          .contextMenu {
            if page.id == session.selected, chat.isGroup {
              Button(t("Channel settings"), systemImage: "gearshape") { bot = chat }
            } else if page.id == session.selected, chat.shared != true {
              Button(t("Bot settings"), systemImage: "gearshape") { bot = chat }
            }
            if chat.shared != true && page.id == session.selected {
              FilingMenu(session: session, page: page, chat: chat, route: route)
              Button(t("Organize"), systemImage: "list.bullet") { route.organizing = page.id }
            }
            if page.id == session.selected, chat.isGroup, let pinned = chat.pinned {
              Button(pinned ? t("Unpin") : t("Pin"), systemImage: pinned ? "pin.slash" : "pin") {
                Task { await session.organize(chat, pin: true) }
              }
            }
            if page.id == session.selected, chat.canMute == true {
              Button(
                chat.muted ? t("Resume notifications") : t("Silence notifications"),
                systemImage: chat.muted ? "bell" : "bell.slash"
              ) {
                Task { await session.organize(chat, pin: false) }
              }
            }
          }
          .overlay(alignment: .top) {
            if chat.id != section.rows.first?.id {
              Tokens.border.frame(height: Tokens.hairline)
                .padding(.leading, Measure.margin + Measure.mark + Measure.gap)
            }
          }
        FilingFailure(session: session, space: page.id, row: chat.id)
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

@MainActor private var timeFormats: [String: DateFormatter] = [:]

@MainActor func threadTime(_ raw: String, now: Date, calendar: Calendar) -> String? {
  guard
    let date = try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  else { return nil }
  let today = calendar.startOfDay(for: now)
  let day = calendar.startOfDay(for: date)
  let difference = calendar.dateComponents([.day], from: day, to: today).day ?? 0
  if difference == 1 { return t("Yesterday") }
  let yearAgo = calendar.date(byAdding: .year, value: -1, to: today) ?? today
  let template = difference <= 0 ? "jm" : difference < 7 ? "EEE" : day < yearAgo ? "yMMMd" : "MMMd"
  let locale = Language.shared.locale
  let key = locale.identifier + template
  let formatter = timeFormats[key] ?? DateFormatter()
  if timeFormats[key] == nil || formatter.calendar.identifier != calendar.identifier
    || formatter.timeZone != calendar.timeZone
  {
    formatter.locale = locale
    formatter.calendar = calendar
    formatter.timeZone = calendar.timeZone
    formatter.setLocalizedDateFormatFromTemplate(template)
    timeFormats[key] = formatter
  }
  let text = formatter.string(from: date)
  return text.prefix(1).uppercased(with: locale) + text.dropFirst()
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
