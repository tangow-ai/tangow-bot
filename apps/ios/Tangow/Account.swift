import SwiftUI

/// The way into Settings, at the start of Home's header.
struct AccountButton: View {
  let initials: String?
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      // Drawn as a picture: the toolbar rounds a picture's glass to a circle, a text's to a pill.
      Image(size: CGSize(width: 26, height: 26)) { context in
        context.draw(
          Text(initials ?? "").font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Tokens.secondaryForeground),
          at: CGPoint(x: 13, y: 13))
      }
      // The toolbar keeps the first picture it is given.
      .id(initials)
    }
    .accessibilityLabel("Settings")
  }
}
