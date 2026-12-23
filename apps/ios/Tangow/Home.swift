import SwiftUI

struct Home: View {
  let session: Session
  @Environment(\.scenePhase) private var phase

  var body: some View {
    NavigationStack {
      List {
        ForEach(session.sections ?? []) { group in
          Section {
            ForEach(group.rows) { chat in NavigationLink(value: chat) { ChatRow(chat: chat) } }
          } header: {
            if let title = group.title { Text(title) }
          }
        }
      }
      .overlay {
        if session.error == nil {
          if let sections = session.sections {
            if sections.isEmpty {
              ContentUnavailableView(
                "No conversations yet", systemImage: "bubble.left.and.bubble.right")
            }
          } else {
            ProgressView("Loading…")
          }
        }
      }
      .overlay(alignment: .bottom) {
        if let error = session.error {
          Button {
            Task { await session.refresh() }
          } label: {
            VStack {
              Text(error).foregroundStyle(Tokens.destructive)
              Text("Try again.")
            }
          }.buttonStyle(.glass).padding(.bottom)
        }
      }
      .navigationDestination(for: Chat.self) { chat in
        ThreadView(
          conversation: session.conversation(chat.id, name: chat.name, avatar: chat.avatar))
      }
      .refreshable { await session.refresh() }
      .navigationTitle("Home")
      .toolbar {
        Menu {
          Button("Sign out", role: .destructive) { Task { await session.logout() } }
        } label: {
          Label("Account", systemImage: "person.crop.circle")
        }
      }
      .task(id: phase) {
        await session.poll(active: phase == .active)
      }
    }
  }
}

func threadTime(_ raw: String, now: Date, calendar: Calendar) -> String? {
  guard
    let date = try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
  else { return nil }
  let today = calendar.startOfDay(for: now)
  let day = calendar.startOfDay(for: date)
  let difference = calendar.dateComponents([.day], from: day, to: today).day ?? 0
  if difference <= 0 {
    return String(
      format: "%d:%02d", calendar.component(.hour, from: date),
      calendar.component(.minute, from: date))
  }
  if difference == 1 { return "Yesterday" }
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.calendar = calendar
  formatter.timeZone = calendar.timeZone
  let yearAgo = calendar.date(byAdding: .year, value: -1, to: today) ?? today
  formatter.dateFormat = difference < 7 ? "EEE" : day < yearAgo ? "MMM d, yyyy" : "MMM d"
  return formatter.string(from: date)
}

struct ChatRow: View {
  let chat: Chat
  @Environment(\.dynamicTypeSize) private var size
  var time: String? { chat.updatedAt.flatMap { threadTime($0, now: .now, calendar: .current) } }
  var body: some View {
    HStack(alignment: .top) {
      if let portrait = UIImage(named: chat.avatar) ?? UIImage(named: "scout") {
        Image(uiImage: portrait).resizable().frame(width: 40, height: 40).clipShape(Circle())
          .accessibilityHidden(true)
      }
      VStack(alignment: .leading) {
        HStack {
          if chat.fresh { Image(systemName: "circle.fill").font(.caption2).foregroundStyle(.tint) }
          Text(chat.name).font(.body).fontWeight(chat.fresh ? .bold : .regular).lineLimit(
            size.isAccessibilitySize ? nil : 1)
          if chat.muted { Image(systemName: "bell.slash").foregroundStyle(.secondary) }
          Spacer()
          if !size.isAccessibilitySize, let time {
            Text(time).font(.caption).foregroundStyle(.secondary).fixedSize()
          }
        }
        if size.isAccessibilitySize, let time {
          Text(time).font(.caption).foregroundStyle(.secondary)
        }
        Text(chat.preview).lineLimit(2).foregroundStyle(chat.fresh ? .primary : .secondary)
      }
    }.accessibilityElement(children: .combine)
      .accessibilityLabel(
        [
          chat.name, chat.muted ? "notifications silenced" : nil, chat.unread ? "unread" : nil,
          time, chat.preview,
        ].compactMap { $0 }.joined(separator: ", "))
  }
}
