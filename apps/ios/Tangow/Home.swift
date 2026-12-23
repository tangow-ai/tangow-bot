import SwiftUI

struct Home: View {
  let session: Session
  @Environment(\.scenePhase) private var phase

  var body: some View {
    NavigationStack {
      List {
        if let error = session.error {
          Section {
            Text(error).foregroundStyle(Tokens.error)
            Button("Try again.") { Task { await session.refresh() } }
          }
        }
        ForEach(session.sections ?? []) { group in
          Section {
            ForEach(group.rows) { chat in ChatRow(chat: chat) }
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
        guard phase == .active else { return }
        while !Task.isCancelled {
          await session.refresh()
          do { try await Task.sleep(for: .seconds(5)) } catch { return }
        }
      }
    }
  }
}

struct ChatRow: View {
  let chat: Chat
  var time: String? {
    guard let raw = chat.updatedAt,
      let date = try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    else { return nil }
    let calendar = Calendar.current
    if calendar.isDateInToday(date) { return date.formatted(date: .omitted, time: .shortened) }
    if calendar.isDateInYesterday(date) { return "Yesterday" }
    if date > calendar.date(byAdding: .day, value: -7, to: .now)! {
      return date.formatted(.dateTime.weekday())
    }
    return date.formatted(
      .dateTime.month().day().year(
        date < calendar.date(byAdding: .year, value: -1, to: .now)! ? .defaultDigits : .omitted))
  }
  var body: some View {
    VStack(alignment: .leading) {
      HStack {
        if chat.unread {
          Image(systemName: "circle.fill").font(.caption2).foregroundStyle(.tint)
            .accessibilityLabel("unread")
        }
        Text(chat.name).font(.headline).lineLimit(1)
        if chat.muted {
          Image(systemName: "bell.slash").accessibilityLabel("notifications silenced")
        }
        Spacer()
        if let time { Text(time).font(.caption).foregroundStyle(.secondary).fixedSize() }
      }
      Text(chat.preview).lineLimit(2).foregroundStyle(chat.unread ? .primary : .secondary)
    }.accessibilityElement(children: .combine)
  }
}
