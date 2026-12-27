import SwiftUI

/// A live face as the engine describes it, in the 1024 square the character images use.
struct Face: Decodable, Sendable {
  struct Gradient: Decodable {
    let x, y: CGFloat
    let r, to: CGFloat?
    let stops: [Stop]
    struct Stop: Decodable {
      let at: CGFloat
      let color: String
      let opacity: CGFloat
      init(from decoder: Decoder) throws {
        var list = try decoder.unkeyedContainer()
        at = try list.decode(CGFloat.self)
        color = try list.decode(String.self)
        opacity = try list.decode(CGFloat.self)
      }
    }
  }
  struct Turn: Decodable { let by, x, y: CGFloat }
  struct Stroke: Decodable {
    let path, color: String?
    let circle: [CGFloat]?
    let gradient: Gradient?
    let line, opacity, down: CGFloat?
    let turn: Turn?
  }
  struct Eye: Decodable {
    let x, y, r, round, reach, shut: CGFloat
    let under, pupil, lower, upper, closed: [Stroke]
  }
  struct Head: Decodable { let x, y, dx, dy, turn, squash: CGFloat }
  struct Crop: Decodable { let x, y, side: CGFloat }
  struct Blink: Decodable { let every, close, open: Double }
  struct Sweep: Decodable {
    let period: Double
    let x, y, tic: [CGFloat]
  }
  let character: String
  let crop: Crop
  /// Shown for two seconds after a run ends, then the face goes back to its rest.
  let reaction: Bool
  let head: Head
  let eyes: [Eye]
  let mouth: [Stroke]
  struct Glance: Decodable { let every, jitter, duration, x, y: Double }
  let glance: Glance?
  struct Pivot: Decodable { let x, y: CGFloat }
  let pivot: Pivot
  let shake: Double
  let blink: Blink?
  let sweep: Sweep?
}

/// The images of a face at one size, made away from the main thread.
struct Likeness: @unchecked Sendable {
  struct Part {
    let image: CGImage?
    let frame: CGRect
  }
  struct Eye {
    let pupil, lower, upper, closed: Part
    /// The openings the pupil and the upper lid move behind.
    let white, socket: CGRect
    let reach, shut: CGFloat
  }
  let body, under, mouth: Part
  let eyes: [Eye]
  let face: Face
  let size: CGFloat
  let scale: CGFloat

  init(_ face: Face, size: CGFloat, scale: CGFloat) {
    let k = size / face.crop.side
    func place(_ rect: CGRect) -> CGRect {
      CGRect(
        x: (rect.minX - face.crop.x) * k, y: (rect.minY - face.crop.y) * k,
        width: rect.width * k, height: rect.height * k)
    }
    func part(_ rect: CGRect, _ draw: (CGContext) -> Void) -> Part {
      let frame = place(rect)
      let format = UIGraphicsImageRendererFormat()
      format.scale = scale
      let image = UIGraphicsImageRenderer(size: frame.size, format: format).image {
        $0.cgContext.scaleBy(x: k, y: k)
        $0.cgContext.translateBy(x: -rect.minX, y: -rect.minY)
        draw($0.cgContext)
      }
      return Part(image: image.cgImage, frame: frame)
    }
    func part(_ rect: CGRect, _ strokes: [Face.Stroke]) -> Part {
      part(rect) { context in for stroke in strokes { stroke.draw(in: context) } }
    }
    func around(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGRect {
      CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)
    }
    let all = CGRect(x: face.crop.x, y: face.crop.y, width: face.crop.side, height: face.crop.side)
    let clay = Bundle.main.path(
      forResource: face.character, ofType: "webp"
    ).flatMap(UIImage.init(contentsOfFile:))
    body = part(all) { _ in clay?.draw(in: CGRect(x: 0, y: 0, width: 1024, height: 1024)) }
    under = part(all, face.eyes.flatMap(\.under))
    mouth = part(all, face.mouth)
    eyes = face.eyes.map { eye in
      let socket = around(eye.x, eye.y + 0.05 * eye.r, eye.round)
      var lid = socket
      lid.origin.y -= eye.shut
      lid.size.height += eye.shut
      return Eye(
        pupil: part(around(eye.x, eye.y, 1.6 * eye.r), eye.pupil),
        lower: part(around(eye.x, eye.y, eye.r), eye.lower),
        upper: part(lid, eye.upper), closed: part(socket, eye.closed),
        white: place(around(eye.x, eye.y, eye.r)), socket: place(socket),
        reach: eye.reach * k, shut: eye.shut * k)
    }
    self.face = face
    self.size = size
    self.scale = scale
  }
}

extension Face.Stroke {
  func draw(in context: CGContext) {
    context.saveGState()
    defer { context.restoreGState() }
    context.setAlpha(opacity ?? 1)
    if let turn {
      context.translateBy(x: turn.x, y: turn.y)
      context.rotate(by: turn.by * .pi / 180)
      context.translateBy(x: -turn.x, y: -turn.y)
    }
    context.translateBy(x: 0, y: down ?? 0)
    if let circle {
      context.addEllipse(
        in: CGRect(
          x: circle[0] - circle[2], y: circle[1] - circle[2], width: 2 * circle[2],
          height: 2 * circle[2]))
    } else if let path {
      context.addPath(outline(path))
    }
    if let gradient {
      context.clip()
      let colors = gradient.stops.map { shade($0.color, $0.opacity) }
      guard
        let ramp = CGGradient(
          colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray,
          locations: gradient.stops.map(\.at))
      else { return }
      let start = CGPoint(x: gradient.x, y: gradient.y)
      let options: CGGradientDrawingOptions = [
        .drawsBeforeStartLocation, .drawsAfterEndLocation,
      ]
      if let radius = gradient.r {
        context.drawRadialGradient(
          ramp, startCenter: start, startRadius: 0, endCenter: start, endRadius: radius,
          options: options)
      } else {
        context.drawLinearGradient(
          ramp, start: start, end: CGPoint(x: gradient.x, y: gradient.to ?? 0), options: options)
      }
    } else if let line {
      context.setLineWidth(line)
      context.setLineCap(.round)
      context.setLineJoin(.round)
      context.setStrokeColor(shade(color ?? "#000", 1))
      context.strokePath()
    } else {
      context.setFillColor(shade(color ?? "#000", 1))
      context.fillPath()
    }
  }
}

private func shade(_ hex: String, _ opacity: CGFloat) -> CGColor {
  var digits = hex.dropFirst().map(String.init)
  if digits.count == 3 { digits = digits.flatMap { [$0, $0] } }
  let value = Int(digits.joined(), radix: 16) ?? 0
  return CGColor(
    red: CGFloat(value >> 16 & 255) / 255, green: CGFloat(value >> 8 & 255) / 255,
    blue: CGFloat(value & 255) / 255, alpha: opacity)
}

/// The few path commands the shared face formulas write: M, L, Q and Z, all absolute.
private func outline(_ text: String) -> CGPath {
  let path = CGMutablePath()
  let scanner = Scanner(string: text)
  func point() -> CGPoint {
    CGPoint(x: scanner.scanDouble() ?? 0, y: scanner.scanDouble() ?? 0)
  }
  while let command = scanner.scanCharacter() {
    switch command {
    case "M": path.move(to: point())
    case "L": path.addLine(to: point())
    case "Q":
      let control = point()
      path.addQuadCurve(to: point(), control: control)
    default: path.closeSubpath()
    }
  }
  return path
}

/// Draws a likeness in layers. Its blinks and its sweep are looped by the system's render server,
/// so a live face costs the main thread nothing.
final class FaceView: UIView {
  private var held: String?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    layer.speed = window == nil ? 0 : 1
  }

  func show(_ likeness: Likeness?, key: String) {
    guard key != held else { return }
    let first = held == nil
    held = key
    let old = layer.sublayers ?? []
    if let likeness { layer.addSublayer(portrait(likeness)) }
    guard !first, window != nil else { return old.forEach { $0.removeFromSuperlayer() } }
    // The new expression fades over the old one, which leaves once covered.
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0
    fade.duration = 0.3
    if likeness != nil { layer.sublayers?.last?.add(fade, forKey: "arrive") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
      old.forEach { $0.removeFromSuperlayer() }
    }
  }

  private func portrait(_ likeness: Likeness) -> CALayer {
    let (face, size) = (likeness.face, likeness.size)
    let disc = CALayer()
    disc.frame = CGRect(x: 0, y: 0, width: size, height: size)
    disc.cornerRadius = size / 2
    disc.masksToBounds = true
    // The background of the still portraits, so nothing blinks when a face comes alive.
    disc.backgroundColor = CGColor(red: 0.894, green: 0.89, blue: 0.91, alpha: 1)
    func add(_ part: Likeness.Part, to parent: CALayer, from origin: CGPoint = .zero) -> CALayer {
      let layer = CALayer()
      layer.contents = part.image
      layer.contentsScale = likeness.scale
      layer.frame = part.frame.offsetBy(dx: -origin.x, dy: -origin.y)
      parent.addSublayer(layer)
      return layer
    }
    func opening(_ frame: CGRect, in parent: CALayer) -> CALayer {
      let layer = CALayer()
      layer.frame = frame
      layer.cornerRadius = frame.width / 2
      layer.masksToBounds = true
      parent.addSublayer(layer)
      return layer
    }
    _ = add(likeness.body, to: disc)
    let k = size / face.crop.side
    let head = CALayer()
    head.anchorPoint = CGPoint(
      x: (face.head.x - face.crop.x) / face.crop.side,
      y: (face.head.y - face.crop.y) / face.crop.side)
    head.frame = disc.bounds
    head.setAffineTransform(
      CGAffineTransform(translationX: face.head.dx * k, y: face.head.dy * k)
        .rotated(by: face.head.turn * .pi / 180).scaledBy(x: 1, y: face.head.squash))
    disc.addSublayer(head)
    _ = add(likeness.under, to: head)
    let blinks = face.blink.map(blinking)
    let glances = face.glance.map(glancing)
    let phase = Double.random(in: 0..<1)
    for eye in likeness.eyes {
      let white = opening(eye.white, in: head)
      let pupil = add(eye.pupil, to: white, from: eye.white.origin)
      _ = add(eye.lower, to: white, from: eye.white.origin)
      let socket = opening(eye.socket, in: head)
      let lid = add(eye.upper, to: socket, from: eye.socket.origin)
      _ = add(eye.closed, to: socket, from: eye.socket.origin)
      if let sweep = face.sweep {
        for (path, way) in [("transform.translation.x", sweep.x), ("transform.translation.y", sweep.y)] {
          let scan = loop(path, way.map { $0 * eye.reach }, over: sweep.period / 1000)
          scan.timeOffset = phase * scan.duration
          pupil.add(scan, forKey: path)
        }
      }
      if let glances {
        let offsets = glances.offsets.map {
          NSValue(cgSize: CGSize(width: $0.x * eye.reach, height: $0.y * eye.reach))
        }
        let move = loop("transform.translation", offsets, over: glances.length)
        move.keyTimes = glances.times.map { NSNumber(value: $0 / glances.length) }
        move.timingFunctions = Array(
          repeating: CAMediaTimingFunction(controlPoints: 0.23, 1, 0.32, 1),
          count: glances.times.count - 1)
        move.isAdditive = true
        pupil.add(move, forKey: "glance")
      }
      if let blinks {
        let blink = loop(
          "transform.translation.y", blinks.closed.map { $0 * eye.shut }, over: blinks.length)
        blink.keyTimes = blinks.times.map { NSNumber(value: $0 / blinks.length) }
        lid.add(blink, forKey: "blink")
      }
    }
    let mouth = add(likeness.mouth, to: head)
    let frame = mouth.frame
    mouth.anchorPoint = CGPoint(x: (face.pivot.x - face.crop.x) / face.crop.side,
      y: (face.pivot.y - face.crop.y) / face.crop.side)
    mouth.frame = frame
    if let sweep = face.sweep, sweep.tic.contains(where: { $0 != 0 }) {
      mouth.add(loop("transform.rotation", sweep.tic, over: sweep.period / 1000), forKey: "tic")
    }
    if face.shake > 0 {
      let wave = (0...16).map { CGFloat(sin(Double($0) * .pi / 8) * face.shake) }
      let shake = loop("transform.rotation", wave, over: 2 * .pi / 70)
      shake.isAdditive = true
      mouth.add(shake, forKey: "tremor")
    }
    return disc
  }

  private func loop(_ path: String, _ values: [Any], over length: Double) -> CAKeyframeAnimation
  {
    let animation = CAKeyframeAnimation(keyPath: path)
    animation.values = values
    animation.duration = length
    animation.repeatCount = .infinity
    animation.isRemovedOnCompletion = false
    animation.preferredFrameRateRange = .init(minimum: 24, maximum: 60, preferred: 30)
    return animation
  }

  private func glancing(_ plan: Face.Glance) -> (times: [Double], offsets: [CGPoint], length: Double) {
    var now = Double.random(in: 2...6)
    var times = [0.0]
    var offsets = [CGPoint.zero]
    for _ in 0..<8 {
      let target = CGPoint(
        x: Double.random(in: -0.45...0.45) - plan.x, y: Double.random(in: -0.3...0.2) - plan.y)
      let end = now + plan.duration / 1000
      times += [now, now + 0.25, end - 0.25, end]
      offsets += [.zero, target, target, .zero]
      now += (plan.every + .random(in: 0...plan.jitter)) / 1000
    }
    return (times + [now], offsets + [.zero], now)
  }

  /// Eight blinks at uneven moments, both lids together.
  private func blinking(_ blink: Face.Blink) -> (times: [Double], closed: [CGFloat], length: Double) {
    var times = [0.0]
    var closed: [CGFloat] = [0]
    var now = 0.8 + .random(in: 0...2.5)
    for _ in 0..<8 {
      times += [now, now + blink.close / 1000, now + (blink.close + blink.open) / 1000]
      closed += [0, 1, 0]
      now += (blink.every + .random(in: 0...3000)) / 1000
    }
    return (times + [now], closed + [0], now)
  }
}

/// A bot's portrait: a still image, alive while the bot works, for two seconds after a run it saw
/// end, and always when `live`.
struct Portrait: View {
  let character, status: String
  let working: Bool
  var size: CGFloat = 40
  var live = false
  @Environment(\.faces) private var faces
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduced
  @Environment(\.displayScale) private var scale
  @State private var shown: (key: String, likeness: Likeness?) = ("", nil)
  @State private var seen: String?

  private struct Look: Equatable {
    let character, status: String
    let live, reduced, active: Bool
  }

  var body: some View {
    ZStack {
      if let still = UIImage(named: character) ?? UIImage(named: "scout") {
        Image(uiImage: still).resizable().clipShape(.circle)
      }
      Canvas(key: shown.key, likeness: shown.likeness)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
    .task(id: Look(
      character: character, status: status, live: live, reduced: reduced, active: phase == .active)
    ) {
      guard phase == .active else { shown = ("still", nil); return }
      let before = seen ?? ""
      seen = status
      if !before.isEmpty, before != status, let face = await faces?.face(
        character, status: status, before: before, reduced: reduced), face.reaction
      {
        await show(face, "reaction " + status)
        do { try await Task.sleep(for: .seconds(2)) } catch { return }
      }
      guard live || working,
        let face = await faces?.face(character, status: status, before: "", reduced: reduced)
      else {
        shown = ("still", nil)
        return
      }
      await show(face, status)
    }
  }

  private func show(_ face: Face, _ key: String) async {
    let (size, scale) = (size, scale)
    let likeness = await Task.detached { Likeness(face, size: size, scale: scale) }.value
    if !Task.isCancelled { shown = ("\(character) \(key) \(reduced)", likeness) }
  }

  private struct Canvas: UIViewRepresentable {
    let key: String
    let likeness: Likeness?
    func makeUIView(context: Context) -> FaceView { FaceView() }
    func updateUIView(_ view: FaceView, context: Context) { view.show(likeness, key: key) }
  }
}

extension EnvironmentValues {
  /// Describes live faces; without it portraits stay still.
  @Entry var faces: Engine?
}
