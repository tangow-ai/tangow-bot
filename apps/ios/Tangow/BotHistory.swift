import SwiftUI

func botDate(_ raw: String) -> Date? {
  try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
}

struct BotHistory: View {
  let page: BotModel
  @Environment(\.dynamicTypeSize) private var size
  @Binding var report: BotActivity.Item?

  var body: some View {
    Group {
      if let activity = page.activity {
        if activity.days.isEmpty { Text(t("No activity yet")).foregroundStyle(.secondary) }
        ForEach(activity.days) { day in
          Section(label(day)) {
            ForEach(day.rows) { row in
              if let runs = row.runs {
                DisclosureGroup {
                  ForEach(runs) { line($0) }
                } label: {
                  Text("\(row.title) (\(runs.count))")
                }
              } else {
                line(row)
              }
            }
          }
        }
        if activity.cursor != nil {
          Button(t("Show earlier")) { Task { await page.loadActivity(earlier: true) } }
            .disabled(page.loading)
        }
      } else if page.loading {
        ProgressView(t("Loading…"))
      }
      if page.activityFailed {
        Button(t("Try again.")) { Task { await page.loadActivity() } }
      }
    }

  }

  private func label(_ day: BotActivity.Day) -> String {
    guard !day.id.isEmpty, let date = botDate(day.time) else { return t("In progress") }
    if Calendar.current.isDateInToday(date) { return t("Today") }
    if Calendar.current.isDateInYesterday(date) { return t("Yesterday") }
    return date.formatted(date: .abbreviated, time: .omitted)
  }

  @ViewBuilder private func line(_ row: BotActivity.Item) -> some View {
    if row.state != nil && row.state != "running" && row.stop != true {
      Button {
        report = row
      } label: {
        HStack {
          content(row)
          Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
        }
      }.buttonStyle(.plain)
    } else {
      let layout =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
      layout {
        content(row)
        if row.stop == true && !page.locked {
          Button(t("Stop"), role: .destructive) { Task { await page.stop(row) } }
            .buttonStyle(.borderless).disabled(page.stopping.contains(row.id))
        }
      }
    }
  }

  private func content(_ row: BotActivity.Item) -> some View {
    let icon =
      [
        "done": "checkmark.circle.fill", "failed": "xmark.circle.fill", "cancelled": "stop.circle",
        "running": "circle.dotted", "waiting": "clock",
      ][row.state ?? ""] ?? "plus.circle"
    return HStack {
      Image(systemName: icon).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(minWidth: 26)
        .accessibilityHidden(true)
        .foregroundStyle(
          row.state == "failed" ? Color.red : row.state == "done" ? .green : .secondary)
      VStack(alignment: .leading) {
        Text(row.title)
        if let reason = row.reason { Text(reason).font(.footnote).foregroundStyle(.secondary) }
        Text(meta(row)).font(.subheadline).foregroundStyle(.secondary)
      }.frame(maxWidth: .infinity, alignment: .leading)
    }.frame(minHeight: 44).contentShape(Rectangle())
  }
}

private func meta(_ row: BotActivity.Item) -> String {
  [row.time.flatMap(botDate)?.formatted(date: .omitted, time: .shortened), row.detail]
    .compactMap { $0 }.joined(separator: " · ")
}

struct RunReport: View {
  struct Report: Decodable { let text, jump: String? }
  let page: BotModel
  let item: BotActivity.Item
  @State private var report: Report?
  @State private var failed = false
  @State private var attempt = 0
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Text(item.title).font(.title2.bold())
          Text(meta(item)).foregroundStyle(.secondary)
          if let reason = item.reason { Text(reason).foregroundStyle(.secondary) }
          if item.helper != true, !page.locked, let jump = report?.jump ?? item.source,
            let chat = item.group.map({ id in
              page.session.pages.flatMap(\.sections).flatMap(\.rows).first { $0.id == id }
            }) ?? page.chat
          {
            NavigationLink(t("Open in chat")) {
              ThreadView(conversation: page.session.conversation(with: chat), entry: jump)
            }
          }
          if let report {
            if let text = report.text {
              Text(
                (try? AttributedString(
                  markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
                )) ?? AttributedString(text)
              )
              .textSelection(.enabled).environment(\.openURL, OpenURLAction { _ in .discarded })
            }
          } else if failed {
            Button(t("Try again.")) { attempt += 1 }
          } else {
            ProgressView(t("Loading…"))
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding()
      }
      .toolbar { Button(t("Close")) { dismiss() } }
      .task(id: attempt) {
        failed = false
        do {
          report = try await page.rpc(
            "runs/recap", ["runId": item.id],
            context: ["source": item.source ?? "", "state": item.state ?? ""])
        } catch { failed = true }
      }
    }
  }
}
