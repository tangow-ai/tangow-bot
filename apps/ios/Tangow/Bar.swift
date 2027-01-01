import SwiftUI

enum Place: Hashable {
  case primary, home, turns, library, search

  /// The capsule's tabs, in order. The primary bot has a button of its own beside them.
  static var tabs: [(place: Place, name: String, icon: String, chosen: String)] { [
    (.home, t("Home"), "house", "house.fill"),
    (.turns, t("Your turn"), "tray", "tray.fill"),
    (.library, t("Library"), "books.vertical", "books.vertical.fill"),
    (.search, t("Search"), "magnifyingglass", "magnifyingglass"),
  ] }
}

/// Expo's tab bar. It floats over every screen, conversations included.
struct Bar: View {
  var waiting = false
  let primary: Chat?
  @Binding var place: Place
  /// Called when the open tab is tapped again.
  let again: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduced
  @State private var changes = 0
  @State private var covered = false

  /// How far the bar's top sits above a screen's safe area, for a bar that rests just over the
  /// home indicator, or 12 points from the edge without one.
  static func height(over inset: CGFloat) -> CGFloat { foot(inset) + Tokens.tabBar - inset }
  private static func foot(_ inset: CGFloat) -> CGFloat { max(inset - 13, 12) }

  var body: some View {
    GeometryReader { screen in
      let foot = Self.foot(screen.safeAreaInsets.bottom)
      HStack(spacing: 8) {
        if let primary { button(primary) }
        capsule
      }
      .padding(.horizontal, Tokens.tabBarInset).padding(.bottom, foot)
      .accessibilityElement(children: .contain)
      .accessibilityAddTraits(.isTabBar).accessibilityIdentifier("tabs")
      .frame(maxHeight: .infinity, alignment: .bottom)
      .ignoresSafeArea()
    }
    // The keyboard slides over the bar.
    .ignoresSafeArea(.keyboard).accessibilityHidden(covered)
    .sensoryFeedback(.selection, trigger: changes)
    .onReceive(
      NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)
    ) { change in
      // A hardware keyboard leaves at most a short strip, or nothing, on screen.
      guard let screen = change.object as? UIScreen,
        let end = change.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
      else { return }
      covered = screen.bounds.maxY - end.minY > 2 * Tokens.tabBar
    }
  }

  private func press(_ target: Place) {
    guard target != place else { return again() }
    place = target
    changes += 1
  }

  private func button(_ bot: Chat) -> some View {
    Button {
      press(.primary)
    } label: {
      Portrait(
        character: bot.avatar, status: bot.status, working: bot.working, size: Tokens.tabBarAvatar
      )
      .padding(4)
      .overlay {
        if place == .primary { Circle().strokeBorder(Tokens.foreground, lineWidth: 2) }
      }
      .frame(width: Tokens.tabBar, height: Tokens.tabBar).contentShape(.circle)
    }
    .buttonStyle(Dimming(opacity: 0.7))
    .controlGlass(in: .circle)
    .accessibilityLabel(bot.name)
    .accessibilityAddTraits(place == .primary ? .isSelected : [])
    .accessibilityShowsLargeContentViewer {
      Label {
        Text(bot.name)
      } icon: {
        Image(systemName: "person.crop.circle")
      }
    }
  }

  private var capsule: some View {
    let chosen = Place.tabs.firstIndex { $0.place == place }
    return HStack(spacing: 0) {
      ForEach(Place.tabs, id: \.place) { tab in
        let selected = tab.place == place
        Button {
          press(tab.place)
        } label: {
          Image(systemName: selected ? tab.chosen : tab.icon).resizable().scaledToFit()
            .fontWeight(.medium).frame(width: 22, height: 22)
            .foregroundStyle(selected ? Tokens.foreground : Tokens.mutedForeground)
            .overlay(alignment: .topTrailing) {
              if waiting && tab.place == .turns {
                Circle().fill(Tokens.foreground).frame(width: 8, height: 8).offset(x: 4, y: -3)
              }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(.capsule)
        }
        .buttonStyle(Dimming(opacity: 0.7))
        .accessibilityLabel(
          waiting && tab.place == .turns ? t("Your turn, things are waiting") : tab.name
        )
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(tab.name, systemImage: tab.icon) }
      }
    }
    .background {
      // Leaving for the primary bot takes the pill away, so it comes back in place.
      if let chosen {
        GeometryReader { row in
          let width = row.size.width / CGFloat(Place.tabs.count)
          Capsule().fill(Color(uiColor: .secondarySystemFill))
            .frame(width: width).offset(x: width * CGFloat(chosen))
        }
        .animation(reduced ? nil : Tokens.slide, value: chosen)
        .transition(.identity)
      }
    }
    .padding(Tokens.tabBarPadding).frame(height: Tokens.tabBar)
    .controlGlass(in: .capsule)
  }
}

extension EnvironmentValues {
  /// How much of a screen's bottom the bar takes, above the safe area.
  @Entry var bar: CGFloat = 0
}

extension View {
  /// Keeps a screen's content clear of the bar. It goes inside a navigation stack: one does not
  /// hand the padding around it down to its screens.
  func aboveBar() -> some View { modifier(AboveBar()) }
}

private struct AboveBar: ViewModifier {
  @Environment(\.bar) private var room
  func body(content: Content) -> some View { content.safeAreaPadding(.bottom, room) }
}
