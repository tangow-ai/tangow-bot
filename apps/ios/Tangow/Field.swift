import SwiftUI
import UniformTypeIdentifiers

/// The message field: the system's text view, whose picked names are bold. What is typed is handed
/// over at once, change by change, so that the names follow. They are dressed over the same text, so
/// autocorrection, Undo, the selection and a word being composed are left alone.
struct Field: UIViewRepresentable {
  let conversation: Conversation
  let draft: String
  let picks: [Pick]
  let landing: Conversation.Landing?
  /// Dictation covers the field: it keeps its keyboard and takes no key.
  let covered: Bool

  func makeCoordinator() -> Keeper { Keeper(conversation) }

  func makeUIView(context: Context) -> FieldView {
    // TextKit 1 measured less layout work per keystroke on long, wrapped paragraphs.
    let view = FieldView(usingTextLayoutManager: false)
    NotificationCenter.default.addObserver(view, selector: #selector(FieldView.shown), name: UIResponder.keyboardDidShowNotification, object: nil)
    view.delegate = context.coordinator
    context.coordinator.field = view
    view.textStorage.delegate = context.coordinator
    view.backgroundColor = .clear
    view.tintColor = UIColor(Tokens.foreground)
    view.textContainer.lineFragmentPadding = 0
    view.textContainerInset = UIEdgeInsets(top: 11, left: 0, bottom: 11, right: 8)
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: FieldView, context: Context) {
    view.conversation = conversation
    view.words = covered ? nil : conversation.context
    if view.keyboardOpen { view.hand(view.words) }
    view.accessibilityLabel = conversation.prompt
    context.coordinator.covered = covered
    context.coordinator.show(draft, landing, size: context.environment.dynamicTypeSize, in: view)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView view: FieldView, context: Context)
    -> CGSize?
  {
    guard let width = proposal.width, width.isFinite else { return nil }
    let size = context.environment.dynamicTypeSize
    var height: CGFloat
    if let cap = view.cap, cap.width == width, cap.size == size {
      height = cap.height
    } else {
      height = view.sizeThatFits(CGSize(width: width, height: .infinity)).height
      if height > 5 * Self.font(size).lineHeight {
        let cap = Self.cap(view, width)
        if height > cap + 1 {
          view.cap = (width, size, cap)
        }
        height = min(height, cap)
      }
    }
    let insets = view.textContainerInset
    height = min(height, Self.room(size) + insets.top + insets.bottom)
    return CGSize(width: width, height: height.rounded(.up))
  }

  static func font(_ size: DynamicTypeSize) -> UIFont {
    .preferredFont(
      forTextStyle: .body,
      compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size)))
  }

  /// The most the words may take. The accessibility sizes keep what five lines take at the standard
  /// one, as in Expo: the files, the quote and the controls need the rest.
  static func room(_ size: DynamicTypeSize) -> CGFloat {
    size.isAccessibilitySize ? 5 * font(.large).lineHeight : .infinity
  }

  /// How tall the first five lines are, whatever is written there: each script has its own height.
  private static func cap(_ view: FieldView, _ width: CGFloat) -> CGFloat {
    let insets = view.textContainerInset
    let content = NSTextContentStorage()
    content.attributedString = view.attributedText
    let layout = NSTextLayoutManager()
    let five = NSTextContainer(
      size: CGSize(width: width - insets.left - insets.right, height: 0))
    five.lineFragmentPadding = 0
    five.maximumNumberOfLines = 5
    layout.textContainer = five
    content.addTextLayoutManager(layout)
    layout.ensureLayout(for: layout.documentRange)
    return layout.usageBoundsForTextContainer.maxY + insets.top + insets.bottom
  }

  @MainActor final class Keeper: NSObject, UITextViewDelegate, @MainActor NSTextStorageDelegate {
    weak var field: FieldView?
    private let conversation: Conversation
    var covered = false
    private var showing = false
    private var landed: UUID?
    private var size = DynamicTypeSize.large

    init(_ conversation: Conversation) {
      self.conversation = conversation
      landed = conversation.landing?.id
    }

    func show(
      _ draft: String, _ landing: Conversation.Landing?, size: DynamicTypeSize, in view: UITextView
    ) {
      showing = true
      defer { showing = false }
      let landing = landing?.id == landed ? nil : landing
      if view.text != draft {
        if landing != nil {
          view.unmarkText()
          Self.change(view, to: draft)
        } else {
          view.text = draft
          view.undoManager?.removeAllActions()
        }
        view.invalidateIntrinsicContentSize()
      }
      if let landing {
        landed = landing.id
        view.selectedRange = NSRange(location: landing.caret, length: 0)
        Task {
          if !view.isFirstResponder { view.becomeFirstResponder() }
          // The keyboard reads the words again: a capital may no longer come next.
          view.inputDelegate?.textWillChange(view)
          view.inputDelegate?.textDidChange(view)
        }
      }
      let resized = view.font == nil || self.size != size
      self.size = size
      // An empty field measures itself with this one.
      if resized { view.font = Field.font(size) }
      dress(view, again: resized)
    }

    /// Replaces only what differs, as if it were typed.
    private static func change(_ view: UITextView, to draft: String) {
      let change = (view.text as NSString).change(to: draft as NSString)
      let start = view.beginningOfDocument
      guard let from = view.position(from: start, offset: change.range.location),
        let to = view.position(from: start, offset: change.range.upperBound),
        let range = view.textRange(from: from, to: to)
      else { return view.text = draft }
      view.replace(range, withText: change.words)
    }

    private var plain: [NSAttributedString.Key: Any] {
      [.font: Field.font(size), .foregroundColor: UIColor(Tokens.foreground)]
    }

    /// Leaves the text alone while its names stand where they were dressed.
    private func dress(_ view: UITextView, again: Bool = false) {
      let text = view.textStorage
      let whole = NSRange(location: 0, length: text.length)
      var ranges = conversation.mentions.picks.map(\.range)
      if let skill = conversation.writing.skill, text.length >= skill.utf16.count + 1 {
        ranges.insert(NSRange(0..<(skill.utf16.count + 1)), at: 0)
      }
      var dressed: [NSRange] = []
      text.enumerateAttribute(.name, in: whole) { name, range, _ in
        if name != nil { dressed.append(range) }
      }
      guard view.markedTextRange == nil, again || dressed != ranges else { return }
      let plain = plain
      let point = Field.font(size).pointSize
      text.beginEditing()
      text.setAttributes(plain, range: whole)
      for range in ranges {
        text.addAttributes(
          [.font: UIFont.systemFont(ofSize: point, weight: .semibold), .name: true], range: range)
        text.addAttributes(
          [
            .font: UIFont.systemFont(ofSize: point, weight: .medium),
            .foregroundColor: UIColor(Tokens.mutedForeground),
          ], range: NSRange(location: range.location, length: 1))
      }
      text.endEditing()
      view.typingAttributes = plain
    }

    /// Each change as it is made: typed, corrected, composed, pasted, dictated or undone. Two names
    /// may be written the same, and only this tells which one it was.
    func textStorage(
      _ text: NSTextStorage, willProcessEditing actions: NSTextStorage.EditActions,
      range: NSRange, changeInLength more: Int
    ) {
      if range.location < 1024 { field?.cap = nil }
      guard !showing, actions.contains(.editedCharacters) else { return }
      let old = NSRange(location: range.location, length: range.length - more)
      let words = text.mutableString.substring(with: range)
      let draft = conversation.draft as NSString
      // A name placed at the same moment is not in this text yet: `hand` settles it.
      guard old.upperBound <= draft.length,
        draft.replacingCharacters(in: old, with: words) == text.string
      else { return }
      conversation.edit(old, words)
    }

    private func hand(_ view: UITextView) {
      guard !showing else { return }
      let caret = view.selectedRange
      conversation.write(view.text, caret: caret.length == 0 ? caret.location : nil)
    }

    func textViewDidChange(_ view: UITextView) {
      view.invalidateIntrinsicContentSize()
      hand(view)
      dress(view)
    }
    func textViewDidChangeSelection(_ view: UITextView) {
      // What follows a name is not part of it.
      if view.markedTextRange == nil { view.typingAttributes = plain }
      hand(view)
    }
    func textView(
      _ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String
    ) -> Bool { !covered }
    func textViewDidEndEditing(_ view: UITextView) {
      guard let view = view as? FieldView else { return }
      view.keyboardOpen = false
      view.hand(nil)
    }
    func textViewDidBeginEditing(_ view: UITextView) {
      Task { await conversation.mentions.stock() }
    }
  }
}

extension NSAttributedString.Key {
  /// Marks a picked name.
  fileprivate static let name = Self("name")
}

/// A new line first scrolls the text, then makes the field taller: the first line comes back.
final class FieldView: UITextView {
  weak var conversation: Conversation?

  private var hasPhotos: Bool {
    let board = UIPasteboard.general
    return board.hasImages || board.types.contains { UTType($0)?.conforms(to: .image) == true }
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)) {
      guard let conversation, !conversation.dictation.on, !conversation.gone else { return false }
      if conversation.canPick, hasPhotos { return true }
    }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    guard let conversation, !conversation.dictation.on, !conversation.gone else { return }
    let board = UIPasteboard.general
    guard hasPhotos else { return super.paste(sender) }
    let providers = board.itemProviders
    if conversation.canPick {
      let images = providers.filter { provider in
        provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
      }
      if !images.isEmpty { conversation.pickPhotos(images) }
    }
    // Safari also offers the picture's URL, which UIKit counts as a string.
    if providers.contains(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
      super.paste(sender)
    }
  }

  // A change far beyond the fifth line cannot change the capped height.
  var cap: (width: CGFloat, size: DynamicTypeSize, height: CGFloat)?
  var words: ReplyContext?
  var handed: ReplyContext?
  var keyboardOpen = false
  override func layoutSubviews() {
    super.layoutSubviews()
    if contentSize.height <= bounds.height + 1, contentOffset.y != 0 { contentOffset.y = 0 }
  }
}
