import SwiftUI
import WidgetKit

struct HomeCard: View {
  let entry: HomeEntry
  let palette: Palette

  @ViewBuilder var backdrop: some View {
    switch entry.state {
    case .drawing(let drawing): Rectangle().fill(palette.paint(drawing.background))
    case .gallery: Train.navy
    default: Tokens.card
    }
  }

  @ViewBuilder var body: some View {
    switch entry.state {
    case .drawing(let drawing): DrawingView(drawing: drawing, palette: palette)
    case .gallery: Train(accented: palette.accented)
    case .empty:
      VStack(spacing: 8) {
        if let avatar = AvatarRenderer.character(entry.destination?.character) {
          artwork(Image(uiImage: avatar)).frame(width: 99, height: 99)
            .offset(x: -1, y: 1.4).frame(width: 84, height: 84).clipShape(Circle())
        }
        Text("Nothing to report").font(.system(size: 14)).foregroundStyle(Tokens.mutedForeground)
      }
    case .signedOut:
      VStack(spacing: 12) {
        if let mark = UIImage(named: "tangow-mark") {
          artwork(Image(uiImage: mark)).frame(width: 44, height: 44)
            .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
        }
        Text("Sign in to Tangow").font(.system(size: 15, weight: .semibold)).foregroundStyle(
          Tokens.foreground)
      }
    case .loading:
      GeometryReader { geo in
        VStack(alignment: .leading, spacing: 0) {
          block(geo.size.width * 0.4, 14)
          Spacer(minLength: 0)
          block(geo.size.width * 0.7, 38)
          Spacer(minLength: 0)
          block(geo.size.width * 0.55, 14)
        }
      }.padding(18)
    }
  }

  private func block(_ width: CGFloat, _ height: CGFloat) -> some View {
    RoundedRectangle(cornerRadius: height == 14 ? 6 : 8).fill(
      palette.dark ? Tokens.well : Tokens.muted
    )
    .frame(width: width, height: height).opacity(palette.accented ? 0.3 : 1)
  }

  @ViewBuilder private func artwork(_ image: Image) -> some View {
    if palette.accented {
      image.resizable().luminanceToAlpha().accessibilityHidden(true)
    } else {
      image.resizable().accessibilityHidden(true)
    }
  }
}

private struct Train: View {
  let accented: Bool
  static let navy = Color(UIColor(rgb: 0x0E1A2B))
  let yellow = Color(UIColor(rgb: 0xFFC845))

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text(verbatim: "Lyon Part-Dieu").font(.system(size: 17, weight: .semibold)).foregroundStyle(
          .white)
        Spacer()
        Text("Platform 12").font(.system(size: 13, weight: .bold))
          .foregroundStyle(accented ? Color.white : Self.navy)
          .padding(.horizontal, 8).frame(height: 22)
          .background(yellow.opacity(accented ? 0.2 : 1), in: RoundedRectangle(cornerRadius: 6))
      }
      Spacer(minLength: 0)
      Text(verbatim: "08:04").font(.system(size: 52, weight: .bold)).tracking(-1)
        .foregroundStyle(yellow).widgetAccentable()
      Spacer(minLength: 0)
      HStack {
        Text("Coach 7, seat 42")
        Spacer()
        Text("Arrives 10:02")
      }.font(.system(size: 14)).foregroundStyle(Color(UIColor(rgb: 0xC5D0DE)))
    }.lineLimit(1).minimumScaleFactor(0.8).padding(.horizontal, 18).padding(.vertical, 16)
  }
}
