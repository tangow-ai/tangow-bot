import SwiftUI

struct StepCall: Identifiable {
  struct Payload: Decodable {
    let input, output: String
    let session: String?
  }
  let id = UUID()
  let title: String
  let payload: Payload
}

struct FollowDestinations: ViewModifier {
  @Bindable var talk: Conversation

  func body(content: Content) -> some View {
    if let session = talk.session {
      content
        .navigationDestination(item: $talk.helper) { chat in
          ThreadView(conversation: session.conversation(with: chat), entry: talk.helperEntry)
        }
        .navigationDestination(item: $talk.peer) { peer in
          Exchange(talk: talk, peer: peer)
        }
        .navigationDestination(isPresented: $talk.activityOpen) {
          BotPage(session, talk.chat, fromThread: true)
        }
        .sheet(item: $talk.report) { report in
          RunReport(
            page: BotModel(session, id: talk.chat.id, chat: talk.chat),
            item: .init(
              id: report.id, title: report.title, time: report.time,
              state: report.state, detail: nil, reason: nil, source: nil,
              group: talk.chat.isGroup ? talk.chat.id : nil, routineId: nil,
              stop: nil, helper: nil, runs: nil), inThread: true
          ) { _, entry in
            talk.report = nil
            Task { await talk.locate(entry) }
          }
        }
        .sheet(item: $talk.call) { call in
          if session.debugMode && !talk.gone { CallDetail(call: call, talk: talk) }
        }
        .onChange(of: session.debugMode) { talk.call = nil }
        .onChange(of: talk.gone) {
          talk.call = nil
          talk.report = nil
        }
    } else {
      content
    }
  }
}

struct WorkLine: View {
  let line: Line
  let author: String
  let activity: Row.Activity
  let talk: Conversation

  var body: some View {
    VStack(spacing: 8) {
      if activity.peer != nil || activity.child != nil || activity.steps != nil {
        if let marker = line.row.marker {
          Text(marker).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
            .padding(.top, 14)
        }
        FollowRow(row: line.row, activity: activity, talk: talk)
          .padding(.top, line.row.marker == nil ? line.row.gap : 0)
      } else if let report = activity.report {
        Button { talk.report = report } label: { message }.buttonStyle(.plain)
      } else {
        message
      }
      if let tasks = activity.tasks {
        ForEach(tasks) { task in
          Button { talk.activityOpen = true } label: {
            Label(task.label, systemImage: "clock").font(.footnote).frame(minHeight: 44)
          }.disabled(talk.chat.shared == true).foregroundStyle(Tokens.mutedForeground)
        }
      }
    }
  }

  private var message: some View {
    RowView(row: line.row, author: author, decision: line.decision)
  }
}

private struct FollowRow: View {
  let row: Row
  let activity: Row.Activity
  let talk: Conversation
  @State private var names: [String]?
  @State private var failed = false

  var body: some View {
    if let child = activity.child {
      Button {
        if let id = child.id { talk.openHelper(id) }
      } label: {
        VStack(alignment: .leading, spacing: 8) {
          HStack {
            Text(child.name).bold()
            Spacer()
            Text(child.badge).font(.caption)
          }
          Text(child.detail).font(.subheadline).foregroundStyle(Tokens.mutedForeground)
        }.padding().background(Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.cardRadius))
      }.buttonStyle(.plain).disabled(child.id == nil).opacity(child.id == nil ? 0.6 : 1)
    } else if let peer = activity.peer {
      HStack {
        Button(row.text) { talk.peer = peer }.frame(minHeight: 44)
        Button {
          talk.openHelper(peer.id, entry: peer.entry)
        } label: {
          Image(systemName: "arrow.up.right").frame(width: 44, height: 44)
        }.accessibilityLabel(peer.name)
      }.font(.footnote).foregroundStyle(Tokens.mutedForeground).opacity(peer.muted ? 0.6 : 1)
    } else if let label = activity.steps, let session = talk.session, session.debugMode {
      VStack(alignment: .leading) {
        Button {
          if names != nil {
            names = nil
          } else {
            Task {
              names = try? await session.engine?.steps(
                talk.id, row.id, pinned: talk.showingSearch, index: -1)
              failed = names == nil
            }
          }
        } label: {
          Label(label, systemImage: names == nil ? "chevron.forward" : "chevron.down").frame(
            minHeight: 44)
        }
        if let names {
          ForEach(names.indices, id: \.self) { i in
            Button {
              Task {
                guard
                  let payload: StepCall.Payload = try? await session.engine?.steps(
                    talk.id, row.id, pinned: talk.showingSearch, index: i),
                  session.debugMode, !talk.gone
                else {
                  failed = true
                  return
                }
                talk.call = StepCall(title: names[i], payload: payload)
              }
            } label: {
              Text(verbatim: names[i]).frame(minHeight: 44)
            }
          }
        }
        if failed { Text(t("Try again.")) }
      }.font(.footnote).foregroundStyle(Tokens.mutedForeground)
        .onChange(of: label) { names = nil }
    }
  }
}

private struct CallDetail: View {
  let call: StepCall
  let talk: Conversation
  @Environment(\.dismiss) private var dismiss
  @State private var lines: [String]?
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          if let id = call.payload.session {
            if let lines {
              ForEach(lines.indices, id: \.self) { Text(verbatim: lines[$0]) }
            } else {
              ProgressView().task {
                guard let session = talk.session else { return }
                let page = BotModel(session, id: talk.chat.id, chat: talk.chat)
                lines =
                  (try? await page.rpc("sessions/entries", ["sessionId": id])) ?? [
                    t("Could not load this chat")
                  ]
              }
            }
          } else if call.payload.input.isEmpty && call.payload.output.isEmpty {
            Text(t("This call ran before step details were recorded."))
          } else {
            payload(t("Input"), call.payload.input)
            payload(t("Output"), call.payload.output)
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding()
      }.navigationTitle(call.title).navigationBarTitleDisplayMode(.inline)
        .toolbar { Button(t("Close")) { dismiss() } }
    }
  }

  private func payload(_ label: String, _ value: String) -> some View {
    VStack(alignment: .leading) {
      Text(label).font(.headline)
      Text(verbatim: value.isEmpty ? t("(empty)") : value).font(
        .system(.footnote, design: .monospaced)
      ).textSelection(.enabled)
    }
  }
}

struct Exchange: View {
  struct Page: Decodable {
    let rows: [Row]
    let older: String?
  }
  let talk: Conversation
  let peer: Row.Peer
  @State private var rows = [Row]()
  @State private var older: String?
  @State private var failed = false
  @State private var loading = false
  @State private var attempt = 0

  var body: some View {
    ScrollView {
      LazyVStack(spacing: 0) {
        if failed || older != nil {
          Button(failed ? t("Try again.") : t("Load earlier messages")) { attempt += 1 }.disabled(
            loading)
        }
        if loading { ProgressView() }
        if rows.isEmpty && !loading && !failed {
          Text(t("No messages with {peer} yet.", ["peer": peer.name]))
        }
        ForEach(rows) { row in
          RowView(row: row, author: peer.name)
        }
      }.padding()
    }.defaultScrollAnchor(.bottom, for: .initialOffset)
      .background(Tokens.background).navigationTitle(peer.name)
      .safeAreaInset(edge: .bottom) { Text(t("This chat is view-only")).font(.footnote).padding() }
      .aboveBar()
      .task(id: attempt) {
        guard let session = talk.session else { return }
        let own = peer.own.isEmpty ? talk.chat.id : peer.own
        let model = BotModel(session, id: own, chat: talk.chat)
        loading = true
        defer { loading = false }
        do {
          var args = ["peer": peer.id, "own": own, "name": talk.chat.name]
          args["before"] = older
          let page: Page = try await model.rpc("threads/peerMessages", args, context: args)
          guard let formatted = await session.engine?.formatted(page.rows), !talk.gone,
            !Task.isCancelled
          else { return }
          rows.insert(contentsOf: formatted, at: 0)
          older = page.older
          failed = false
        } catch { failed = true }
      }
  }
}
