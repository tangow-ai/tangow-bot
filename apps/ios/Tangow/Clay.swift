import ImageIO
import SwiftUI

/// The originals are twice as wide as the artwork visible in the card.
struct ClayPicture: View {
  let name: String
  @Environment(\.displayScale) private var scale
  @State private var bitmap: CGImage?

  /// The few pictures on screen last. A bot that slides away is drawn by a new view, which would
  /// be empty until its own decode ends.
  private static let recent = {
    let cache = NSCache<NSString, CGImage>()
    cache.totalCostLimit = 64 << 20
    return cache
  }()

  private static func held(_ name: String) -> CGImage? {
    recent.object(forKey: name as NSString)
  }

  static func load(_ name: String, pixels: Int) async -> CGImage? {
    if let image = held(name), image.width >= pixels { return image }
    let image = await Task.detached(priority: .userInitiated) { decode(name, pixels) }.value
    if let image {
      recent.setObject(image, forKey: name as NSString, cost: image.bytesPerRow * image.height)
    }
    return image
  }

  var body: some View {
    GeometryReader { area in
      let pixels = max(1, Int((area.size.width * scale).rounded(.up)))
      Color.clear.overlay {
        if let picture = Self.held(name) ?? bitmap {
          Image(decorative: picture, scale: scale).resizable()
        }
      }.task(id: "\(name) \(pixels)") {
        let picture = await Self.load(name, pixels: pixels)
        if !Task.isCancelled { bitmap = picture }
      }
    }
  }

  private nonisolated static func decode(_ name: String, _ pixels: Int) -> CGImage? {
    guard let url = Bundle.main.url(forResource: name, withExtension: "webp"),
      let source = CGImageSourceCreateWithURL(url as CFURL, nil)
    else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(
      source, 0,
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceThumbnailMaxPixelSize: pixels,
        kCGImageSourceShouldCacheImmediately: true,
      ] as CFDictionary)
  }
}

struct Clay: View {
  let scene: String
  var character: String?
  var from: String?
  var swipe: ((Int) -> Void)?
  var awake = false
  var next: () -> Void = {}
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.colorScheme) private var scheme
  @Environment(\.displayScale) private var scale
  @State private var frame: Int?
  @State private var previous: String?
  @State private var outgoing: String?
  @State private var position: CGFloat = 0

  private static func photo(_ number: Int) -> String {
    number == 0 ? "pave" : String(format: "p%02d", number)
  }

  var body: some View {
    GeometryReader { area in
      let width = area.size.width
      let height = area.size.height
      let square = min(width, height / 0.72)
      let layer = character.flatMap { outgoing == nil && $0 == Tokens.firstBots[0][0] ? nil : $0 }
      let number = frame ?? Tokens.still[scene] ?? 0
      let photo = Self.photo(number)
      ZStack {
        ClayPicture(name: (layer == nil ? photo : "plateau-vide") + "-1600")
        if let layer {
          ClayPicture(name: layer + "-1600").offset(x: position * min(width, 2 * square))
        }
        if let outgoing {
          let direction: CGFloat = position > 0 ? 1 : -1
          ClayPicture(name: outgoing + "-1600").offset(
            x: (position - direction) * min(width, 2 * square))
        }
      }
      .allowsHitTesting(false)
      // What a swipe or the next step draws first is ready before it is needed.
      .task(id: [character ?? "", String(awake), "\(square)"]) {
        let all = Tokens.firstBots.map { $0[0] }
        var next = [String]()
        if let character, let at = all.firstIndex(of: character) {
          next = ["plateau-vide"] + [0, 1, all.count - 1].map { all[(at + $0) % all.count] }
        } else if awake, let first = Tokens.beats[scene + "-picker"]?.first {
          next = [Self.photo(first[0])]
        }
        for name in next where !Task.isCancelled {
          _ = await ClayPicture.load(
            name + "-1600", pixels: Int((2 * square * scale).rounded(.up)))
        }
      }
      .frame(width: 2 * square, height: square)
      .offset(x: width / 2 - square, y: (height - square) * (character == nil ? 0.66 : 0.55))
    }
    .background(Tokens.plate)
    .contentShape(Rectangle())
    .clipShape(RoundedRectangle(cornerRadius: Tokens.scene))
    .colorMultiply(scheme == .dark ? Color(white: Tokens.sceneDim) : .white)
    .accessibilityHidden(true)
    .allowsHitTesting(swipe != nil)
    .simultaneousGesture(
      DragGesture(minimumDistance: 40).onEnded { drag in
        let distance = drag.translation
        if abs(distance.width) > abs(distance.height) { swipe?(distance.width < 0 ? 1 : -1) }
      }, isEnabled: swipe != nil
    )
    .onChange(of: character) { before, after in
      guard !reduced, let before, let after,
        let old = Tokens.firstBots.firstIndex(where: { $0[0] == before }),
        let new = Tokens.firstBots.firstIndex(where: { $0[0] == after })
      else { return }
      outgoing = before
      let distance = new - old
      position =
        (distance == 1 - Tokens.firstBots.count
          || (distance > 0 && distance < Tokens.firstBots.count - 1)) ? 1 : -1
    }
    .task(id: character) {
      guard outgoing != nil else { return }
      let direction: CGFloat = position > 0 ? 1 : -1
      do {
        for step in 1...6 {
          try await Task.sleep(for: .milliseconds(Tokens.slideTime / 6))
          position = direction * CGFloat(6 - step) / 6
        }
        outgoing = nil
      } catch {}
    }
    .task(id: [scene, String(awake), String(reduced)]) {
      let key = awake ? (reduced ? "reduced" : "awake") : (previous ?? from ?? "") + "-" + scene
      previous = scene
      frame = nil
      do {
        if awake || !reduced {
          for beat in Tokens.beats[key] ?? [] {
            frame = beat[0]
            try await Task.sleep(for: .milliseconds(beat[1]))
          }
        }
        try Task.checkCancellation()
        if awake {
          next()
          return
        }
        frame = nil
        if scene == "picker" && !reduced {
          while !Task.isCancelled {
            try await Task.sleep(for: .milliseconds(Tokens.blinkEvery - Tokens.blink))
            frame = 18
            try await Task.sleep(for: .milliseconds(Tokens.blink))
            frame = nil
          }
        }
      } catch {}
    }
  }
}

struct StartFrame<Fields: View, Links: View, Corner: View>: View {
  let title: String
  let scene: Clay
  let label: String
  var status: String?
  var outline = false
  var busy = false
  var disabled = false
  let submit: () -> Void
  @ViewBuilder let fields: () -> Fields
  @ViewBuilder let links: () -> Links
  @ViewBuilder let corner: () -> Corner
  @ScaledMetric private var poster = Tokens.poster
  @ScaledMetric private var compact = Tokens.compactTitle
  @State private var measured: CGFloat = 0

  var body: some View {
    GeometryReader { area in
      let short = area.size.height + area.safeAreaInsets.top + area.safeAreaInsets.bottom < 760
      let gap: CGFloat = short ? 12 : 16
      let pad: CGFloat = short ? 16 : 24
      let logo = short ? Tokens.logoShort : Tokens.logo
      let field = short ? Tokens.fieldShort : Tokens.field
      let column = max(measured, compact * 1.1 + 3 * (field + gap))
      let room =
        area.size.height - column - pad * 2.5 - (short ? 46 : 60) - Tokens.primaryButton - 124
      let height = max(0, min((area.size.width - 48) * 0.9, room))
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          HStack {
            let box = Tokens.logoBox
            let scale = logo / box.height
            Tokens.wordmark?.applying(
              CGAffineTransform(scaleX: scale, y: scale)
                .translatedBy(x: -box.minX, y: -box.minY)
            )
            .fill(style: FillStyle(eoFill: true))
            .frame(width: box.width * scale, height: logo)
            .accessibilityLabel(t("Tangow"))
            Spacer()
            corner().font(.footnote).foregroundStyle(Tokens.mutedForeground)
          }.frame(height: short ? 46 : 60)
          scene.frame(height: height)
          VStack(alignment: .leading, spacing: gap) {
            let welcome = scene.scene == "welcome"
            Text(title).font(
              .system(size: welcome ? poster : compact, weight: welcome ? .heavy : .bold)
            )
            .tracking(welcome ? -poster * 0.045 : -compact * 0.025)
            .lineLimit(welcome ? 2 : scene.scene == "picker" ? 3 : nil)
            .minimumScaleFactor(welcome ? 0.45 : scene.scene == "picker" ? 0.8 : 1)
            .frame(minHeight: scene.scene == "picker" ? compact * 3.6 : 0, alignment: .topLeading)
            .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
            fields().textFieldStyle(StartField(height: field))
          }.onGeometryChange(for: CGFloat.self) {
            $0.size.height
          } action: {
            measured = $0
          }
          .padding(.top, pad)
          Spacer(minLength: pad)
          Button(action: submit) {
            Text(label).font(.body).foregroundStyle(
              outline
                ? Tokens.foreground
                : disabled && !busy ? Tokens.mutedForeground : Tokens.primaryForeground
            )
            .frame(maxWidth: .infinity, minHeight: Tokens.primaryButton)
            .background(
              outline ? Tokens.card : disabled && !busy ? Tokens.muted : Tokens.primary,
              in: Capsule()
            )
            .overlay { if outline { Capsule().strokeBorder(Tokens.input) } }
            .overlay(alignment: .trailing) {
              if busy {
                ProgressView().tint(outline ? Tokens.foreground : Tokens.primaryForeground)
                  .padding()
              }
            }
          }.buttonStyle(StartAction()).disabled(busy || disabled)
          Text(status ?? "").font(.subheadline).foregroundStyle(Tokens.destructive)
            .multilineTextAlignment(.center).frame(maxWidth: .infinity, minHeight: 36)
            .onChange(of: status) {
              if let status { AccessibilityNotification.Announcement(status).post() }
            }
          VStack(spacing: 0) { links() }
            .frame(maxWidth: .infinity, minHeight: 2 * Tokens.mobileStack, alignment: .top)
            .padding(.bottom, pad / 2)
        }.frame(minHeight: area.size.height).padding(.horizontal, 24)
      }.scrollDismissesKeyboard(.interactively)
    }.background(Tokens.background.ignoresSafeArea()).foregroundStyle(Tokens.foreground)
      .tint(Tokens.primary).buttonStyle(.plain)
  }
}

private struct StartField: TextFieldStyle {
  let height: CGFloat
  func _body(configuration: TextField<Self._Label>) -> some View {
    configuration.padding(.horizontal, 14).frame(minHeight: height)
      .background(Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.linkRadius))
      .overlay { RoundedRectangle(cornerRadius: Tokens.linkRadius).strokeBorder(Tokens.input) }
  }
}

/// Disabled colors already come from the theme. A second system dim makes the label disappear.
private struct StartAction: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(configuration.isPressed ? 0.75 : 1)
  }
}
