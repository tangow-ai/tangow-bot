import SwiftUI

/// Expo's grey light behind Home and Search. With an `edge` it draws only that much of its top,
/// laid over the rows so they are gone under the header, and fades out just below.
struct Ambient: View {
  var edge: CGFloat?
  private static let fade: CGFloat = 24

  var body: some View {
    Canvas { context, screen in
      if let edge {
        // Eased at both ends, so the fade neither starts nor stops on a visible line.
        let stops = stride(from: 0, through: 1, by: 0.125).map { t in
          Gradient.Stop(color: .black.opacity((1 + cos(Double.pi * t)) / 2), location: t)
        }
        context.clipToLayer { mask in
          mask.fill(
            Path(CGRect(x: 0, y: 0, width: screen.width, height: edge + Self.fade)),
            with: .linearGradient(
              Gradient(stops: stops), startPoint: CGPoint(x: 0, y: edge),
              endPoint: CGPoint(x: 0, y: edge + Self.fade)))
        }
      }
      let slant = Tokens.ambientAngle * .pi / 180
      let way = CGPoint(x: sin(slant), y: -cos(slant))
      let half = (abs(way.x) * screen.width + abs(way.y) * screen.height) / 2
      let middle = CGPoint(x: screen.width / 2, y: screen.height / 2)
      context.fill(
        Path(CGRect(origin: .zero, size: screen)),
        with: .linearGradient(
          Gradient(colors: [Tokens.ambientTop, Tokens.ambientFloor]),
          startPoint: CGPoint(x: middle.x - way.x * half, y: middle.y - way.y * half),
          endPoint: CGPoint(x: middle.x + way.x * half, y: middle.y + way.y * half)))
      // An oval around the top corner: a circle, stretched.
      let reach = Tokens.ambientReach
      context.scaleBy(x: screen.width * reach.width, y: screen.height * reach.height)
      context.fill(
        Path(CGRect(x: 0, y: 0, width: 1 / reach.width, height: 1 / reach.height)),
        with: .radialGradient(
          Gradient(colors: [Tokens.ambientGlow, Tokens.ambientGlow.opacity(0)]), center: .zero,
          startRadius: 0, endRadius: 1))
    }
    .ignoresSafeArea().allowsHitTesting(false).accessibilityHidden(true)
  }
}

extension View {
  /// Puts a list on the ambient light, its rows fading out around the bar and, unless the system
  /// already does it, under the header.
  func onAmbient(header: Bool) -> some View {
    scrollEdgeEffectHidden(true, for: header ? [.top, .bottom] : .bottom)
      .overlay {
        GeometryReader { screen in
          let insets = screen.safeAreaInsets
          if header { Ambient(edge: insets.top) }
          // Solid from halfway down, so a row between the two pills has already faded.
          LinearGradient(
            stops: [0, 0.95, 0.95].enumerated().map {
              .init(color: Tokens.ambientFloor.opacity($1), location: Double($0) / 2)
            }, startPoint: .top, endPoint: .bottom
          )
          .frame(height: insets.bottom + 24)
          .frame(maxHeight: .infinity, alignment: .bottom)
          .ignoresSafeArea()
        }
        .ignoresSafeArea(.keyboard).allowsHitTesting(false)
      }
      .background { Ambient() }
  }

  /// A control's glass: tinted as Expo's, opaque under Reduce Transparency.
  func controlGlass(in shape: some InsettableShape) -> some View {
    background { ControlGlass(shape: shape).edge(Tokens.composerRestEdge, of: shape) }
  }

  /// The hairline around a surface.
  func edge(_ edge: Tokens.Edge, of shape: some InsettableShape) -> some View {
    overlay {
      shape.inset(by: -edge.width / 2).stroke(edge.ring, lineWidth: edge.width)
        .allowsHitTesting(false)
    }
  }
}

private struct ControlGlass<S: InsettableShape>: View {
  let shape: S
  @Environment(\.accessibilityReduceTransparency) private var opaque
  var body: some View {
    if opaque {
      shape.fill(Tokens.card)
    } else {
      Color.clear.glassEffect(.regular.tint(Tokens.control), in: shape)
    }
  }
}

/// Dims what is pressed.
struct Dimming: ButtonStyle {
  let opacity: Double
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(configuration.isPressed ? opacity : 1)
  }
}
