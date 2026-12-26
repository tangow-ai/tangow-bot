import SwiftUI

struct UsageReport: Decodable, Identifiable {
  struct Amount: Decodable {
    let count: Int
    let inputTokens, outputTokens: Double
    let per: String?
    var summary: String {
      let runs = per == "run"
      let number = count.formatted(.number.locale(Language.shared.locale))
      let label =
        runs
        ? (count == 1 ? t("1 run") : t("{count} runs", ["count": number]))
        : (count == 1 ? t("1 compaction") : t("{count} compactions", ["count": number]))
      let values = ["count": label, "input": tokens(inputTokens), "output": tokens(outputTokens)]
      if per == nil { return t("{count} · {input} in · {output} out", values) }
      return runs
        ? t("{count} · {input} in · {output} out / run", values)
        : t("{count} · {input} in · {output} out / compaction", values)
    }
  }
  struct Row: Decodable {
    let key, label: String
    let deleted: Bool
    let avatar: String?
    let inputTokens, outputTokens: Double
    let average: Amount?
  }
  struct Totals: Decodable {
    let inputTokens, outputTokens: Double
    let compactions: Amount
  }
  let id, label: String
  let totals: Totals
  let rows: [Row]
  let average: Amount?
}

private func tokens(_ number: Double) -> String {
  number.rounded().formatted(
    .number.notation(.compactName).precision(.significantDigits(1...3)).locale(
      Language.shared.locale))
}

struct Usage: View {
  let api: Services
  var focus = ""
  var key = ""
  var title = t("Usage")
  @State var period = "30d"
  @State private var dimension = 0
  @State private var reports: [UsageReport]?
  @State private var loadedPeriod: String?
  @State private var failed = false
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    List {
      Picker(t("Period"), selection: $period) {
        Text(t("7d")).tag("7d")
        Text(t("30d")).tag("30d")
        Text(t("All")).tag("all")
      }.pickerStyle(.segmented)
      if let reports {
        let report = reports[dimension]
        if report.rows.isEmpty {
          Text(t("No usage in this period."))
        } else {
          VStack(alignment: .leading) {
            amounts(report.totals.inputTokens, report.totals.outputTokens).font(.title2)
            if let average = report.average, average.per == "run" { Text(average.summary) }
            if report.totals.compactions.count > 0 { Text(report.totals.compactions.summary) }
          }
          Picker(t("Breakdown"), selection: $dimension) {
            ForEach(reports.indices, id: \.self) { Text(reports[$0].label).tag($0) }
          }.pickerStyle(.segmented)
          ForEach(report.rows, id: \.key) { row in
            NavigationLink {
              Usage(api: api, focus: report.id, key: row.key, title: row.label, period: period)
            } label: {
              VStack(alignment: .leading) {
                HStack {
                  if let avatar = row.avatar {
                    Portrait(character: avatar, status: "", working: false, size: 28)
                      .accessibilityHidden(true)
                  }
                  Text(row.label).font(.headline)
                }
                if row.deleted { Text(t("Deleted")) }
                amounts(row.inputTokens, row.outputTokens)
                if let average = row.average {
                  Text(average.summary).font(.footnote).foregroundStyle(.secondary)
                }
              }
            }
          }
        }
      } else if failed {
        Button(t("Try again")) { Task { await load() } }
      }
      Text(t("Model spend uses your provider keys.")).font(.footnote).foregroundStyle(.secondary)
    }.navigationTitle(title).overlay { if reports == nil && !failed { ProgressView() } }.task(
      id: period
    ) { if loadedPeriod != period { await load() } }
  }
  func amounts(_ input: Double, _ output: Double) -> some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
    return layout {
      Text(t("{value} in", ["value": tokens(input)]))
      Text(t("{value} out", ["value": tokens(output)]))
    }
  }
  func load() async {
    loadedPeriod = nil
    reports = nil
    failed = false
    do {
      let raw = try await api.raw("usage/breakdown", ["period": period])
      let next = try await api.session.engine?.usage(raw, focus, key)
      try api.check()
      reports = next
      loadedPeriod = period
    } catch { if !Task.isCancelled { failed = true } }
  }
}
