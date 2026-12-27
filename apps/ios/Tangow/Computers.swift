import SwiftUI

struct ComputerRow: Decodable, Identifiable {
  let id, bots, proxy, state: String
  let team, available, canUpdate, busy: Bool
}

struct ComputerJob: Decodable, Identifiable, Equatable {
  let id, botId, title, detail, status: String
  let steps: [String]
  let index: Int
  let canReleaseReservation: Bool?
  var ended: Bool { status == "completed" || status == "failed" }
  var running: Bool { !ended && status != "interrupted" }
}

@MainActor @Observable final class Computers {
  struct Batch: Decodable {
    struct Skipped: Decodable { let name, reason, botId: String }
    let queued: [ComputerJob]
    let skipped: [Skipped]
  }
  var rows: [ComputerRow]?
  var batch: Batch?
  var jobs = [ComputerJob]()
  var open: String?
  private(set) var pending: (action: String, id: String)?
  var busy: Bool { pending != nil }
  var error: String?
  var failed = false
  private var revision = 0
  private var read = 0

  func load(_ api: Services) async {
    read += 1
    let current = read
    do {
      let next: [ComputerRow] = try await api.read("computer/list")
      guard current == read else { return }
      rows = next
      failed = false
    } catch is CancellationError {} catch { if current == read { failed = true } }
  }

  func poll(_ api: Services) async {
    guard !busy else { return }
    await refreshJobs(api)
  }
  private func refreshJobs(_ api: Services) async {
    let before = revision
    guard
      let next: [ComputerJob] = try? await api.read("computer/updates", ids: jobs.map(\.id)),
      before == revision, next != jobs
    else { return }
    jobs = next
    if !jobs.contains(where: { $0.id == open }) { open = nil }
    if rows != nil { await load(api) }
  }

  func run(_ api: Services, _ action: String, _ id: String = "", proxy: String = "") async {
    guard !busy else { return }
    pending = (action, id)
    revision += 1
    error = nil
    defer { pending = nil }
    let path = "computer/" + action
    do {
      var accepted = [ComputerJob]()
      switch action {
      case "updateAll":
        batch = nil
        let result: Batch = try await api.read(path)
        batch = result
        accepted = result.queued
      case "recover", "update":
        let job: ComputerJob = try await api.read(path, ["botId": id])
        accepted = [job]
        open = job.id
      case "dismissUpdate":
        if jobs.first(where: { $0.id == id })?.status == "failed" {
          _ = try await api.raw(path, ["id": id])
        }
        jobs.removeAll { $0.id == id }
        open = nil
        return
      case "releaseInterrupted":
        _ = try await api.raw(path, ["id": id])
        await refreshJobs(api)
        return
      default:
        _ = try await api.raw(path, ["botId": id, "proxy": proxy])
      }
      jobs = accepted + jobs.filter { old in !accepted.contains { $0.id == old.id } }
      Task { await load(api) }
    } catch is CancellationError {} catch let failure as URLError where failure.code == .timedOut {
      await load(api)
      await refreshJobs(api)
      error = t("The request timed out. Check the result before trying again.")
    } catch {
      self.error = settingsFailure(
        error,
        action == "setBrowserProxy"
          ? t("Could not save proxy")
          : action == "updateAll" ? t("Could not update computers") : t("Could not update computer")
      )
    }
  }
}

struct ComputerSettings: View {
  let api: Services
  let model: Computers
  @State private var reset: ComputerRow?
  @State private var proxy: ComputerRow?
  @State private var address = ""
  @State private var invalid = false

  var body: some View {
    Form {
      if model.failed {
        Button(t("Try again.")) { Task { await model.load(api) } }
      }
      if let rows = model.rows {
        if rows.isEmpty { Text(t("No computers")) }
        if rows.contains(where: \.available) {
          Button(t("Update all computers")) { Task { await model.run(api, "updateAll") } }
            .disabled(!rows.contains(where: \.canUpdate))
        }
        ForEach(rows) { row in
          Section(row.team ? t("Team Computer") : t("Private Computer")) {
            LabeledContent(t("Bots"), value: row.bots)
            Text(row.state)
            Button {
              model.error = nil
              address = row.proxy
              invalid = false
              proxy = row
            } label: {
              LabeledContent(t("Browser proxy"), value: row.proxy.isEmpty ? t("Off") : row.proxy)
            }
            if row.available { Text(t("Update available")).foregroundStyle(.secondary) }
            let pending = model.pending?.id == row.id ? model.pending?.action : nil
            Group {
              Button(pending == "recover" ? t("Recovering…") : t("Recover computer")) { Task { await model.run(api, "recover", row.id) } }
              Button(pending == "reset" ? t("Resetting…") : t("Reset computer"), role: .destructive) {
                model.error = nil
                reset = row
              }
              if row.canUpdate {
                Button(pending == "update" ? t("Updating…") : t("Update computer")) { Task { await model.run(api, "update", row.id) } }
              }
            }.disabled(row.busy || model.jobs.contains { $0.botId == row.id && !$0.ended })
          }
        }
      } else if !model.failed {
        ProgressView(t("Loading…"))
      }
      if let batch = model.batch {
        Section {
          Text(t("Updates queued: {count}", ["count": batch.queued.count]))
          ForEach(batch.skipped, id: \.botId) { item in
            LabeledContent(
              item.name,
              value: item.reason == "busy"
                ? t("Busy. Try again when idle.")
                : item.reason == "unsupported"
                  ? t("Updates unavailable") : t("Could not queue update. Try again."))
          }
        }
      }
      if let error = model.error { Text(error).foregroundStyle(Tokens.destructive) }
    }
    .contentMargins(.top, model.jobs.isEmpty ? nil : 68, for: .scrollContent)
    .disabled(model.busy)
    .overlay { if model.busy { ProgressView() } }
    .tint(Tokens.primary).navigationTitle(t("Computer"))
    .task { await model.load(api) }
    .alert(
      t("Reset computer?"),
      isPresented: Binding(get: { reset != nil }, set: { if !$0 { reset = nil } }),
      presenting: reset
    ) { row in
      Button(t("Reset"), role: .destructive) { Task { await model.run(api, "reset", row.id) } }
      Button(t("Cancel"), role: .cancel) {}
    } message: { _ in
      Text(t("Restore the last saved workspace. Unsaved work on the computer is lost."))
    }
    .sheet(item: $proxy) { row in
      NavigationStack {
        Form {
          Section(t("Browser proxy")) {
            TextField(t("Off"), text: $address).accessibilityLabel(t("Browser proxy"))
              .autocorrectionDisabled().textInputAutocapitalization(.never)
              .onSubmit { save(row) }
          }
          Text(
            invalid
              ? t(
                "Use socks5://, http:// or https:// with a host and port, without a username or password"
              ) : t("Applies the next time the computer starts"))
          if let error = model.error { Text(error).foregroundStyle(Tokens.destructive) }
        }.tint(Tokens.primary).navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { proxy = nil } }
            ToolbarItem(placement: .confirmationAction) { Button(t("Save")) { save(row) } }
          }.disabled(model.busy)
      }.presentationDetents([.medium, .large])
    }
  }
  private func save(_ row: ComputerRow) {
    let value = address.trimmingCharacters(in: .whitespacesAndNewlines)
    if value == row.proxy {
      proxy = nil
      return
    }
    Task {
      guard let engine = api.session.engine,
        (try? await engine.connectorRequest(
          "computer/setBrowserProxy", ["proxy": value, "botId": row.id], [], "")) != nil
      else {
        invalid = true
        return
      }
      invalid = false
      await model.run(api, "setBrowserProxy", row.id, proxy: value)
      if model.error == nil { proxy = nil }
    }
  }
}

struct ComputerProgress: View {
  let api: Services
  let model: Computers
  @Environment(\.scenePhase) private var phase
  @State private var release = false

  private var pills: some View {
    HStack {
      ForEach(model.jobs) { job in
        Button {
          model.error = nil
          model.open = job.id
        } label: {
          HStack {
            if job.running { ProgressView() }
            if job.status == "completed" { Image(systemName: "checkmark").foregroundStyle(Tokens.success) }
            VStack {
              Text(job.title).bold()
              Text(
                job.status == "completed" || !job.steps.indices.contains(job.index)
                  ? job.detail : job.steps[job.index]
              ).font(.caption)
            }
          }
        }.buttonStyle(.glass).lineLimit(1).dynamicTypeSize(...DynamicTypeSize.large)
      }
    }
  }

  var body: some View {
    Group {
      if model.jobs.count > 1 {
        ScrollView(.horizontal) { pills.padding(.horizontal) }
          .scrollClipDisabled().scrollIndicators(.hidden)
          .fixedSize(horizontal: false, vertical: true)
      } else {
        pills
      }
    }
    .tint(Tokens.primary)
    .task(id: "\(phase)-\(model.jobs.contains(where: \.running))") {
      guard phase == .active else { return }
      while !Task.isCancelled {
        await model.poll(api)
        do {
          try await Task.sleep(
            for: .milliseconds(model.jobs.contains(where: \.running) ? 1500 : 15000))
        } catch { return }
      }
    }
    .sheet(isPresented: Binding(get: { model.open != nil }, set: { if !$0 { model.open = nil } })) {
      if let job = model.jobs.first(where: { $0.id == model.open }) {
        Form {
          Text(job.title).font(.headline)
          if job.status == "completed" {
            Label(job.detail, systemImage: "checkmark").foregroundStyle(Tokens.success)
          } else if job.running {
            ForEach(job.steps.indices, id: \.self) { i in
              HStack {
                if i == job.index {
                  ProgressView()
                } else {
                  Image(systemName: i < job.index ? "checkmark" : "circle")
                }
                Text(job.steps[i]).foregroundStyle(i == job.index ? Tokens.foreground : Tokens.mutedForeground)
              }
            }
          } else if job.status == "failed" {
            Text(t("Recovery restores the last saved workspace. Unsaved work may be lost."))
            Button(t("Recover computer")) { Task { await model.run(api, "recover", job.botId) } }
          } else {
            Text(t("Recovery is unavailable until the previous operation has stopped."))
            if job.canReleaseReservation == true {
              Button(t("Release computer")) {
                model.error = nil
                release = true
              }
              .alert(t("Release interrupted computer?"), isPresented: $release) {
                Button(t("Cancel"), role: .cancel) {}
                Button(t("Nothing is still running")) {
                  Task { await model.run(api, "releaseInterrupted", job.id) }
                }
              } message: {
                Text(t("Make sure nothing is still running on this computer."))
              }
            }
          }
          if let error = model.error { Text(error).foregroundStyle(Tokens.destructive) }
          Button(
            job.ended
              ? (job.status == "completed" ? t("Done") : t("Dismiss")) : t("Continue in Background")
          ) {
            if job.ended {
              Task { await model.run(api, "dismissUpdate", job.id) }
            } else {
              model.open = nil
            }
          }
        }.tint(Tokens.primary).disabled(model.busy).presentationDetents([.medium, .large])
      }
    }
  }
}
