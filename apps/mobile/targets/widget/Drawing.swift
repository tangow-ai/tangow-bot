import SwiftUI
import WidgetKit

typealias Object = [String: Any]

struct Drawing {
  let summary: String
  let background: Any
  let root: Object

  init?(_ frame: Object) {
    guard let summary = frame["summary"] as? String, !summary.isEmpty, summary.utf16.count <= 512,
      let tree = frame["tree"] as? Object,
      JSONSerialization.isValidJSONObject(frame),
      let bytes = try? JSONSerialization.data(
        withJSONObject: frame, options: .withoutEscapingSlashes),
      // Foundation writes 0.3 as 0.29999999999999999, so allow more than the server's 24 KiB.
      bytes.count <= 64 * 1024
    else { return nil }
    var remaining = 200
    func supported(_ node: Object, depth: Int) -> Bool {
      remaining -= 1
      guard depth <= 12, remaining >= 0 else { return false }
      switch node["type"] as? String {
      case "hstack", "vstack", "zstack":
        guard let children = node["children"] as? [Object] else { return false }
        return children.allSatisfy { supported($0, depth: depth + 1) }
      case "text": return (node["value"] as? String)?.utf16.count ?? 513 <= 512
      case "path": return (node["d"] as? String)?.utf8.count ?? 16385 <= 16384
      case "rect", "circle", "capsule", "spacer", "divider", "progress": return true
      default: return false
      }
    }
    self.summary = summary
    if supported(tree, depth: 1) {
      root = tree
      background = frame["background"] ?? "card"
    } else {
      root = ["type": "text", "value": summary, "lines": 6, "padding": 16]
      background = "card"
    }
  }
}

private func number(_ value: Any?, _ range: ClosedRange<CGFloat> = 0...1024) -> CGFloat? {
  guard let n = value as? NSNumber else { return nil }
  let x = CGFloat(truncating: n)
  return range.contains(x) ? x : nil
}

private func pair(_ value: Any?, _ range: ClosedRange<CGFloat>) -> CGPoint? {
  guard let a = value as? [Any], a.count == 2,
    let x = number(a[0], range), let y = number(a[1], range)
  else { return nil }
  return CGPoint(x: x, y: y)
}

struct Palette {
  let dark: Bool
  let accented: Bool

  private func variant(_ value: Any?) -> Any? {
    (value as? Object)?[dark ? "dark" : "light"] ?? value
  }

  private func color(_ value: Any?) -> Color {
    let name = variant(value) as? String ?? ""
    switch name {
    case "muted": return accented ? .white.opacity(0.75) : Tokens.mutedForeground
    case "card": return Tokens.card
    case "fill": return accented ? .white.opacity(0.2) : Tokens.well
    case "border": return accented ? .white.opacity(0.2) : (dark ? Tokens.well : Tokens.border)
    case "success": return Tokens.success
    case "warning": return Tokens.warning
    case "destructive": return Tokens.destructive
    default:
      guard name.first == "#", name.count == 7 || name.count == 9,
        let hex = UInt32(name.dropFirst(), radix: 16)
      else { return Tokens.foreground }
      let rgb = name.count == 7 ? hex : hex >> 8
      let alpha = name.count == 7 ? 1 : Double(hex & 255) / 255
      return Color(UIColor(rgb: rgb)).opacity(alpha)
    }
  }

  func paint(_ value: Any?) -> AnyShapeStyle {
    let selected = variant(value)
    guard let gradient = selected as? Object else { return AnyShapeStyle(color(selected)) }
    func point(_ key: String, _ fallback: UnitPoint) -> UnitPoint {
      guard let p = pair(gradient[key], 0...1) else { return fallback }
      return UnitPoint(x: p.x, y: p.y)
    }
    if let stops = gradient["linear"] as? [Any], (2...12).contains(stops.count) {
      return AnyShapeStyle(
        LinearGradient(
          colors: stops.map(color), startPoint: point("from", .top), endPoint: point("to", .bottom))
      )
    }
    if let stops = gradient["radial"] as? [Any], (2...12).contains(stops.count) {
      return AnyShapeStyle(
        RadialGradient(
          colors: stops.map(color), center: point("center", .center), startRadius: 0,
          endRadius: number(gradient["radius"], 0.001...1024) ?? 120))
    }
    return AnyShapeStyle(Tokens.foreground)
  }
}

private let alignments: [String: Alignment] = [
  "topLeading": .topLeading, "top": .top, "topTrailing": .topTrailing, "leading": .leading,
  "trailing": .trailing, "bottomLeading": .bottomLeading, "bottom": .bottom,
  "bottomTrailing": .bottomTrailing,
]

private func placement(_ node: Object) -> Alignment {
  alignments[node["frameAlign"] as? String ?? ""] ?? .center
}

private struct DrawingNode: View {
  let node: Object
  let palette: Palette
  @Environment(\.redactionReasons) private var reasons
  private var masked: Bool { node["private"] as? Bool == true && reasons.contains(.privacy) }
  private var type: String { node["type"] as? String ?? "" }

  var body: some View {
    let padding = node["padding"] as? Object
    let inset = number(node["padding"]) ?? 0
    let align = placement(node)
    let offset = pair(node["offset"], -1024...1024) ?? .zero
    let radius = number(node["radius"])
    let privateNode = node["private"] as? Bool == true
    primitive
      .padding(
        EdgeInsets(
          top: number(padding?["top"]) ?? inset, leading: number(padding?["leading"]) ?? inset,
          bottom: number(padding?["bottom"]) ?? inset,
          trailing: number(padding?["trailing"]) ?? inset)
      )
      .frame(width: number(node["width"]), height: number(node["height"]), alignment: align)
      .frame(
        maxWidth: node["width"] as? String == "fill" ? .infinity : nil,
        maxHeight: node["height"] as? String == "fill" ? .infinity : nil, alignment: align
      )
      .background {
        if !masked, let background = node["background"] {
          Rectangle().fill(palette.paint(background)).opacity(palette.accented ? 0.16 : 1)
        }
      }
      .modifier(CornerClip(radius: radius))
      .modifier(PrivateMask(enabled: privateNode, masked: masked, text: type == "text"))
      .opacity(number(node["opacity"], 0...1) ?? 1)
      .rotationEffect(.degrees(number(node["rotate"], -360...360) ?? 0))
      .offset(x: offset.x, y: offset.y)
      .widgetAccentable(node["accent"] as? Bool == true)
      .layoutPriority(type == "spacer" ? -1 : 0)
  }

  private var children: some View {
    let items = node["children"] as? [Object] ?? []
    return ForEach(items.indices, id: \.self) { DrawingNode(node: items[$0], palette: palette) }
  }

  @ViewBuilder private var primitive: some View {
    let align = node["align"] as? String ?? ""
    let gap = number(node["spacing"], -1024...1024) ?? 0
    switch type {
    case "vstack":
      VStack(
        alignment: ["leading": .leading, "trailing": .trailing][align] ?? .center, spacing: gap
      ) { children }
    case "hstack":
      HStack(
        alignment: ["top": .top, "bottom": .bottom, "baseline": .firstTextBaseline][align]
          ?? .center, spacing: gap
      ) { children }
    case "zstack": ZStack(alignment: alignments[align] ?? .center) { children }
    case "text":
      let weights: [String: Font.Weight] = [
        "light": .light, "medium": .medium, "semibold": .semibold, "bold": .bold, "heavy": .heavy,
        "black": .black,
      ]
      let designs: [String: Font.Design] = [
        "rounded": .rounded, "serif": .serif, "mono": .monospaced,
      ]
      let value = node["value"] as? String ?? ""
      Text(verbatim: masked ? (value.count > 3 ? "••••" : "•••") : value)
        .font(
          .system(
            size: number(node["size"], 1...512) ?? 15,
            weight: weights[node["weight"] as? String ?? ""] ?? .regular,
            design: designs[node["design"] as? String ?? ""] ?? .default)
        )
        .monospacedDigit().tracking(number(node["tracking"], -32...32) ?? 0)
        .lineLimit(Int(number(node["lines"], 1...16) ?? 1)).minimumScaleFactor(0.8)
        .multilineTextAlignment(["center": .center, "trailing": .trailing][align] ?? .leading)
        .foregroundStyle(palette.paint(node["color"])).fixedSize(horizontal: false, vertical: true)
    case "rect":
      drawn(RoundedRectangle(cornerRadius: number(node["radius"]) ?? 0, style: .continuous))
    case "circle":
      let trim = pair(node["trim"], 0...1) ?? CGPoint(x: 0, y: 1)
      drawn(Circle().trim(from: trim.x, to: max(trim.x, trim.y)))
    case "capsule": drawn(Capsule())
    case "path":
      let box = pair(node["viewBox"], 0.001...1024) ?? CGPoint(x: 100, y: 100)
      drawn(WidgetPath(data: node["d"] as? String ?? "", box: box))
    case "progress":
      GeometryReader { geo in
        Capsule().fill(palette.paint("border"))
          .overlay(alignment: .leading) {
            Capsule().fill(Tokens.foreground)
              .frame(width: geo.size.width * (number(node["value"], 0...1) ?? 0)).widgetAccentable()
          }
      }.frame(height: 6)
    case "divider": Rectangle().fill(palette.paint("border")).frame(height: 1)
    default: Spacer(minLength: 0)
    }
  }

  private func drawn(_ shape: some Shape) -> some View {
    let dash = (node["dash"] as? [Any] ?? []).prefix(16).compactMap { number($0, 0.01...1024) }
    return ZStack {
      if let fill = node["fill"] {
        shape.fill(palette.paint(fill))
          .opacity(palette.accented && node["accent"] as? Bool != true ? 0.5 : 1)
      }
      if let stroke = node["stroke"] {
        shape.stroke(
          palette.paint(stroke),
          style: StrokeStyle(
            lineWidth: number(node["strokeWidth"]) ?? 2,
            lineCap: .round, lineJoin: .round, dash: dash))
      }
    }
  }
}

private struct CornerClip: ViewModifier {
  let radius: CGFloat?
  @ViewBuilder func body(content: Content) -> some View {
    if let radius {
      content.clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
    } else {
      content
    }
  }
}

private struct PrivateMask: ViewModifier {
  let enabled: Bool
  let masked: Bool
  let text: Bool
  func body(content: Content) -> some View {
    if masked {
      if text {
        content.unredacted()
      } else {
        content.hidden().overlay {
          RoundedRectangle(cornerRadius: 5).fill(Tokens.mutedForeground.opacity(0.35))
        }
      }
    } else if enabled {
      content.privacySensitive()
    } else {
      content
    }
  }
}

struct DrawingView: View {
  let drawing: Drawing
  let palette: Palette
  @Environment(\.redactionReasons) private var reasons

  var body: some View {
    ViewThatFits(in: .vertical) {
      ForEach([1, 0.95, 0.9, 0.85, 0.8, 0.75] as [CGFloat], id: \.self) { scale in
        ScaledCanvas(scale: scale) {
          DrawingNode(node: drawing.root, palette: palette).scaleEffect(scale, anchor: .topLeading)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: placement(drawing.root))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: reasons.isEmpty ? drawing.summary : "Tangow"))
  }
}

// Measure on a proportionally larger canvas before scaling the whole drawing.
private struct ScaledCanvas: Layout {
  let scale: CGFloat
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let canvas = ProposedViewSize(
      width: proposal.width.map { $0 / scale }, height: proposal.height.map { $0 / scale })
    let size = subviews[0].sizeThatFits(canvas)
    return CGSize(width: size.width * scale, height: size.height * scale)
  }
  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    subviews[0].place(
      at: bounds.origin, anchor: .topLeading,
      proposal: ProposedViewSize(width: bounds.width / scale, height: bounds.height / scale))
  }
}
