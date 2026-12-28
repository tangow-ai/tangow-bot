import SwiftUI

/// The conversation screen: its rows, and the composer that travels with the keyboard.
struct ThreadView: View {
  let conversation: Conversation
  var entry: String?
  var fromHome = false
  @Environment(\.scenePhase) private var phase
  @Environment(\.dismiss) private var dismiss
  @State private var route = FollowRoute()
  @State private var bot = false
  @State private var settings = false
  private enum Destination: Hashable {
    case general, usage, memory(MemoryRecord.Source)
  }
  @State private var destination: Destination?
  @State private var opened = false
  @State private var attempt = 0

  private struct Life: Equatable {
    let active: Bool
    let attempt: Int
  }

  var body: some View {
    let chat = conversation.chat
    ThreadList(conversation: conversation, search: entry != nil, route: route)
      .ignoresSafeArea(.container)
      .background(Tokens.background)
      .overlay {
        if conversation.unreachable {
          ContentUnavailableView {
            Text(t("Could not load this chat"))
          } actions: {
            Button(t("Try again.")) { attempt += 1 }
          }
        } else if conversation.lines == nil {
          ProgressView(t("Loading…"))
        }
      }
      .modifier(FollowDestinations(talk: conversation, route: route))
      .navigationTitle(chat.name)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if chat.isGroup {
          ToolbarItem(placement: .topBarTrailing) {
            Button(t("Channel settings"), systemImage:"gearshape") { bot = true }.tint(Tokens.foreground)
          }
        } else if chat.shared != true {
          ToolbarItem(placement: .topBarTrailing) {
            Button(t("Open computer"), systemImage: "desktopcomputer") { route.computer = chat.id }
              .tint(Tokens.foreground)
          }
        }
        ToolbarItem(placement: .principal) {
          if chat.isGroup {
            Button { bot = true } label: { heading(chat).frame(minHeight: 44) }
              .buttonStyle(.plain).accessibilityHint(t("Channel settings"))
          } else {
            ConversationTitle(conversation: conversation, settings: {
              settings = true
              bot = true
            }, computer: { route.computer = chat.id }, heading: Group {
              if chat.shared == true { heading(chat) }
              else {
                Button {
                  settings = false
                  bot = true
                } label: { heading(chat).frame(minHeight: 44) }.buttonStyle(.plain)
              }
            })
          }
        }
        if let playback = conversation.session?.playback, playback.message != nil {
          ToolbarItem(placement: .topBarTrailing) {
            Button(t("Stop"), systemImage: "stop.fill") { playback.stop() }
          }
        }
      }
      .onDisappear {
        if conversation.session?.playback.message != nil { conversation.session?.playback.stop() }
      }
      .alert(t("Could not speak"), isPresented: Binding(
        get: { conversation.readingError != nil }, set: { _ in conversation.readingError = nil }
      )) {} message: { Text(conversation.readingError ?? "") }
      .navigationDestination(item: Binding(get: { conversation.routineLink }, set: { conversation.routineLink = $0 })) { link in
        if let session = conversation.session {
          RoutineScreen(BotModel(session, id: link.bot, chat: chat), link.id)
        }
      }
      .navigationDestination(isPresented: $bot) {
        if let session = conversation.session {
          if chat.isGroup, let space = chat.spaceId {
            GroupPage(session, session.form(.edit(chat.id), in: space))
          } else { BotPage(session, chat, settings: settings, fromThread: true) }
        }
      }
      .task(id: chat.spaceId) { await conversation.writing.stock() }
      .onChange(of: conversation.writing.action) {
        guard let action = conversation.writing.action else { return }
        conversation.writing.action = nil
        if action == "chat-settings" {
          settings = true
          bot = true
        } else { destination = action == "settings-usage" ? .usage : .general }
      }
      .navigationDestination(item: $destination) { action in
        if let session = conversation.session {
          switch action {
          case .usage: Usage(api: Services(session))
          case .general:
            Settings(session: session) { destination = .memory($0) }
              .id(session.selected).aboveBar()
          case .memory(let source): MemoryChat(session: session, source: source)
          }
        }
      }
      .sensoryFeedback(.impact(weight: .light), trigger: conversation.sent)
      .sensoryFeedback(.success, trigger: conversation.reacted)
      .onChange(of: phase) { conversation.dictation.away(phase) }
      .onChange(of: conversation.gone, initial: true) { if conversation.gone { dismiss() } }
      .onAppear { conversation.session?.remember(chat, fromHome: fromHome) }
      .task(id: entry) {
        guard let entry, !opened else { return }
        await conversation.locate(entry)
        opened = !Task.isCancelled
      }
      .task(id: phase == .active ? conversation.working : nil) {
        guard phase == .active else { return }
        await conversation.reconcile { route.screen?.showingLatest == true }
      }
      .task(id: Life(active: phase == .active, attempt: attempt)) {
        if phase == .active { await conversation.follow() }
      }
  }

  private func heading(_ chat: Chat) -> some View {
    HStack(spacing: 8) {
      if let members = chat.members {
        Members(bots: members)
      } else {
        Portrait(
          character: chat.avatar, status: conversation.status ?? chat.status,
          working: conversation.working, size: 32, live: true)
      }
      Text(chat.name).font(.headline).lineLimit(1)
      if let count = conversation.ring {
        Text(count).font(.footnote.bold()).frame(width: 32, height: 32)
          .contentTransition(.numericText()).overlay { TaskArc() }
      }
      if chat.muted {
        Image(systemName: "bell.slash").font(.footnote).foregroundStyle(.secondary)
      }
    }
    .accessibilityElement()
    .accessibilityLabel(
      [
        conversation.taskCount.map { count in
          count == 1 ? t("{name}, 1 task running", ["name": chat.name])
            : t("{name}, {count} tasks running", ["name": chat.name, "count": count])
        } ?? chat.name, chat.members?.map(\.name).joined(separator: ", "),
        conversation.working ? t("Working") : nil,
        chat.muted ? t("notifications silenced") : nil,
      ].compactMap { $0 }.joined(separator: ", ")
    )
    .accessibilityAddTraits(.isHeader)
  }
}

private struct ThreadList: UIViewControllerRepresentable {
  let conversation: Conversation
  let search: Bool
  let route: FollowRoute
  func makeUIViewController(context: Context) -> ThreadController {
    let controller = ThreadController(conversation, search: search)
    controller.shelf.route = route
    route.screen = controller
    return controller
  }
  static func dismantleUIViewController(_ controller: ThreadController, coordinator: Void) {
    controller.close()
  }
  func updateUIViewController(_ controller: ThreadController, context: Context) {
    if context.environment.scenePhase == .background { controller.view.endEditing(true) }
    // SwiftUI's safe area stops at a controller's door.
    controller.bar = context.environment.bar
  }
}

/// Reads its line itself, so a streamed word draws one row again and nothing else.
private struct LineView: View {
  let line: Line
  let conversation: Conversation
  let author: String
  let search: Bool
  /// It came while the person was watching.
  let new: Bool
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var settled = false

  var body: some View {
    let away = new && !settled
    let mine = line.row.kind == .user
    let rewound = conversation.dimmed(line.row)
    Group {
      if let activity = line.row.activity {
        WorkLine(line: line, author: author, activity: activity, talk: conversation, search: search)
      } else {
        RowView(row: line.row, author: author, decision: line.decision)
      }
    }.padding(.horizontal, 14)
      .modifier(MessageMenu(line: line, conversation: conversation))
      .opacity(away ? 0 : rewound ? 0.4 : 1)
      .offset(y: away && !reduced ? (mine ? 38 : 8) : 0)
      .scaleEffect(away && !reduced && mine ? 0.92 : 1, anchor: .bottomTrailing)
      .onAppear {
        let motion: Animation =
          reduced
          ? .easeOut(duration: 0.12)
          : mine ? .interpolatingSpring(stiffness: 400, damping: 28) : .easeOut(duration: 0.22)
        withAnimation(motion) { settled = true }
      }
  }
}

/// What the bot is doing before its first words, or who is at work in a group: three dots, or the
/// tool in use.
private struct TypingView: View {
  let conversation: Conversation
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let workers = conversation.workers
    let crowd = workers.count > 1 ? t("{count} agents working", ["count": workers.count]) : nil
    if let worker = workers.first {
      Signed(name: Text(crowd ?? worker.name)) {
        if crowd == nil { SpeakerMark(speaker: worker, live: true) } else { Pile(bots: workers) }
      } content: {
        bubble.accessibilityLabel(
          crowd ?? "\(worker.name), \(conversation.activity ?? t("Working"))")
      }
      .padding(.horizontal, 14).padding(.top, 14)
    } else {
      bubble.accessibilityLabel(conversation.activity ?? t("Working"))
        .padding(.horizontal, 14).padding(.top, 8)
    }
  }

  private var bubble: some View {
    HStack {
      Group {
        if let activity = conversation.activity {
          Text(activity).font(.subheadline).lineLimit(size.isAccessibilitySize ? nil : 1)
            .padding(.vertical, 8)
            .phaseAnimator([1, 0.45]) { text, dim in
              text.opacity(reduced ? 1 : dim)
            } animation: { _ in .easeInOut(duration: 0.7) }
        } else {
          HStack(spacing: 5) { ForEach(0..<3, id: \.self) { Dot(index: $0, still: reduced) } }
        }
      }
      .foregroundStyle(Tokens.mutedForeground)
      .padding(.horizontal, 16).frame(minHeight: 40)
      .background(Tokens.chatBot, in: .rect(cornerRadius: 20))
      Spacer(minLength: 64)
    }
    .accessibilityElement(children: .combine)
  }

  private struct Dot: View {
    let index: Int
    let still: Bool
    @State private var lit = false
    var body: some View {
      Circle().frame(width: 7, height: 7).opacity(still ? 0.6 : lit ? 1 : 0.25)
        .onAppear {
          guard !still else { return }
          withAnimation(
            .easeInOut(duration: 0.6).repeatForever().delay(0.16 * Double(index))
          ) { lit = true }
        }
    }
  }
}

final class ThreadController: UIViewController, UICollectionViewDelegate {
  private let conversation: Conversation
  var showingLatest: Bool {
    viewIfLoaded?.window != nil && presentedViewController == nil && layout.pinned && focus == nil
      && !list.isTracking && !list.isDecelerating
  }
  let layout = ThreadLayout()
  let jump = UIButton(configuration: .glass())
  private(set) lazy var shelf = Shelf(conversation, on: self)
  private(set) lazy var list = UICollectionView(frame: .zero, collectionViewLayout: layout)
  private(set) lazy var composer: UIHostingController<Composer> = UIHostingController(
    rootView: Composer(conversation: conversation) { [weak self] in self?.tall.constant = $0 })
  private(set) lazy var picker = UIHostingController(
    rootView: MentionPicker(mentions: conversation.mentions))
  private lazy var tall: NSLayoutConstraint = composer.view.heightAnchor.constraint(equalToConstant: 64)
  private var source: UICollectionViewDiffableDataSource<Int, String>!
  private var lines: [String: Line] = [:]
  /// Rows to slide in when they are first drawn.
  private var new: Set<String> = []
  private var arrivals = 0
  private var sent = 0
  private var openedDecision: String?
  private var refusal: String?
  func close() {
    Task { [conversation] in await conversation.closeCards() }
  }
  /// Travelling to the end after a tap or a send.
  private var returning = false
  private var focus: String?
  private var readingOn = false
  /// How far the keyboard holds the composer above the bottom.
  private var raised: CGFloat = 0
  var bar: CGFloat = 0 {
    didSet { if oldValue != bar { view.setNeedsLayout() } }
  }

  override func viewWillLayoutSubviews() {
    super.viewWillLayoutSubviews()
    guard let window = view.window else { return }
    let bottom = view.convert(view.bounds, to: window).maxY
    let covered = window.bounds.maxY - window.safeAreaInsets.bottom - bottom
    let inset = max(0, bar - max(0, covered))
    if additionalSafeAreaInsets.bottom != inset { additionalSafeAreaInsets.bottom = inset }
  }
  private static let earlier = "earlier"
  private static let typing = "typing"

  /// Something new waits below.
  private let dot = UIView()

  private let search: Bool

  init(_ conversation: Conversation, search: Bool = true) {
    self.search = search
    self.conversation = conversation
    super.init(nibName: nil, bundle: nil)
  }
  required init?(coder: NSCoder) { nil }

  override func viewDidLoad() {
    list.backgroundColor = .clear
    list.delegate = self
    list.keyboardDismissMode = .interactive
    list.alwaysBounceVertical = true
    list.selfSizingInvalidation = .enabledIncludingConstraints
    list.allowsSelection = false
    list.frame = view.bounds
    list.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(list)
    setContentScrollView(list)

    let cell = UICollectionView.CellRegistration<ThreadCell, String> { [unowned self] cell, _, id in
      let line = lines[id]
      let arriving = new.remove(id) != nil
      cell.suspended = nil
      cell.swipe.line = line
      cell.swipe.talk = conversation
      cell.widget = line?.row.widget != nil
      cell.contentConfiguration = UIHostingConfiguration {
        if id == Self.earlier {
          EarlierButton(conversation: conversation, search: search)
        } else if let line {
          LineView(
            line: line, conversation: conversation, author: conversation.name, search: search,
            new: arriving
          ).id(id)
            .environment(\.shelf, shelf)
        } else {
          TypingView(conversation: conversation)
        }
      }.margins(.all, 0)
    }
    source = .init(collectionView: list) { list, index, id in
      list.dequeueConfiguredReusableCell(using: cell, for: index, item: id)
    }

    layout.rows = { [unowned self] in source.snapshot().itemIdentifiers }

    jump.configuration?.image = UIImage(
      systemName: "arrow.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
    jump.configuration?.cornerStyle = .capsule
    jump.isHidden = true
    jump.translatesAutoresizingMaskIntoConstraints = false
    jump.addAction(UIAction { [unowned self] _ in toEnd() }, for: .primaryActionTriggered)
    dot.backgroundColor = UIColor(Tokens.primary)
    dot.layer.cornerRadius = 4
    dot.isUserInteractionEnabled = false
    dot.frame = CGRect(x: 32, y: 2, width: 8, height: 8)
    jump.addSubview(dot)

    composer.safeAreaRegions = []
    composer.view.backgroundColor = .clear
    composer.view.translatesAutoresizingMaskIntoConstraints = false
    addChild(composer)
    view.addSubview(composer.view)
    view.addSubview(jump)
    composer.didMove(toParent: self)
    // Over the rows and not above the field, so what the person reads stays where it is.
    picker.safeAreaRegions = []
    picker.sizingOptions = .intrinsicContentSize
    picker.view.backgroundColor = .clear
    picker.view.translatesAutoresizingMaskIntoConstraints = false
    picker.view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
    addChild(picker)
    view.addSubview(picker.view)
    picker.didMove(toParent: self)
    // With no room left it gives way: the guide would, and let the keyboard cover the composer.
    let header = picker.view.topAnchor.constraint(
      greaterThanOrEqualTo: view.safeAreaLayoutGuide.topAnchor, constant: 8)
    header.priority = .defaultHigh
    NSLayoutConstraint.activate([
      composer.view.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
      composer.view.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
      tall,
      composer.view.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
      jump.widthAnchor.constraint(equalToConstant: 42),
      jump.heightAnchor.constraint(equalToConstant: 42),
      jump.trailingAnchor.constraint(equalTo: composer.view.trailingAnchor, constant: -14),
      jump.bottomAnchor.constraint(equalTo: composer.view.topAnchor),
      picker.view.leadingAnchor.constraint(equalTo: composer.view.leadingAnchor, constant: 14),
      picker.view.trailingAnchor.constraint(equalTo: composer.view.trailingAnchor, constant: -14),
      picker.view.bottomAnchor.constraint(equalTo: composer.view.topAnchor),
      header,
    ])
    let edge = UIScrollEdgeElementContainerInteraction()
    edge.scrollView = list
    edge.edge = .bottom
    composer.view.addInteraction(edge)
  }

  func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell,
    forItemAt indexPath: IndexPath) {
    guard let cell = cell as? ThreadCell, let suspended = cell.suspended else { return }
    cell.contentConfiguration = suspended
    cell.suspended = nil
  }

  func collectionView(_ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell,
    forItemAt indexPath: IndexPath) {
    // UIKit can keep a prepared cell mounted but stop delivering SwiftUI updates.
    guard let cell = cell as? ThreadCell, cell.widget else { return }
    cell.suspended = cell.contentConfiguration
    cell.contentConfiguration = nil
  }

  // Something else takes the screen: nobody sees that the microphone is on.
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    conversation.dictation.cancel()
  }
  override func present(
    _ screen: UIViewController, animated: Bool, completion: (() -> Void)? = nil
  ) {
    conversation.dictation.cancel()
    super.present(screen, animated: animated, completion: completion)
  }

  /// Runs again whenever the lines it read change; the text of a line is not read here.
  override func updateProperties() {
    super.updateProperties()
    if conversation.sent != sent {
      sent = conversation.sent
      toEnd()
    }
    if conversation.arrivals != arrivals {
      arrivals = conversation.arrivals
      if !layout.pinned { mark(waiting: true) }
    }
    guard let now = search ? conversation.lines : conversation.timeline else { return }
    let last = now.last?.decision
    let reason = last?.question?.error ?? last?.error
    if reason != nil && refusal != reason && last?.prompt.kind == "question" {
      layout.pinned = true
      view.setNeedsLayout()
    }
    refusal = reason
    let before = source.snapshot().itemIdentifiers
    let old = lines
    let target = search ? conversation.focus : nil
    let moving = focus != target
    focus = target
    let earlier = search ? conversation.hasEarlier : conversation.older != nil
    let ids = (earlier ? [Self.earlier] : []) + now.map(\.id)
      + (conversation.typing && focus == nil ? [Self.typing] : [])
    // Only an explicit jump or a send skips the replies below the search page.
    let continuing = readingOn && before.last != ids.last
    readingOn = false
    let anchor = continuing ? before.last : before.first(where: { $0 != Self.earlier })
    let prepend = !moving && anchor != nil && ids.first(where: { $0 != Self.earlier }) != anchor
    let offset = anchor.flatMap { source.indexPath(for: $0) }
      .flatMap { list.layoutAttributesForItem(at: $0) }.map { $0.frame.maxY - list.contentOffset.y }
    lines = Dictionary(uniqueKeysWithValues: now.map { ($0.id, $0) })
    guard moving || ids != before else { return }
    if !before.isEmpty && !moving && !prepend {
      new = Set(ids).subtracting(before).subtracting([Self.typing])
      // A finished reply takes the place of the one its bot was writing, already on screen.
      for written in before.reversed() where lines[written] == nil {
        guard let line = old[written] else { continue }
        if written.hasPrefix("outgoing-"),
          let final = ids.last(where: { new.contains($0) && lines[$0]?.row.kind == .user })
        {
          new.remove(final)
          layout.replace(written, with: final)
          continue
        }
        guard line.row.writing,
          let final = ids.last(where: {
            new.contains($0) && lines[$0]?.row.speaker?.id == line.row.speaker?.id
          })
        else { continue }
        new.remove(final)
        layout.replace(written, with: final)
      }
    }
    var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
    snapshot.appendSections([0])
    snapshot.appendItems(ids)
    if moving || prepend { new = [] }
    if moving {
      mark(waiting: false)
      layout.pinned = focus == nil && !continuing
      jump.isHidden = layout.pinned
      snapshot.reconfigureItems(ids.filter { old[$0] != nil })
    }
    source.apply(snapshot, animatingDifferences: false)
    if moving, let focus, let index = source.indexPath(for: focus) {
      for _ in 0..<8 {
        let before = list.contentOffset.y
        list.scrollToItem(at: index, at: .top, animated: false)
        list.layoutIfNeeded()
        if abs(list.contentOffset.y - before) < 0.5 { break }
      }
    } else if prepend || continuing, let anchor, let offset, let index = source.indexPath(for: anchor) {
      // The first row can lose its date marker when the preceding page arrives.
      holdBottom(index, at: offset)
    }
    view.setNeedsLayout()
  }

  // Each pass can replace estimated heights above the target with measured ones.
  private func holdBottom(_ index: IndexPath, at offset: CGFloat) {
    for _ in 0..<8 {
      list.layoutIfNeeded()
      guard let frame = list.layoutAttributesForItem(at: index)?.frame else { return }
      let y = min(layout.end, max(-list.adjustedContentInset.top, frame.maxY - offset))
      if abs(list.contentOffset.y - y) < 0.5 { return }
      list.contentOffset.y = y
    }
  }

  private func mark(waiting: Bool) {
    dot.isHidden = !waiting
    jump.accessibilityLabel = waiting ? t("Jump to latest, new messages") : t("Jump to latest")
  }

  private func toEnd() {
    if focus != nil { conversation.latest(); return }
    guard abs(layout.end - list.contentOffset.y) > 1 else { return }
    layout.pinned = true
    jump.isHidden = true
    // Far away, only the last stretch is travelled.
    let near = layout.end - list.bounds.height
    if list.contentOffset.y < near {
      list.contentOffset.y = near
      list.layoutIfNeeded()
    }
    guard !UIAccessibility.isReduceMotionEnabled else { return settle() }
    returning = true
    list.setContentOffset(CGPoint(x: 0, y: layout.end), animated: true)
  }

  func scrollViewDidEndScrollingAnimation(_ scroll: UIScrollView) { arrive() }
  func scrollViewWillBeginDragging(_ scroll: UIScrollView) { returning = false }
  func scrollViewDidEndDragging(_ scroll: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { continueReading() }
  }
  func scrollViewDidEndDecelerating(_ scroll: UIScrollView) { continueReading() }

  // Never replace the rows under a finger. The same offset can mean a different message.
  private func continueReading() {
    guard focus != nil, layout.end - list.contentOffset.y < 1, conversation.joinsLive else { return }
    readingOn = true
    conversation.latest()
  }

  private func arrive() {
    returning = false
    settle()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let covered = view.bounds.maxY - composer.view.frame.minY - view.safeAreaInsets.bottom
    view.keyboardLayoutGuide.keyboardDismissPadding = composer.view.bounds.height
    let lift = (view.window?.bounds.maxY ?? view.bounds.maxY)
      - composer.view.convert(composer.view.bounds, to: view.window).maxY
    if abs(covered - list.contentInset.bottom) > 0.5 || abs(lift - raised) > 0.5 {
      let offset = list.contentOffset.y
      let ended = layout.end - offset < 1
      list.contentInset.bottom = covered
      list.verticalScrollIndicatorInsets.bottom = covered
      // The words ride on the keyboard, except under a finger that is pulling it down. A composer
      // that grows covers them instead, but for the last ones.
      if !layout.pinned, !list.isTracking {
        list.contentOffset.y =
          ended
          ? layout.end
          : min(max(offset + lift - raised, -list.adjustedContentInset.top), layout.end)
      }
      raised = lift
    }
    settle()
  }

  /// Rows are measured as they appear, so reaching the end can take more than one pass.
  private func settle() {
    guard layout.pinned, !returning, !list.isTracking, !list.isDecelerating else { return }
    for _ in 0..<8 where abs(list.contentOffset.y - layout.end) > 0.5 {
      list.contentOffset.y = layout.end
      list.layoutIfNeeded()
    }
    // A tall decision opens at its heading. Once anchored, let the person scroll
    // through the proposal to its controls without chasing the end again.
    // A sheet keyboard temporarily shortens the page. It must not turn a card that
    // fits the conversation into a tall one and release the end anchor.
    if let window = view.window,
      view.convert(view.bounds, to: window).maxY < window.bounds.maxY - window.safeAreaInsets.bottom { return }
    guard let id = source.snapshot().itemIdentifiers.last, let card = lines[id]?.decision,
      !card.prompt.key.isEmpty, openedDecision != card.prompt.key,
      let index = source.indexPath(for: id),
      let frame = list.layoutAttributesForItem(at: index)?.frame
    else { return }
    let top = frame.minY - list.adjustedContentInset.top
    if top < list.contentOffset.y - 1 && !list.isTracking {
      openedDecision = card.prompt.key
      layout.pinned = false
      list.contentOffset.y = top
    }
  }

  func scrollViewDidScroll(_ scroll: UIScrollView) {
    if scroll.isTracking || scroll.isDecelerating { judge() }
  }

  /// Within 80 points of the end the person reads the newest message, and new text is followed.
  func judge() {
    let pinned = layout.end - list.contentOffset.y <= 80
    if focus != nil { return }
    guard pinned != layout.pinned else { return }
    layout.pinned = pinned
    jump.isHidden = pinned
    if !pinned { mark(waiting: false) }
  }
}

/// Always as wide as the list, as tall as its words.
private final class ThreadCell: UICollectionViewCell {
  lazy var swipe = ReplySwipe(self)
  override func prepareForReuse() {
    super.prepareForReuse()
    swipe.reset()
  }
  var widget = false
  var suspended: UIContentConfiguration?
  override func preferredLayoutAttributesFitting(
    _ attributes: UICollectionViewLayoutAttributes
  ) -> UICollectionViewLayoutAttributes {
    let size = contentView.systemLayoutSizeFitting(
      CGSize(width: attributes.size.width, height: 0),
      withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
    attributes.size.height = size.height
    return attributes
  }
}

/// Rows from top to bottom at their measured heights. What a person reads never moves: a row that
/// changes height above the screen shifts the offset by the same amount, and at the end of the
/// conversation the end stays in view.
final class ThreadLayout: UICollectionViewLayout {
  /// The rows the list holds now.
  var rows: () -> [String] = { [] }
  private var ids: [String] = []
  /// At the end of the conversation, following it.
  var pinned = true
  private var heights: [String: CGFloat] = [:]
  /// Gives a row the height of the one it takes over from, until it is measured.
  func replace(_ old: String, with id: String) { heights[id] = heights[old] }

  private var tops: [CGFloat] = [0]
  private var width: CGFloat = 0

  /// The offset that shows the end.
  var end: CGFloat {
    guard let list = collectionView else { return 0 }
    return max(
      -list.adjustedContentInset.top,
      collectionViewContentSize.height + list.adjustedContentInset.bottom - list.bounds.height)
  }

  override func prepare() {
    let now = collectionView?.bounds.width ?? 0
    if now != width { heights = [:] }
    width = now
    ids = rows()
    tops = ids.reduce(into: [0]) { $0.append($0.last! + (heights[$1] ?? 160)) }
  }
  override var collectionViewContentSize: CGSize {
    CGSize(width: width, height: tops.last! + 14)
  }
  override func layoutAttributesForItem(at index: IndexPath) -> UICollectionViewLayoutAttributes? {
    guard index.item + 1 < tops.count else { return nil }
    let attributes = UICollectionViewLayoutAttributes(forCellWith: index)
    let top = tops[index.item]
    attributes.frame = CGRect(x: 0, y: top, width: width, height: tops[index.item + 1] - top)
    return attributes
  }
  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    ids.indices.filter { tops[$0] < rect.maxY && tops[$0 + 1] > rect.minY }
      .compactMap { layoutAttributesForItem(at: [0, $0]) }
  }
  override func shouldInvalidateLayout(forBoundsChange bounds: CGRect) -> Bool {
    bounds.width != width
  }
  override func shouldInvalidateLayout(
    forPreferredLayoutAttributes preferred: UICollectionViewLayoutAttributes,
    withOriginalAttributes original: UICollectionViewLayoutAttributes
  ) -> Bool {
    abs(preferred.size.height - original.size.height) > 0.5
  }
  override func invalidationContext(
    forPreferredLayoutAttributes preferred: UICollectionViewLayoutAttributes,
    withOriginalAttributes original: UICollectionViewLayoutAttributes
  ) -> UICollectionViewLayoutInvalidationContext {
    let context = super.invalidationContext(
      forPreferredLayoutAttributes: preferred, withOriginalAttributes: original)
    let index = original.indexPath.item
    guard index < ids.count, let list = collectionView else { return context }
    heights[ids[index]] = preferred.size.height
    let grown = preferred.size.height - original.size.height
    let following = pinned && !list.isTracking && !list.isDecelerating
    // Room left under the newest words closes with the next ones.
    if following { list.superview?.setNeedsLayout() }
    let bottom = list.contentOffset.y + list.bounds.height
    // A row met on the way up pushes upward, so the rows already read below it hold still.
    // One already on screen grows at its end, under the words being read.
    let met =
      !list.indexPathsForVisibleItems.contains(original.indexPath)
      && ids.indices.dropFirst(index + 1).prefix { tops[$0] < bottom }
        .contains { heights[ids[$0]] != nil }
    if following || met { context.contentOffsetAdjustment.y = grown }
    return context
  }
}

struct Composer: View {
  let conversation: Conversation
  /// Told how tall the field and what is above it are.
  let resized: (CGFloat) -> Void
  @Environment(\.accessibilityReduceMotion) private var reduced
  /// Black and white bubbles pass underneath, and glass alone takes their color.
  private static let fill = Tokens.chatBot.opacity(0.88)
  private var dictation: Dictation { conversation.dictation }

  /// The field stays under the words being dictated, and keeps the keyboard where it was.
  private var field: some View {
    ZStack(alignment: .topLeading) {
      Field(
        conversation: conversation, draft: conversation.draft, picks: conversation.mentions.picks,
        landing: conversation.landing, covered: dictation.on
      )
      .frame(maxHeight: dictation.on ? 0 : nil, alignment: .top)
      .opacity(dictation.on ? 0 : 1).allowsHitTesting(!dictation.on)
      .accessibilityHidden(dictation.on)
      if dictation.on {
        DictationPreview(dictation: dictation).padding(.horizontal, 16).padding(.vertical, 11)
      } else if conversation.draft.isEmpty {
        ViewThatFits(in: .horizontal) {
          Text(conversation.prompt).fixedSize()
          Text(conversation.answering ? t("Answer") : t("Message")).font(.footnote)
        }
        .foregroundStyle(Tokens.mutedForeground).padding(.vertical, 11)
        .allowsHitTesting(false).accessibilityHidden(true)
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let error = conversation.error {
        HStack(spacing: 0) {
          Text(error).font(.footnote).foregroundStyle(Tokens.destructive)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8)
          Button(t("Dismiss error"), systemImage: "xmark") { conversation.dismiss() }
            .labelStyle(.iconOnly).font(.footnote).foregroundStyle(Tokens.mutedForeground)
            .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
        }
        .padding(.leading, 16)
        .background(Self.fill, in: .rect(cornerRadius: 20))
        .glassEffect(.regular, in: .rect(cornerRadius: 20))
      }
      WritingBanner(talk: conversation)
      if let reply = conversation.reply {
        HStack(spacing: 8) {
          VStack(alignment: .leading, spacing: 0) {
            Text(t("Replying to")).font(.caption).foregroundStyle(Tokens.mutedForeground)
            Text(reply.text).font(.footnote).foregroundStyle(Tokens.foreground)
          }
          .lineLimit(1).padding(.vertical, 10)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityElement(children: .combine)
          Button(t("Cancel reply"), systemImage: "xmark") { conversation.answer(nil) }
            .labelStyle(.iconOnly).font(.footnote).foregroundStyle(Tokens.mutedForeground)
            .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
        }
        .padding(.leading, 12)
        .background(Tokens.card, in: .rect(cornerRadius: Tokens.banner))
        .overlay { RoundedRectangle(cornerRadius: Tokens.banner).strokeBorder(Tokens.border) }
        .transition(
          .asymmetric(
            insertion: reduced ? .opacity : .opacity.combined(with: .offset(y: 25)),
            removal: .identity))
      }
      if !conversation.skips.isEmpty {
        Text(t("Skipped {items}", ["items": conversation.skips.joined(separator: ", ")]))
          .font(.footnote).foregroundStyle(Tokens.warning)
      }
      VStack(spacing: 0) {
        FilesRow(conversation: conversation)
        HStack(alignment: .bottom, spacing: 0) {
          if !dictation.on { AttachButton(conversation: conversation) }
          field
          if !dictation.on {
            MicrophoneButton(conversation: conversation)
            if conversation.hasContent {
              Button {
                Task { await conversation.send() }
              } label: {
                Image(systemName: "arrow.up").font(.system(size: 17, weight: .semibold))
                  .foregroundStyle(Tokens.primaryForeground)
                  .frame(width: 36, height: 36).background(Tokens.primary, in: .circle)
                  .frame(width: 44, height: 44).contentShape(.rect)
              }
              .buttonStyle(.plain).accessibilityLabel(t("Send")).disabled(!conversation.canSend)
            } else if conversation.stoppable {
              StopButton(conversation: conversation)
            }
          }
        }
        .frame(minHeight: Tokens.composerTarget)
        if dictation.on { DictationBar(conversation: conversation) }
      }
      .padding(2)
      .background(Self.fill, in: .rect(cornerRadius: Tokens.composer))
      .glassEffect(.regular, in: .rect(cornerRadius: Tokens.composer))
      .overlay {
        if dictation.on {
          RoundedRectangle(cornerRadius: Tokens.composer)
            .strokeBorder(Tokens.foreground, lineWidth: 1.5).allowsHitTesting(false)
        }
      }
    }
    .modifier(Dictates(dictation: dictation))
    .animation(.easeOut(duration: reduced ? 0.12 : 0.2), value: conversation.reply == nil)
    .padding(.horizontal, 14).padding(.vertical, 10)
    .fixedSize(horizontal: false, vertical: true)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { resized($0) }
    .frame(maxHeight: .infinity, alignment: .bottom)
  }
}

/// What holding a message offers, and VoiceOver's actions on it.
private struct MessageMenu: ViewModifier {
  let line: Line
  let conversation: Conversation
  @Environment(\.dynamicTypeSize) private var size

  func body(content: Content) -> some View {
    let target = line.row.target
    let emoji = target?.reacts == true ? Tokens.reactions : []
    if target != nil || line.copyText != nil || line.row.speech != nil {
      content.contextMenu {
        // A palette shows only three at the accessibility sizes, and hides the others.
        let row = size.isAccessibilitySize ? 3 : Tokens.reactions.count
        ForEach(Array(stride(from: 0, to: emoji.count, by: row)), id: \.self) { start in
          ControlGroup {
            ForEach(emoji[start..<min(start + row, emoji.count)], id: \.self) { emoji in
              Button { react(emoji) } label: {
                Label { Text(emoji) } icon: { Image(uiImage: Self.glyphs[emoji]!) }
              }
            }
          }
          // A palette would stay open for another choice.
          .controlGroupStyle(.palette).menuActionDismissBehavior(.enabled)
        }
        reply
        primary
        clipboard
        preview
        select
        share
      }
      // VoiceOver traverses these in reverse, starting with Reply and reactions.
      .accessibilityActions {
        share
        select
        preview
        clipboard
        primary
        ForEach(emoji.reversed(), id: \.self) { emoji in
          Button(t("React {emoji}", ["emoji": emoji])) { react(emoji) }
        }
        reply
      }
    } else {
      content
    }
  }

  @Environment(\.shelf) private var shelf

  @ViewBuilder private var reply: some View {
    if let target = line.row.target, !conversation.dimmed(line.row) {
      Button(t("Reply"), systemImage: "arrowshape.turn.up.left") { conversation.answer(target) }
    }
  }

  @ViewBuilder private var primary: some View {
    if let edit = line.row.edit, !conversation.dimmed(line.row) {
      Button(t("Edit and resend"), systemImage: "pencil") { conversation.beginEdit(edit) }.disabled(conversation.sending)
    }
    if line.row.speech == true {
      Button(t("Speak message"), systemImage: "speaker.wave.2") {
        Task { await conversation.speak(id: line.id) }
      }.disabled(conversation.dictation.on)
    }
  }

  @ViewBuilder private var clipboard: some View {
    if let text = line.copyText {
      Button(t("Copy"), systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
    }
  }

  @ViewBuilder private var preview: some View {
    if let message = line.row.previewID {
      Button(t("Remove preview"), systemImage: "eye.slash") { Task { await conversation.removePreview(message) } }
    }
  }

  @ViewBuilder private var select: some View {
    if let text = line.copyText {
      Button(t("Select text"), systemImage: "character.cursor.ibeam") {
        shelf?.read(t("Select text"), SelectMessage(text: text))
      }
    }
  }

  @ViewBuilder private var share: some View {
    if let text = line.copyText {
      ShareLink(item: text) { Label(t("Share"), systemImage: "square.and.arrow.up") }
    }
  }

  private func react(_ emoji: String) {
    guard let target = line.row.target else { return }
    Task { await conversation.react(emoji, to: target) }
  }

  /// The palette draws only images, and would tint them.
  private static let glyphs = Dictionary(
    uniqueKeysWithValues: Tokens.reactions.map { emoji in
      let text = NSAttributedString(string: emoji, attributes: [.font: UIFont.systemFont(ofSize: 26)])
      let image = UIGraphicsImageRenderer(size: text.size()).image { _ in text.draw(at: .zero) }
      return (emoji, image.withRenderingMode(.alwaysOriginal))
    })
}

struct TaskArc: View {
  @Environment(\.accessibilityReduceMotion) private var reduced
  var body: some View {
    TimelineView(.animation(paused: reduced)) { frame in
      Circle().trim(from: 0, to: 0.8).stroke(lineWidth: 2)
        .rotationEffect(.degrees(reduced ? 0 : frame.date.timeIntervalSinceReferenceDate
          .truncatingRemainder(dividingBy: 2) * 180))
    }
  }
}

struct StopButton: View {
  let conversation: Conversation
  @State private var taps = 0

  var body: some View {
    Button {
      taps += 1
      Task { await conversation.stop() }
    } label: {
      Image(systemName: "stop.fill").font(.system(size: 17))
        .frame(width: 36, height: 36)
        .overlay {
          TaskArc()
        }
        .frame(width: 44, height: 44)
    }
    .buttonStyle(.plain).accessibilityLabel(t("Stop")).disabled(conversation.sending)
    .sensoryFeedback(.impact(weight: .light), trigger: taps)
  }
}

private struct EarlierButton: View {
  let conversation: Conversation
  let search: Bool

  var body: some View {
    Button(conversation.loadingEarlier ? t("Loading…") : t("Load earlier messages")) {
      Task { await conversation.earlier(search: search) }
    }
    .disabled(conversation.loadingEarlier).padding()
  }
}
