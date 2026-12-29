import AppIntents
import SwiftUI
import WidgetKit

// Future optional parameters can be added without replacing already placed widgets.
struct HomeIntent: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Tangow"
}

struct HomeProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> HomeEntry { HomeEntry(.loading) }

  func snapshot(for configuration: HomeIntent, in context: Context) async -> HomeEntry {
    if context.isPreview { return HomeEntry(.gallery) }
    return await HomeTimeline.entries(refresh: false).first ?? HomeEntry(.loading)
  }

  func timeline(for configuration: HomeIntent, in context: Context) async -> Timeline<HomeEntry> {
    let entries = await HomeTimeline.entries(refresh: true)
    return Timeline(entries: entries, policy: .after(.now.addingTimeInterval(30 * 60)))
  }
}

@main struct HomeWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "TangowHome", intent: HomeIntent.self, provider: HomeProvider()) {
      entry in
      WidgetContainer(entry: entry)
    }
    .configurationDisplayName("Tangow")
    .description("What matters now, chosen by your bot.")
    .supportedFamilies([.systemMedium])
    .contentMarginsDisabled()
  }
}

private struct WidgetContainer: View {
  let entry: HomeEntry
  @Environment(\.colorScheme) var scheme
  @Environment(\.widgetRenderingMode) var mode
  var body: some View {
    let card = HomeCard(
      entry: entry, palette: Palette(dark: scheme == .dark, accented: mode == .accented))
    card.containerBackground(for: .widget) { card.backdrop }
      .widgetURL(entry.destination?.url)
  }
}
