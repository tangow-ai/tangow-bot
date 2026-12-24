import SwiftUI

/// The way into the person's account, at the start of Home's header.
struct AccountMenu: View {
  let session: Session

  var body: some View {
    Menu {
      Button("Sign out", role: .destructive) { Task { await session.logout() } }
    } label: {
      // Drawn as a picture: the toolbar rounds a picture's glass to a circle, a text's to a pill.
      Image(size: CGSize(width: 26, height: 26)) { context in
        context.draw(
          Text(session.initials ?? "").font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Tokens.secondaryForeground),
          at: CGPoint(x: 13, y: 13))
      }
      // The toolbar keeps the first picture it is given.
      .id(session.initials)
    }
    .accessibilityLabel("Account")
  }
}
