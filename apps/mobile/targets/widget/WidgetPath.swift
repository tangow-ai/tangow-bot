import SwiftUI

/// The format's absolute and relative path commands, in viewBox coordinates.
struct WidgetPath: Shape {
  let data: String
  let box: CGPoint
  private static let tokens = try? NSRegularExpression(
    pattern: #"[MLHVCQZmlhvcqz]|[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)"#)

  func path(in rect: CGRect) -> Path {
    var path = Path()
    var current = CGPoint.zero
    var start = CGPoint.zero
    var command = ""
    var values: [CGFloat] = []
    let arity = ["M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "Q": 4]
    func scaled(_ p: CGPoint) -> CGPoint {
      CGPoint(x: rect.minX + p.x / box.x * rect.width, y: rect.minY + p.y / box.y * rect.height)
    }
    let string = data as NSString
    let matches =
      Self.tokens?.matches(in: data, range: NSRange(location: 0, length: string.length)) ?? []
    for match in matches {
      let token = string.substring(with: match.range)
      guard let value = Double(token) else {
        command = token
        values.removeAll()
        if token.uppercased() == "Z" {
          path.closeSubpath()
          current = start
        }
        continue
      }
      let op = command.uppercased()
      guard abs(value) <= 10000, let count = arity[op] else { return Path() }
      values.append(value)
      guard values.count == count else { continue }
      let relative = command != op
      let origin = relative ? current : .zero
      func point(_ i: Int) -> CGPoint {
        CGPoint(x: origin.x + values[i], y: origin.y + values[i + 1])
      }
      switch op {
      case "M":
        current = point(0)
        start = current
        path.move(to: scaled(current))
        command = relative ? "l" : "L"
      case "C":
        current = point(4)
        path.addCurve(to: scaled(current), control1: scaled(point(0)), control2: scaled(point(2)))
      case "Q":
        current = point(2)
        path.addQuadCurve(to: scaled(current), control: scaled(point(0)))
      default:
        if op == "H" {
          current.x = origin.x + value
        } else if op == "V" {
          current.y = origin.y + value
        } else {
          current = point(0)
        }
        path.addLine(to: scaled(current))
      }
      values.removeAll()
    }
    return path
  }
}
