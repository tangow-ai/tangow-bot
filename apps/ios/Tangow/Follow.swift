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

@MainActor @Observable final class FollowRoute {
  var computer: String? {
    didSet {
      if computer != oldValue { desktop?.leave(); desktop = nil }
    }
  }
  var desktop: LiveComputer?
  var helper: Chat?
  var entry: String?
  var peer: Row.Peer?
  var report: Row.Report?
  var activityOpen = false
  var integrations = false
  @ObservationIgnored weak var screen: ThreadController?
}

struct FollowDestinations: ViewModifier {
  let talk: Conversation
  @Bindable var route: FollowRoute
  func body(content: Content) -> some View {
    if let session = talk.session {
      content
        .navigationDestination(isPresented: $route.integrations) {
          Integrations(session: session, owner: session.isDeploymentOwner)
        }
        .navigationDestination(item: $route.computer) { id in
          if let chat = session.roster[id], !chat.isGroup, chat.spaceId == talk.chat.spaceId {
            Group {
              if let model = route.desktop { ComputerView(model: model) }
              else { ProgressView().onAppear { route.desktop = LiveComputer(session,chat) } }
            }
          } else {
            Text(t("Could not load this chat")).onAppear { route.computer = nil }
          }
        }
        .navigationDestination(item: $route.helper) { chat in
          ThreadView(conversation: session.conversation(with: chat), entry: route.entry)
        }
        .navigationDestination(item: $route.peer) { peer in
          Exchange(talk: talk, peer: peer)
        }
        .navigationDestination(isPresented: $route.activityOpen) {
          BotPage(session, talk.chat, fromThread: true)
        }
        .sheet(item: $route.report) { report in
          SessionSheet(
            talk: talk, title: report.title, id: report.id, run: report.session != true,
            reason: report.reason)
        }
        .onChange(of: talk.gone) {
          route.report = nil
          route.helper = nil
          route.peer = nil
        }
    } else {
      content
    }
  }
}

struct WorkLine: View {
  @Environment(\.shelf) private var shelf
  let line: Line
  let author: String
  let activity: Row.Activity
  let talk: Conversation
  let search: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if activity.peer != nil || activity.steps != nil {
        if let marker = line.row.marker {
          Text(marker).font(.caption.weight(.semibold)).foregroundStyle(Tokens.mutedForeground)
            .padding(.top, 14)
        }
        FollowRow(search: search, row: line.row, activity: activity, talk: talk)
          .padding(.top, line.row.marker == nil ? line.row.gap : 0)
      } else {
        message
      }
      if let tasks = activity.tasks {
        ForEach(tasks) { task in
          Button {
            shelf?.route?.activityOpen = true
          } label: {
            Label {
              Text(task.label)
            } icon: {
              TaskArc().frame(width: 14, height: 14)
            }.font(.footnote).frame(minHeight: 44)
          }.disabled(talk.chat.shared == true).foregroundStyle(Tokens.mutedForeground)
        }
      }
    }
  }

  private var message: some View {
    RowView(
      row: line.row, author: author, decision: line.decision,
      openReport: { shelf?.route?.report = $0 })
  }
}

struct ChildCard: View {
  let child: Row.Child
  @Environment(\.shelf) private var shelf
  var body: some View {
    Button {
      if let id = child.id { shelf?.openHelper(id) }
    } label: {
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text(child.name).bold()
          Spacer()
          Text(child.badge).font(.caption).foregroundStyle(
            child.id == nil ? Tokens.destructive : Tokens.success)
        }
        Text(child.detail).font(.subheadline).foregroundStyle(Tokens.mutedForeground)
      }.padding().background(Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.cardRadius))
    }.buttonStyle(.plain).disabled(child.id == nil || shelf?.route == nil).opacity(
      child.id == nil ? 0.6 : 1)

  }
}

struct FollowRow: View {
  @Environment(\.shelf) private var shelf
  var key: String? = nil
  var search = false
  @State private var expanded = false
  let row: Row
  let activity: Row.Activity
  let talk: Conversation

  var body: some View {
    if let peer = activity.peer {
      HStack {
        Button(row.text) { shelf?.route?.peer = peer }.frame(minHeight: 44)
        Button {
          shelf?.openHelper(peer.id, entry: peer.entry)
        } label: {
          Image(systemName: "arrow.up.right").frame(width: 44, height: 44)
        }.accessibilityLabel(peer.name)
      }.font(.footnote).foregroundStyle(Tokens.mutedForeground).opacity(peer.muted ? 0.6 : 1)
    } else if let label = activity.steps, let session = talk.session, session.debugMode {
      VStack(alignment: .leading) {
        Button {
          expanded.toggle()
        } label: {
          Label(label, systemImage: expanded ? "chevron.down" : "chevron.forward").frame(
            minHeight: 44)
        }.accessibilityValue(expanded ? t("Expanded") : t("Collapsed"))
        if expanded {
          Calls(search: search, talk: talk, session: session, key: key, rowID: row.id, label: label)
        }
      }.font(.footnote).foregroundStyle(Tokens.mutedForeground)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

private struct Calls: View {
  let search: Bool
  @State private var retry = 0
  let talk: Conversation
  let session: Session
  let key: String?
  let rowID, label: String
  @State private var call: StepCall?
  @State private var names: [String]?
  @State private var failed = false
  var body: some View {
    VStack(alignment: .leading) {
      if let names {
        ForEach(names.indices, id: \.self) { i in
          Button {
            Task {
              guard
                let payload: StepCall.Payload = try? await session.engine?.steps(
                  key ?? talk.id, rowID, pinned: search, index: i),
                session.debugMode, !talk.gone
              else {
                failed = true
                return
              }
              call = StepCall(title: names[i], payload: payload)
            }
          } label: {
            Text(verbatim: names[i]).frame(minHeight: 44)
          }
        }
      }
      if failed { Button(t("Try again.")) { retry += 1 } }
    }.task(id: "\(label):\(retry)") {
      let loaded: [String]? = try? await session.engine?.steps(
        key ?? talk.id, rowID, pinned: search, index: -1)
      guard !Task.isCancelled, session.debugMode, !talk.gone else { return }
      names = loaded
      failed = loaded == nil
    }
    .sheet(item: $call) { selected in
      if session.debugMode && !talk.gone {
        if let id = selected.payload.session {
          SessionSheet(talk: talk, title: selected.title, id: id, helper: true)
        } else {
          CallDetail(call: selected)
        }
      }
    }
  }
}

private struct CallDetail: View {
  let call: StepCall
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          if call.payload.input.isEmpty && call.payload.output.isEmpty {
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
