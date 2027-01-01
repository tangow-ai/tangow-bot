import AppIntents
import SwiftUI
import WidgetKit

struct HomeChoice: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Tangow"
  static let defaultQuery = HomeChoices()
  static let automatic = HomeChoice(id: "default", title: nil, bot: nil)

  let id: String
  let title: String?
  let bot: String?

  var widgetID: String? { id == Self.automatic.id ? nil : id }

  var displayRepresentation: DisplayRepresentation {
    if let title {
      return DisplayRepresentation(title: "\(title)", subtitle: bot.map { "\($0)" })
    }
    if let bot { return DisplayRepresentation(title: "Chosen by \(bot)") }
    return DisplayRepresentation(title: "Tangow")
  }
}

struct HomeChoices: EntityQuery {
  func suggestedEntities() async throws -> [HomeChoice] {
    guard let session = try ExtensionSession.load(),
      let list = try await HomeTimeline.fetch(session, "list", [:]),
      let rows = list["widgets"] as? [Object],
      try ExtensionSession.load()?.owner == session.owner
    else { throw URLError(.userAuthenticationRequired) }
    let first = HomeChoice(
      id: HomeChoice.automatic.id, title: nil, bot: list["primaryBotName"] as? String)
    return [first]
      + rows.compactMap { row in
        guard let id = row["id"] as? String, let title = row["title"] as? String else { return nil }
        return HomeChoice(id: id, title: title, bot: row["botName"] as? String)
      }
  }

  func defaultResult() async -> HomeChoice? {
    (try? await suggestedEntities().first) ?? .automatic
  }

  func entities(for identifiers: [String]) async -> [HomeChoice] {
    // An unavailable account or network says nothing about whether a choice still exists.
    guard let choices = try? await suggestedEntities() else {
      return identifiers.map { HomeChoice(id: $0, title: nil, bot: nil) }
    }
    return choices.filter { identifiers.contains($0.id) }
  }
}

struct HomeIntent: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Tangow"
  @Parameter(title: "Show") var choice: HomeChoice?
}

struct HomeProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> HomeEntry { HomeEntry(.loading) }

  func snapshot(for configuration: HomeIntent, in context: Context) async -> HomeEntry {
    if context.isPreview { return HomeEntry(.gallery) }
    return await HomeTimeline.entries(id: configuration.choice?.widgetID, refresh: false).first
      ?? HomeEntry(.loading)
  }

  func timeline(for configuration: HomeIntent, in context: Context) async -> Timeline<HomeEntry> {
    let entries = await HomeTimeline.entries(
      id: configuration.choice?.widgetID, refresh: true, shown: !context.isPreview)
    // Retry an unavailable first drawing sooner while keeping the usual cadence for cached data.
    let minutes: TimeInterval
    if case .loading = entries.first?.state { minutes = 20 } else { minutes = 30 }
    return Timeline(entries: entries, policy: .after(.now.addingTimeInterval(minutes * 60)))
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
