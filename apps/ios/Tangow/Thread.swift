import SwiftUI

/// The conversation screen: its rows, and the composer that travels with the keyboard.
struct ThreadView: View {
  let conversation: Conversation
  @Environment(\.scenePhase) private var phase

  var body: some View {
    ThreadList(conversation: conversation)
      .ignoresSafeArea()
      .background(Tokens.background)
      .navigationTitle(conversation.name)
      .navigationBarTitleDisplayMode(.inline)
      .task(id: phase) { if phase == .active { await conversation.follow() } }
  }
}

private struct ThreadList: UIViewControllerRepresentable {
  let conversation: Conversation
  func makeUIViewController(context: Context) -> ThreadController {
    ThreadController(conversation)
  }
  func updateUIViewController(_ controller: ThreadController, context: Context) {}
}

/// Reads its line itself, so a streamed word draws one row again and nothing else.
private struct LineView: View {
  let line: Line
  let author: String
  var body: some View { RowView(row: line.row, author: author).padding(.horizontal, 14) }
}

final class ThreadController: UIViewController, UICollectionViewDelegate {
  private let conversation: Conversation
  private let layout = ThreadLayout()
  private lazy var list = UICollectionView(frame: .zero, collectionViewLayout: layout)
  private lazy var composer = UIHostingController(rootView: Composer(conversation: conversation))
  private var source: UICollectionViewDiffableDataSource<Int, String>!
  private var lines: [String: Line] = [:]

  init(_ conversation: Conversation) {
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
      guard let line = lines[id] else { return }
      cell.contentConfiguration = UIHostingConfiguration {
        LineView(line: line, author: conversation.name)
      }.margins(.all, 0)
    }
    source = .init(collectionView: list) { list, index, id in
      list.dequeueConfiguredReusableCell(using: cell, for: index, item: id)
    }

    layout.rows = { [unowned self] in source.snapshot().itemIdentifiers }

    composer.sizingOptions = .intrinsicContentSize
    composer.safeAreaRegions = []
    composer.view.backgroundColor = .clear
    composer.view.translatesAutoresizingMaskIntoConstraints = false
    addChild(composer)
    view.addSubview(composer.view)
    composer.didMove(toParent: self)
    NSLayoutConstraint.activate([
      composer.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      composer.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      composer.view.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
    ])
    let edge = UIScrollEdgeElementContainerInteraction()
    edge.scrollView = list
    edge.edge = .bottom
    composer.view.addInteraction(edge)
  }

  /// Runs again whenever the lines it read change; the text of a line is not read here.
  override func updateProperties() {
    super.updateProperties()
    guard let now = conversation.lines else { return }
    let ids = now.map(\.id)
    lines = Dictionary(uniqueKeysWithValues: now.map { ($0.id, $0) })
    guard ids != source.snapshot().itemIdentifiers else { return }
    var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
    snapshot.appendSections([0])
    snapshot.appendItems(ids)
    source.apply(snapshot, animatingDifferences: false)
    view.setNeedsLayout()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let covered = view.bounds.maxY - composer.view.frame.minY - view.safeAreaInsets.bottom
    view.keyboardLayoutGuide.keyboardDismissPadding = composer.view.bounds.height
    let grown = covered - list.contentInset.bottom
    if abs(grown) > 0.5 {
      let offset = list.contentOffset.y
      list.contentInset.bottom = covered
      list.verticalScrollIndicatorInsets.bottom = covered
      // The words stay above the keyboard, except under a finger that is pulling it down.
      if !layout.pinned, !list.isTracking {
        list.contentOffset.y = min(max(offset + grown, -list.adjustedContentInset.top), layout.end)
      }
    }
    settle()
  }

  /// Rows are measured as they appear, so reaching the end can take more than one pass.
  private func settle() {
    guard layout.pinned, !list.isTracking, !list.isDecelerating else { return }
    for _ in 0..<8 where abs(list.contentOffset.y - layout.end) > 0.5 {
      list.contentOffset.y = layout.end
      list.layoutIfNeeded()
    }
  }

  func scrollViewDidScroll(_ scroll: UIScrollView) {
    guard scroll.isTracking || scroll.isDecelerating else { return }
    layout.pinned = layout.end - scroll.contentOffset.y <= 80
  }
}

/// Always as wide as the list, as tall as its words.
private final class ThreadCell: UICollectionViewCell {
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
    let top = list.contentOffset.y + list.adjustedContentInset.top
    let following = pinned && !list.isTracking && !list.isDecelerating
    if following || original.frame.maxY <= top { context.contentOffsetAdjustment.y = grown }
    // A row met on the way up is entered from its end, so that end is what holds still.
    else if original.frame.minY < top, list.panGestureRecognizer.velocity(in: list).y > 0 {
      context.contentOffsetAdjustment.y = grown
    }
    return context
  }
}

struct Composer: View {
  @Bindable var conversation: Conversation

  var body: some View {
    HStack(alignment: .bottom, spacing: 0) {
      TextField("Message \(conversation.name)", text: $conversation.draft, axis: .vertical)
        .lineLimit(1...5).padding(.leading, 16).padding(.vertical, 11)
      if !conversation.words.isEmpty {
        Button {
          Task { await conversation.send() }
        } label: {
          Image(systemName: "arrow.up").fontWeight(.semibold)
            .foregroundStyle(Tokens.primaryForeground)
            .frame(width: 36, height: 36).background(Tokens.primary, in: .circle)
            .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel("Send").disabled(!conversation.canSend)
      }
    }
    .frame(minHeight: 44)
    .glassEffect(.regular, in: .rect(cornerRadius: 24))
    .padding(.horizontal, 14).padding(.vertical, 10)
  }
}
