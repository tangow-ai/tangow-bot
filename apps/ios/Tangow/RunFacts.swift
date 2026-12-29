import SwiftUI

struct RunFacts: Decodable {
  struct Fact: Decodable { let label, value: String }
  let summary: String
  let rows: [Fact]
  let calls: [String]
}

// Keep the log's payloads in the engine for the lifetime of this sheet.
final class ReportStorage {
  let key = UUID().uuidString
  var engine: Engine?
  deinit {
    if let engine { Task { [key] in await engine.releaseReport(key) } }
  }
}

struct FactList: View {
  let facts: RunFacts
  let storage: ReportStorage
  @State private var expanded = false
  @State private var failed: Int?
  @Binding var selected: StepCall?

  var body: some View {
    Group {
      Button {
        expanded.toggle()
      } label: {
        Label(facts.summary, systemImage: expanded ? "chevron.down" : "chevron.forward")
          .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
      }.foregroundStyle(Tokens.mutedForeground)
        .accessibilityValue(expanded ? t("Expanded") : t("Collapsed"))
      if expanded {
        Grid(alignment: .leading) {
          ForEach(facts.rows, id: \.label) { row in
            GridRow(alignment: .firstTextBaseline) {
              Text(row.label).foregroundStyle(Tokens.mutedForeground)
              Text(verbatim: row.value).textSelection(.enabled)
            }
          }
        }
        if !facts.calls.isEmpty {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(facts.calls.indices, id: \.self) { index in
              Button {
                Task {
                  if let value = try? await storage.engine?.reportCall(storage.key, index) {
                    failed = nil
                    selected = StepCall(title: facts.calls[index], payload: value)
                  } else {
                    failed = index
                  }
                }
              } label: {
                HStack {
                  Text(verbatim: facts.calls[index]).foregroundStyle(Tokens.mutedForeground)
                  if failed == index { Text(t("Try again.")) }
                }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                  .contentShape(Rectangle())
              }
            }
          }.padding(.leading, 12)
            .overlay(alignment: .leading) { Tokens.border.frame(width: 2) }
        }
      }
    }.font(.footnote)
  }
}
