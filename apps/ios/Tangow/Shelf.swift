import QuickLook
import SwiftUI

/// Opens the images and files of one conversation, over its page.
@MainActor @Observable final class Shelf {
  var route: FollowRoute?
  var transcript: String?
  private let conversation: Conversation
  @ObservationIgnored private weak var stage: UIViewController?
  /// The file on its way to the reader.
  private(set) var opening: String?
  var media: Media? { conversation.session?.media }
  var chat: Chat { conversation.chat }

  init(_ conversation: Conversation, on stage: UIViewController) {
    self.conversation = conversation
    self.stage = stage
  }

  func openHelper(_ id:String, entry:String?=nil) {
    guard let route, let chat=conversation.helper(id) else {return}
    route.entry=entry
    route.helper=chat
  }

  func table(_ preview: [[AttributedString]], source: String?, index: Int) {
    guard let engine = conversation.session?.engine else { return }
    let id = transcript ?? conversation.id
    let pinned = conversation.focus != nil
    read(t("Table"), TableRecords(engine: engine, preview: preview, index: index) {
      guard let source else { return nil }
      return try await engine.tableText(id, source, pinned: pinned)
    })
  }

  func read(_ title: String, _ content: some View) {
    present(UIHostingController(rootView: NavigationStack {
      content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          Button(t("Close"), systemImage: "xmark") { [weak stage] in stage?.dismiss(animated: true) }
        }
    }.tint(Tokens.primary)))
  }

  func expand(_ file: Artifact) {
    guard let media else { return }
    let viewer = UIHostingController(
      rootView: NavigationStack {
        Widget(file: file, chat: chat, media: media, mode: .full)
          .navigationTitle(file.name).navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button(t("Close"), systemImage: "xmark") { [weak stage] in
                stage?.dismiss(animated: true)
              }
            }
          }
      }.tint(Tokens.primary))
    viewer.modalPresentationStyle = .fullScreen
    present(viewer)
  }

  func open(_ file: Artifact) async {
    guard opening == nil, let media else { return }
    opening = file.id
    defer { opening = nil }
    do {
      if file.kind == "markdown" || file.kind == "csv" {
        let reader = UIHostingController(
          rootView: LibraryViewer(
            pile: nil, chat: chat, media: media, attachment: file
          ) { [weak stage] _ in stage?.dismiss(animated: true) })
        reader.modalPresentationStyle = .fullScreen
        present(reader)
      } else {
        present(Reader(try await media.file(file, in: chat)))
      }
    } catch {
      let alert = UIAlertController(
        title: t("Could not open file"), message: t("Try again."), preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: t("OK"), style: .default))
      present(alert)
    }
  }

  /// Shows a pile full screen, its newest image first, growing out of the `picture` tapped.
  func view(_ images: [Artifact], from author: String, out picture: PictureView?) {
    let viewer = UIHostingController(
      rootView: Viewer(images: images.reversed(), author: author) { [weak stage] in
        stage?.dismiss(animated: true)
      }.environment(\.shelf, self))
    viewer.modalPresentationStyle = .fullScreen
    viewer.overrideUserInterfaceStyle = .dark
    viewer.view.backgroundColor = UIColor(Tokens.mediaBackdrop)
    let options = UIViewController.Transition.ZoomOptions()
    // Pinching back a picture seen up close must not close the viewer as well.
    options.interactiveDismissShouldBegin = { [weak viewer] in
      var view = viewer?.view.hitTest($0.location, with: nil)
      while view != nil, !(view is ZoomView) { view = view?.superview }
      return $0.willBegin && (view as? ZoomView)?.zoomScale ?? 1 <= 1
    }
    viewer.preferredTransition = .zoom(options: options) { [weak picture] _ in picture }
    present(viewer)
  }

  /// Unless the person went elsewhere meanwhile.
  private func present(_ screen: UIViewController) {
    guard let stage, let window = stage.view.window, stage.presentedViewController == nil,
      !conversation.gone
    else { return }
    window.endEditing(true)
    stage.present(screen, animated: true)
    leave()
  }

  /// What a conversation showed goes with it.
  private func leave() {
    let gone = withObservationTracking {
      conversation.gone
    } onChange: { [weak self] in
      Task { @MainActor in self?.leave() }
    }
    if gone { stage?.dismiss(animated: false) }
  }
}

extension EnvironmentValues {
  @Entry var shelf: Shelf?
}

/// The system's reader, on one file.
final class Reader: QLPreviewController, QLPreviewControllerDataSource {
  private let file: URL
  init(_ file: URL) {
    self.file = file
    super.init(nibName: nil, bundle: nil)
    dataSource = self
  }
  required init?(coder: NSCoder) { nil }
  func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
  func previewController(_ controller: QLPreviewController, previewItemAt index: Int)
    -> QLPreviewItem
  { file as NSURL }
}

/// A message's images full screen, on black in both appearances.
private struct Viewer: View {
  /// Newest first.
  let images: [Artifact]
  let author: String
  let close: () -> Void
  @State private var shown: Artifact?
  /// Whether each image could be drawn, once known.
  @State private var settled: [String: Bool] = [:]
  @Environment(\.shelf) private var shelf
  @Environment(\.accessibilityReduceMotion) private var reduced

  private func label(_ image: Artifact) -> String {
    imageLabel((images.firstIndex(of: image) ?? 0) + 1, of: images.count, from: author)
  }

  var body: some View {
    let current = shown ?? images[0]
    NavigationStack {
      GeometryReader { area in
        ScrollView(.horizontal) {
          LazyHStack(spacing: 0) {
            ForEach(images, id: \.self) { image in
              Page(
                image: image, label: label(image), current: image == current,
                settled: $settled[image.id]
              )
              .frame(width: area.size.width, height: area.size.height)
            }
          }
          .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging).scrollPosition(id: $shown).scrollIndicators(.hidden)
        .scrollClipDisabled()
      }
      .background(Tokens.mediaBackdrop, ignoresSafeAreaEdges: .all)
      .safeAreaInset(edge: .bottom, spacing: 12) { if images.count > 1 { strip(current) } }
      .navigationTitle(author).navigationSubtitle(current.when ?? "")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(t("Close"), systemImage: "xmark", action: close)
        }
        ToolbarItem(placement: .primaryAction) {
          let label = Label(t("Share"), systemImage: "square.and.arrow.up")
          if settled[current.id] == true, let media = shelf?.media {
            ShareLink(item: media.place(current)) { label }
          } else {
            Button {
            } label: {
              label
            }.disabled(true)
          }
        }
      }
    }
    .tint(Tokens.mediaBackdropForeground)
  }

  private func strip(_ current: Artifact) -> some View {
    ScrollViewReader { strip in
      ScrollView(.horizontal) {
        LazyHStack(spacing: 8) {
          ForEach(images, id: \.self) { image in
            Button {
              withAnimation(reduced ? nil : .default) { shown = image }
            } label: {
              let shape = RoundedRectangle(cornerRadius: Tokens.thumbRadius)
              Picture(
                artifact: image, fit: .middle, radius: Tokens.thumbRadius, failed: .constant(false)
              )
              .frame(width: Tokens.viewerThumb, height: Tokens.viewerThumb)
              .background(Tokens.mediaBackdropControl, in: shape)
              .overlay {
                if image == current {
                  shape.strokeBorder(
                    Tokens.mediaBackdropForeground, lineWidth: Tokens.selectedRing)
                }
              }
              .opacity(image == current ? 1 : 0.6)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label(image))
            .accessibilityAddTraits(image == current ? .isSelected : [])
          }
        }
        .padding(.horizontal, 14)
      }
      .scrollIndicators(.hidden).frame(height: Tokens.viewerThumb).padding(.bottom, 12)
      .onChange(of: current) { withAnimation(reduced ? nil : .default) { strip.scrollTo(current) } }
    }
  }
}

struct Page: View {
  let image: Artifact
  let label: String
  let current: Bool
  @Binding var settled: Bool?
  var source: (Chat, Media)? = nil
  @State private var attempt = 0

  var body: some View {
    ZoomPicture(artifact: image, attempt: attempt, settled: $settled, source: source)
      .accessibilityElement().accessibilityLabel(label).accessibilityAddTraits(.isImage)
      .accessibilityHidden(!current || settled == false)
      .overlay {
        let blank = RoundedRectangle(cornerRadius: Tokens.bubble).fill(Tokens.mediaBackdropControl)
          .aspectRatio(1 / Tokens.stackRatio, contentMode: .fit).padding(.horizontal, 14)
        if settled == nil {
          blank.accessibilityHidden(true)
        } else if settled == false {
          Button {
            settled = nil
            attempt += 1
          } label: {
            blank.overlay {
              Image(systemName: "arrow.clockwise").font(.title2)
                .foregroundStyle(Tokens.mediaBackdropMuted)
            }
          }
          .accessibilityLabel(label).accessibilityHint(t("Retry")).accessibilityHidden(!current)
        }
      }
  }
}

/// A picture to pinch, or to tap twice.
private struct ZoomPicture: UIViewRepresentable {
  let artifact: Artifact
  let attempt: Int
  @Binding var settled: Bool?
  var source: (Chat, Media)? = nil
  @Environment(\.shelf) private var shelf

  func makeUIView(context: Context) -> ZoomView { ZoomView() }
  func updateUIView(_ view: ZoomView, context: Context) {
    guard let chat = source?.0 ?? shelf?.chat else { return }
    let media = source?.1 ?? shelf?.media
    view.ask = { [weak view] pixels in
      view?.picture.show(
        .init(artifact: artifact, chat: chat, fit: .whole, attempt: attempt, pixels: pixels),
        from: media
      ) {
        settled = $0
        view?.fit()
      }
    }
    view.setNeedsLayout()
  }
  static func dismantleUIView(_ view: ZoomView, coordinator: ()) {
    view.ask = { _ in }
    view.picture.stop()
  }
}

private final class ZoomView: UIScrollView, UIScrollViewDelegate {
  let picture = PictureView()
  var ask: (CGSize) -> Void = { _ in }
  private var size = CGSize.zero

  init() {
    super.init(frame: .zero)
    delegate = self
    maximumZoomScale = 4
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never
    clipsToBounds = false
    picture.accessibilityIgnoresInvertColors = true
    addSubview(picture)
    let twice = UITapGestureRecognizer(target: self, action: #selector(tapTwice))
    twice.numberOfTapsRequired = 2
    addGestureRecognizer(twice)
  }
  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    if bounds.size != size { fit() }
    // As sharp as the closest look.
    let sharp = traitCollection.displayScale * maximumZoomScale
    ask(CGSize(width: bounds.width * sharp, height: bounds.height * sharp))
    // A picture smaller than the screen stays in the middle.
    picture.center = CGPoint(
      x: max(contentSize.width, bounds.width) / 2, y: max(contentSize.height, bounds.height) / 2)
  }

  /// The whole picture, as large as the screen allows.
  func fit() {
    size = bounds.size
    zoomScale = 1
    let whole = picture.image?.size ?? size
    let scale = min(size.width / whole.width, size.height / whole.height)
    picture.bounds.size = CGSize(width: whole.width * scale, height: whole.height * scale)
    contentSize = picture.bounds.size
    setNeedsLayout()
  }

  func viewForZooming(in scroll: UIScrollView) -> UIView? { picture }
  func scrollViewDidZoom(_ scroll: UIScrollView) { setNeedsLayout() }

  @objc private func tapTwice(_ tap: UITapGestureRecognizer) {
    let still = UIAccessibility.isReduceMotionEnabled
    guard zoomScale == 1 else { return setZoomScale(1, animated: !still) }
    let spot = tap.location(in: picture)
    let near = CGSize(width: bounds.width / 2, height: bounds.height / 2)
    zoom(
      to: CGRect(
        origin: CGPoint(x: spot.x - near.width / 2, y: spot.y - near.height / 2), size: near),
      animated: !still)
  }
}
