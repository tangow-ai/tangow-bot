import SwiftUI

/// The message field: the system's text view, whose picked names are bold. What is typed is handed
/// over at once. The names are dressed when the engine has found them, over the same text, so
/// autocorrection, Undo, the selection and a word being composed are left alone.
struct Field: UIViewRepresentable {
  let conversation: Conversation
  let draft: String
  let names: Names
  let landing: Conversation.Landing?
  /// Dictation covers the field: it keeps its keyboard and takes no key.
  let covered: Bool

  func makeCoordinator() -> Keeper { Keeper(conversation) }

  func makeUIView(context: Context) -> FieldView {
    let view = FieldView()
    view.delegate = context.coordinator
    view.backgroundColor = .clear
    view.tintColor = UIColor(Tokens.foreground)
    view.textContainer.lineFragmentPadding = 0
    view.textContainerInset = UIEdgeInsets(top: 11, left: 16, bottom: 11, right: 8)
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: FieldView, context: Context) {
    view.accessibilityLabel = conversation.prompt
    context.coordinator.covered = covered
    context.coordinator.show(
      draft, names, landing, size: context.environment.dynamicTypeSize, in: view)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView view: FieldView, context: Context)
    -> CGSize?
  {
    guard let width = proposal.width, width.isFinite else { return nil }
    let insets = view.textContainerInset.top + view.textContainerInset.bottom
    let five = 5 * UIFont.preferredFont(forTextStyle: .body).lineHeight + insets
    let height = view.sizeThatFits(CGSize(width: width, height: .infinity)).height
    return CGSize(width: width, height: min(height, five).rounded(.up))
  }

  @MainActor final class Keeper: NSObject, UITextViewDelegate {
    private let conversation: Conversation
    var covered = false
    private var showing = false
    private var landed: UUID?
    private var dressed: (names: Names, size: DynamicTypeSize)?

    init(_ conversation: Conversation) {
      self.conversation = conversation
      landed = conversation.landing?.id
    }

    func show(
      _ draft: String, _ names: Names, _ landing: Conversation.Landing?, size: DynamicTypeSize,
      in view: UITextView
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
          dressed = nil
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
      dress(view, names, size)
    }

    /// Replaces only what differs, as if it were typed.
    private static func change(_ view: UITextView, to draft: String) {
      let old = view.text as NSString
      let new = draft as NSString
      var start = 0
      while start < min(old.length, new.length),
        old.character(at: start) == new.character(at: start)
      { start += 1 }
      var end = 0
      while end < min(old.length, new.length) - start,
        old.character(at: old.length - 1 - end) == new.character(at: new.length - 1 - end)
      { end += 1 }
      guard let from = view.position(from: view.beginningOfDocument, offset: start),
        let to = view.position(from: view.beginningOfDocument, offset: old.length - end),
        let range = view.textRange(from: from, to: to)
      else { return view.text = draft }
      view.replace(
        range, withText: new.substring(with: NSRange(start..<(new.length - end))))
    }

    private static func plain() -> [NSAttributedString.Key: Any] {
      [.font: UIFont.preferredFont(forTextStyle: .body), .foregroundColor: UIColor(Tokens.foreground)]
    }

    private func dress(_ view: UITextView, _ names: Names, _ size: DynamicTypeSize) {
      // Names found for other words wait for the next answer.
      guard view.markedTextRange == nil, names.draft == view.text || names.ranges.isEmpty,
        dressed?.size != size || dressed?.names.ranges != names.ranges
          || (dressed?.names.draft != names.draft && !names.ranges.isEmpty)
      else { return }
      let plain = Self.plain()
      // An empty field measures itself with this one.
      if dressed?.size != size { view.font = plain[.font] as? UIFont }
      dressed = (names, size)
      let point = UIFont.preferredFont(forTextStyle: .body).pointSize
      let text = view.textStorage
      text.beginEditing()
      text.setAttributes(plain, range: NSRange(location: 0, length: text.length))
      for range in names.ranges {
        text.addAttributes(
          [.font: UIFont.systemFont(ofSize: point, weight: .semibold)], range: range)
        text.addAttributes(
          [
            .font: UIFont.systemFont(ofSize: point, weight: .medium),
            .foregroundColor: UIColor(Tokens.mutedForeground),
          ], range: NSRange(location: range.location, length: 1))
      }
      text.endEditing()
      view.typingAttributes = plain
    }

    private func hand(_ view: UITextView) {
      guard !showing else { return }
      let caret = view.selectedRange
      conversation.write(view.text, caret: caret.length == 0 ? caret.location : nil)
    }

    func textViewDidChange(_ view: UITextView) {
      view.invalidateIntrinsicContentSize()
      hand(view)
    }
    func textViewDidChangeSelection(_ view: UITextView) {
      // What follows a name is not part of it.
      if view.markedTextRange == nil { view.typingAttributes = Self.plain() }
      hand(view)
    }
    func textView(
      _ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String
    ) -> Bool { !covered }
    func textViewDidBeginEditing(_ view: UITextView) {
      Task { await conversation.mentions.stock() }
    }
  }
}

/// A new line first scrolls the text, then makes the field taller: the first line comes back.
final class FieldView: UITextView {
  override func layoutSubviews() {
    super.layoutSubviews()
    if contentSize.height <= bounds.height + 1, contentOffset.y != 0 { contentOffset.y = 0 }
  }
}
