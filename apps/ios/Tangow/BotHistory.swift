import SwiftUI

func botDate(_ raw: String) -> Date? {
  try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
}

struct BotHistory: View {
  let page: BotModel
  @Environment(\.dynamicTypeSize) private var size
  @Binding var report: BotActivity.Item?
  var write: (() -> Void)? = nil

  var body: some View {
    Group {
      if let activity = page.activity {
        if activity.days.isEmpty { Text(t("No activity yet")).foregroundStyle(.secondary) }
        ForEach(activity.days) { day in
          Section(label(day)) {
            ForEach(day.rows) { row in
              if let runs = row.runs {
                DisclosureGroup(
                  isExpanded: Binding(
                    get: { page.expanded.contains(row.id) },
                    set: { open in
                      if open { page.expanded.insert(row.id) } else { page.expanded.remove(row.id) }
                    })
                ) {
                  ForEach(runs) { line($0) }
                } label: {
                  HStack {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(.green).frame(
                      minWidth: 26)
                    Text("\(row.title) (\(runs.count))")
                  }
                }.tint(.secondary)
              } else {
                line(row)
              }
            }
          }
        }
        if activity.cursor != nil && !page.failedEarlier {
          Button(t("Show earlier")) { Task { await page.loadActivity(earlier: true) } }
            .disabled(page.paging)
        }
      } else if page.loading {
        ProgressView(t("Loading…"))
      }
      if page.activityFailed {
        Button(t("Try again.")) { Task { await page.loadActivity(earlier: page.failedEarlier) } }
      }
    }
  }

  private func label(_ day: BotActivity.Day) -> String {
    guard !day.id.isEmpty, let date = botDate(day.time) else { return t("In progress") }
    if Calendar.current.isDateInToday(date) { return t("Today") }
    if Calendar.current.isDateInYesterday(date) { return t("Yesterday") }
    return date.formatted(.dateTime.day().month().year().locale(Language.shared.locale))
  }

  @ViewBuilder private func line(_ row: BotActivity.Item) -> some View {
    if let id = row.routineId, page.profile?.archived == false {
      NavigationLink {
        RoutineScreen(page, id)
      } label: {
        content(row)
      }
    } else if row.status != nil {
      HStack {
        Button {
          report = row
        } label: {
          HStack {
            content(row)
            Image(systemName: "chevron.forward").font(.caption.bold()).foregroundStyle(.tertiary)
          }.contentShape(Rectangle())
        }.buttonStyle(.plain)
        if row.stop == true && !page.locked {
          Button(role: .destructive) {
            Task { await page.stop(row) }
          } label: {
            Text(t("Stop")).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.borderless).disabled(page.stopping.contains(row.id))
        }
      }
    } else {
      let layout =
        size.isAccessibilitySize
        ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
      layout {
        content(row)
        if row.creation == true, let write, !page.locked, page.value("instructions").isEmpty {
          Button(action: write) {
            Text(t("Write its first instructions")).frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.borderless).tint(Tokens.primary)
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
        Text(page.routineFilter.isEmpty ? row.title : meta(row))
        if let reason = row.reason { Text(reason).font(.footnote).foregroundStyle(.secondary) }
        if page.routineFilter.isEmpty {
          Text(meta(row)).font(.subheadline).foregroundStyle(.secondary)
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
    }.frame(minHeight: 44).contentShape(Rectangle())
  }
}

@MainActor private func meta(_ row: BotActivity.Item) -> String {
  [
    row.time.flatMap(botDate)?.formatted(.dateTime.hour().minute().locale(Language.shared.locale)),
    row.detail,
  ]
  .compactMap { $0 }.joined(separator: " · ")
}

struct RunReport: View {
  struct Report: Decodable { let text, jump: String? }
  let page: BotModel
  let item: BotActivity.Item
  let open: (Chat, String) -> Void
  @State private var content: [Block] = []
  @State private var report: Report?
  @State private var failed = false
  @State private var attempt = 0
  @State private var detailsAttempt = 0
  @State private var detailsFailed = false
  @State private var detailsLoaded = false
  @State private var facts: RunFacts?
  @State private var selected: StepCall?
  @State private var storage = ReportStorage()
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 12) {
          Text(item.title).font(.title2.bold())
          Text(meta(item)).foregroundStyle(.secondary)
          if let reason = item.reason { Text(reason).foregroundStyle(.secondary) }
          if item.helper != true, !page.locked, let jump = report?.jump ?? item.source,
            let chat = item.group.map({ id in
              page.session.pages.flatMap(\.sections).flatMap(\.rows).first { $0.id == id }
            }) ?? page.chat
          {
            Button(t("Open in chat")) { open(chat, jump) }
          }
          if let facts {
            FactList(facts: facts, storage: storage, selected: $selected)
          } else if detailsFailed {
            if !failed { retry }
          } else if !detailsLoaded {
            ProgressView()
          }
          if report != nil {
            ForEach(content.indices, id: \.self) { BlockView(block: content[$0]) }
          } else if failed {
            retry
          } else {
            ProgressView(t("Loading…"))
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding()
      }
      .tint(Tokens.primary)
      .sheet(item: $selected) { CallDetail(call: $0).tint(Tokens.primary) }
      .toolbar { Button(t("Close")) { dismiss() } }
      .task(id: detailsAttempt) {
        guard !detailsLoaded else { return }
        detailsFailed = false
        let owner = storage
        owner.engine = page.session.engine
        do {
          facts = try await page.rpc(
            "runs/entries", ["runId": item.id], context: ["facts": item.id, "key": owner.key])
          detailsLoaded = true
        } catch { detailsFailed = !Task.isCancelled }
      }
      .task(id: attempt) {
        guard report == nil else { return }
        failed = false
        do {
          let result: Report = try await page.rpc(
            "runs/recap", ["runId": item.id],
            context: ["source": item.source ?? "", "status": item.status ?? ""])
          content = await page.session.engine?.reportBlocks(result.text ?? "") ?? []
          report = result
        } catch { failed = !Task.isCancelled }
      }
    }
  }

  private var retry: some View {
    Button {
      if failed {
        failed = false
        attempt += 1
      }
      if detailsFailed {
        detailsFailed = false
        detailsAttempt += 1
      }
    } label: {
      Text(t("Try again.")).frame(minHeight: 44).contentShape(Rectangle())
    }
  }
}
