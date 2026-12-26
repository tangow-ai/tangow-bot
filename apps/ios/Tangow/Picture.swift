import SwiftUI

/// Draws one artifact in the frame it is given, and stays empty until it has it.
final class PictureView: UIImageView {
  struct Order: Equatable {
    let artifact: Artifact
    let chat: Chat
    let fit: Media.Fit
    var attempt = 0
    var pixels = CGSize.zero
  }
  private var order: Order?
  private var task: Task<Void, Never>?

  func show(_ next: Order, from media: Media?, then settled: @escaping (Bool) -> Void) {
    guard next != order, next.pixels.width >= 1, next.pixels.height >= 1 else { return }
    order = next
    task?.cancel()
    if let held = media?.held(next.artifact, filling: next.pixels, next.fit) {
      image = held
      // SwiftUI is still laying this view out.
      Task { settled(true) }
      return
    }
    task = Task { [weak self] in
      let picture = try? await media?.picture(
        next.artifact, in: next.chat, filling: next.pixels, next.fit)
      guard let self, !Task.isCancelled else { return }
      if let picture {
        UIView.transition(
          with: self, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]
        ) {
          self.image = picture
        }
      }
      settled(picture != nil)
    }
  }
  /// Whoever comes back asks again.
  func stop() {
    task?.cancel()
    order = nil
  }
}

/// An artifact cropped to its frame. Out of sight it stops coming, and coming back asks again.
struct Picture: View {
  let artifact: Artifact
  var fit = Media.Fit.top
  var radius: CGFloat = 0
  var attempt = 0
  @Binding var failed: Bool
  /// Where the viewer opens from.
  var outlet: Outlet?
  @State private var canvas = Outlet()

  final class Outlet { weak var view: PictureView? }

  var body: some View {
    Canvas(
      artifact: artifact, fit: fit, radius: radius, attempt: attempt, failed: $failed,
      outlets: [canvas, outlet]
    )
    // A row scrolled away is kept as it is for the next one.
    .onAppear { canvas.view?.superview?.setNeedsLayout() }
    .onDisappear { canvas.view?.stop() }
  }
}

private struct Canvas: UIViewRepresentable {
  let artifact: Artifact
  let fit: Media.Fit
  let radius: CGFloat
  let attempt: Int
  @Binding var failed: Bool
  let outlets: [Picture.Outlet?]
  @Environment(\.shelf) private var shelf
  @Environment(\.displayScale) private var scale

  /// Asks for the picture once its size is known.
  final class Frame: UIView {
    let picture = PictureView()
    var ask: (CGSize) -> Void = { _ in }
    override func layoutSubviews() {
      super.layoutSubviews()
      picture.frame = bounds
      ask(bounds.size)
    }
  }

  func makeUIView(context: Context) -> Frame {
    let frame = Frame()
    frame.addSubview(frame.picture)
    frame.picture.contentMode = fit == .whole ? .scaleAspectFit : .scaleAspectFill
    frame.picture.clipsToBounds = true
    frame.picture.layer.cornerRadius = radius
    frame.picture.layer.cornerCurve = .continuous
    frame.picture.accessibilityIgnoresInvertColors = true
    return frame
  }
  func updateUIView(_ frame: Frame, context: Context) {
    for outlet in outlets { outlet?.view = frame.picture }
    guard let shelf else { return }
    let media = shelf.media
    frame.ask = { [weak frame] size in
      let pixels = CGSize(
        width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
      frame?.picture.show(
        .init(artifact: artifact, chat: shelf.chat, fit: fit, attempt: attempt, pixels: pixels),
        from: media
      ) { if failed == $0 { failed = !$0 } }
    }
    frame.setNeedsLayout()
  }
  static func dismantleUIView(_ frame: Frame, coordinator: ()) {
    // It may be laid out once more.
    frame.ask = { _ in }
    frame.picture.stop()
  }
}

/// As wide as its share of the column, and as tall as `ratio` says: known before any picture is.
struct Span: Layout {
  let share: CGFloat
  var ratio: CGFloat?

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = min(Tokens.linkCard, ((proposal.width ?? 0) * share).rounded(.down))
    let height =
      ratio.map { min(Tokens.linkPhotoMax, (width * $0).rounded()) }
      ?? subviews[0].sizeThatFits(.init(width: width, height: nil)).height
    return CGSize(width: width, height: height)
  }
  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    subviews[0].place(at: bounds.origin, proposal: .init(bounds.size))
  }
}

/// A message's images, and those that follow it, as one pile: the newest in front, up to two
/// earlier ones showing toward the middle of the page.
struct ImagePile: View {
  /// Oldest first.
  let images: [Artifact]
  let author: String
  let mine: Bool
  @State private var failed = false
  @State private var attempt = 0
  @State private var front = Picture.Outlet()
  @Environment(\.shelf) private var shelf
  @Environment(\.accessibilityReduceMotion) private var reduced

  var body: some View {
    Button {
      if failed { attempt += 1 } else { shelf?.view(images, from: author, out: front.view) }
    } label: {
      ZStack {
        ForEach(images.suffix(3)) { image in
          let first = image == images.last
          let depth = CGFloat(images.count - 1 - (images.lastIndex(of: image) ?? 0))
          PileCard(
            image: image, attempt: first ? attempt : 0, failed: first ? $failed : .constant(false),
            outlet: first ? front : nil
          )
          .visualEffect { [mine] card, place in
            card.scaleEffect(1 - depth * Tokens.stackShrink)
              .offset(
                x: (mine ? -1 : 1) * depth
                  * (place.size.width * Tokens.stackShrink / 2 + Tokens.stackPeek))
          }
          .transition(.opacity)
        }
      }
      .animation(reduced ? nil : .spring(duration: 0.35), value: images)
      .overlay(alignment: .bottomTrailing) {
        if images.count >= Int(Tokens.stackCountFrom) {
          Label("\(images.count)", systemImage: "square.stack").labelIconToTitleSpacing(4)
            .font(.footnote).foregroundStyle(Tokens.chatUserForeground)
            .padding(.horizontal, 8).padding(.vertical, 4)
            .background(Tokens.overlay, in: .capsule).padding(8)
        }
      }
      .contentShape(.rect)
    }
    .buttonStyle(Dimming(opacity: 0.8))
    .accessibilityLabel(imageLabel(1, of: images.count, from: author))
    .accessibilityHint(failed ? t("Retry") : "")
  }
}

private struct PileCard: View {
  let image: Artifact
  let attempt: Int
  @Binding var failed: Bool
  let outlet: Picture.Outlet?

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Tokens.bubble)
    Picture(
      artifact: image, radius: Tokens.bubble, attempt: attempt, failed: $failed, outlet: outlet
    )
    .background(Tokens.muted, in: shape)
    .overlay {
      shape.strokeBorder(Tokens.border, lineWidth: Tokens.hairline)
      if failed {
        Image(systemName: "arrow.clockwise").font(.title3).foregroundStyle(Tokens.mutedForeground)
      }
    }
  }
}

/// How VoiceOver tells one image of a message from the others, as in Expo.
func imageLabel(_ place: Int, of total: Int, from author: String) -> String {
  total > 1 ? t("Image {n} of {total}, from {author}", ["n": place, "total": total, "author": author]) : t("Image, from {author}", ["author": author])
}

/// The preview of the page a message links to. A tap opens the page.
struct CardView: View {
  let card: LinkCard
  let author: String
  let share: CGFloat
  @State private var failed = false
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    if let url = URL(string: card.url) {
      Link(destination: url) {
        switch card.format {
        case .photo:
          VStack(alignment: .leading, spacing: 4) {
            let shape = RoundedRectangle(cornerRadius: Tokens.bubble)
            Span(share: share, ratio: card.ratio) { picture(radius: Tokens.bubble) }
              .background(Tokens.secondary, in: shape)
              .overlay { shape.strokeBorder(Tokens.border, lineWidth: Tokens.hairline) }
            Span(share: share) { site.padding(.horizontal, 4) }
          }
        case .large:
          sheet {
            VStack(spacing: 0) {
              // The sheet has the width of its share already.
              Span(share: 1, ratio: card.ratio) { picture() }.background(Tokens.secondary)
                .clipShape(
                  .rect(topLeadingRadius: Tokens.linkRadius, topTrailingRadius: Tokens.linkRadius))
              words.padding(.horizontal, 12).padding(.vertical, 10)
            }
          }
        case .compact:
          sheet {
            HStack(spacing: 10) {
              picture(radius: card.icon ? 0 : Tokens.chip)
                .padding(card.icon ? Tokens.linkIconInset : 0)
                .frame(width: Tokens.linkThumb, height: Tokens.linkThumb)
                .background(Tokens.secondary, in: .rect(cornerRadius: Tokens.chip))
              words
            }
            .padding(8).padding(.trailing, 4)
          }
        }
      }
      .buttonStyle(Dimming(opacity: 0.8))
      .accessibilityLabel("\(author), \(card.label)")
    }
  }

  private func sheet(@ViewBuilder _ content: () -> some View) -> some View {
    let shape = RoundedRectangle(cornerRadius: Tokens.linkRadius)
    return Span(share: share) { content() }
      .background(Tokens.surface, in: shape)
      .overlay { shape.strokeBorder(Tokens.border, lineWidth: Tokens.hairline) }
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: 2) {
      if let title = card.title {
        Text(title).font(.subheadline.weight(.medium)).foregroundStyle(Tokens.foreground)
          .lineLimit(size.isAccessibilitySize ? nil : 2)
      }
      site
    }
    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
  }

  /// Cut from its start: the end of a host says whose it is.
  private var site: some View {
    Text(card.site).font(.footnote).foregroundStyle(Tokens.mutedForeground)
      .lineLimit(size.isAccessibilitySize ? nil : 1).truncationMode(.head)
      .frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private func picture(radius: CGFloat = 0) -> some View {
    if let image = card.image {
      Picture(artifact: image, fit: card.icon ? .whole : .middle, radius: radius, failed: $failed)
        .overlay {
          if failed { Image(systemName: "photo").foregroundStyle(Tokens.mutedForeground) }
        }
    } else {
      Text(card.initial).font(.headline).foregroundStyle(Tokens.mutedForeground)
    }
  }
}

/// A file in a bubble. A tap opens it.
struct FileRow: View {
  let file: Artifact
  let author: String
  @Environment(\.shelf) private var shelf

  var body: some View {
    let size = file.size.map { Int64($0).formatted(.byteCount(style: .file).locale(Language.shared.locale)) }
    Button {
      Task { await shelf?.open(file) }
    } label: {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Image(systemName: "paperclip").opacity(shelf?.opening == file.id ? 0 : 1)
          .overlay { if shelf?.opening == file.id { ProgressView().controlSize(.small) } }
        VStack(alignment: .leading, spacing: 4) {
          Text(file.name).font(.callout).multilineTextAlignment(.leading)
          if let size { Text(size).font(.footnote).opacity(0.7) }
        }
      }
      .frame(minHeight: 44).contentShape(.rect)
    }
    .buttonStyle(Dimming(opacity: 0.6))
    .accessibilityLabel([author, file.name, size].compactMap { $0 }.joined(separator: ", "))
  }
}
