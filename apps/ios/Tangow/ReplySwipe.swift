import UIKit

/// A horizontal pan on the message itself. The leading edge stays with navigation.
@MainActor final class ReplySwipe: NSObject, UIGestureRecognizerDelegate {
  weak var line: Line?
  weak var talk: Conversation?
  private weak var cell: UICollectionViewCell?
  private let arrow = UIImageView(image: UIImage(systemName: "arrowshape.turn.up.left.fill"))
  private let feedback = UIImpactFeedbackGenerator(style: .light)
  private var crossed = false
  private var target: Target?

  init(_ cell: UICollectionViewCell) {
    self.cell = cell
    super.init()
    let pan = UIPanGestureRecognizer(target: self, action: #selector(move))
    pan.maximumNumberOfTouches = 1
    pan.delegate = self
    cell.addGestureRecognizer(pan)
    arrow.tintColor = UIColor(Tokens.mutedForeground)
    arrow.isHidden = true
    cell.insertSubview(arrow, at: 0)
  }

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let pan = gestureRecognizer as? UIPanGestureRecognizer, let cell,
      let row = line?.row, row.swipe == true, row.target != nil,
      !row.blocks.contains(where: {
        switch $0 {
        case .table, .code: true
        default: false
        }
      })
    else { return false }
    let velocity = pan.velocity(in: cell)
    let start = pan.location(in: cell).x - pan.translation(in: cell).x
    return velocity.x > abs(velocity.y) && start > 32 && start < cell.bounds.width - 32
  }

  @objc private func move(_ pan: UIPanGestureRecognizer) {
    guard let cell else { return }
    switch pan.state {
    case .began, .changed:
      if pan.state == .began { target = line?.row.target }
      let raw = max(0, pan.translation(in: cell).x)
      let offset = min(raw, 40) + max(0, raw - 40) * 0.6
      if offset >= 56 && !crossed { feedback.impactOccurred() }
      crossed = offset >= 56
      arrow.isHidden = false
      arrow.center = CGPoint(x: offset / 2, y: cell.bounds.midY)
      arrow.alpha = crossed ? 1 : offset / 80
      cell.contentView.transform = CGAffineTransform(translationX: offset, y: 0)
    default:
      if pan.state == .ended, crossed, let target, line?.row.target?.id == target.id {
        talk?.answer(target)
      }
      reset()
    }
  }

  func reset() {
    target = nil
    crossed = false
    arrow.isHidden = true
    cell?.contentView.transform = .identity
  }
}
