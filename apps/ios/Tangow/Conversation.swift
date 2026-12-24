import SwiftUI

/// A row that can change in place.
@MainActor @Observable final class Line: Identifiable {
  let id: String
  fileprivate(set) var row: Row
  init(_ row: Row) {
    id = row.id
    self.row = row
  }
}

/// One conversation: what it shows, what is being typed, and the stream that keeps it live.
@MainActor @Observable final class Conversation: Identifiable {
  /// The bot or group as the list last described it.
  private(set) var chat: Chat
  nonisolated let id: String
  var name: String { chat.name }
  @ObservationIgnored private unowned let session: Session

  /// Oldest first, nil until the first answer. Each line is watched on its own, so a streamed word
  /// draws its own line again and leaves the list alone.
  private(set) var lines: [Line]?
  var rows: [Row]? { lines?.map(\.row) }
  private(set) var unreachable = false
  private(set) var working = false
  /// The bot works and has not written yet.
  private(set) var typing = false
  private(set) var activity: String?
  private(set) var status: String?
  private(set) var answering = false
  private(set) var asker: String?
  /// The bots at work in a group.
  private(set) var workers: [Speaker] = []
  /// The person is no longer in this group, or it was deleted.
  private(set) var gone = false
  /// Counts the times words arrived, and the messages sent, for the list to react to.
  private(set) var arrivals = 0
  private(set) var sent = 0

  var draft = ""
  private(set) var sending = false
  private var refusal: String?
  private var failure: Failed?
  private var dismissed: String?
  @ObservationIgnored private var unsent: (text: String, nonce: String)?

  /// The latest `follow` still running: one that was replaced ends after the next has begun.
  @ObservationIgnored private var watch: UUID?
  @ObservationIgnored private var unseen = false
  @ObservationIgnored private var marking = false
  /// The latest list has no such group.
  @ObservationIgnored private var unlisted = false
  @ObservationIgnored private var checking = false

  init(_ chat: Chat, session: Session) {
    self.chat = chat
    id = chat.id
    self.session = session
  }

  /// What the empty field asks for.
  var prompt: String { answering ? "Answer \(asker ?? name)…" : "Message \(name)" }
  func meet(_ chat: Chat) {
    set(\.chat, chat)
    unlisted = false
  }
  func leave() { gone = true }

  /// The list left this group out, as it also does while too few of its bots are active. It is gone
  /// once the server refuses its page too.
  func check() {
    unlisted = true
    guard watch != nil, !gone, !checking else { return }
    checking = true
    Task {
      await load()
      checking = false
    }
  }

  var words: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
  var canSend: Bool { !gone && !sending && !words.isEmpty }
  var error: String? { refusal ?? (failure?.run == dismissed ? nil : failure?.text) }
  func dismiss() {
    if refusal == nil { dismissed = failure?.run }
    refusal = nil
  }

  /// Reads the latest page; true once the conversation holds it. An answer that is no longer
  /// `wanted` is dropped before the engine takes it in: rows it has handed over are not sent twice.
  @discardableResult func load(while wanted: () -> Bool = { true }) async -> Bool {
    guard !gone else { return false }
    do {
      let chat = chat
      let change = try await session.ask(
        for: chat,
        { try await $0.read(chat) },
        then: { engine, page in
          guard wanted(), !gone else { throw CancellationError() }
          return try await engine.open(id, page, whole: lines == nil)
        })
      let again = lines != nil
      apply(change)
      if again, change.rows.contains(where: { $0.kind == .bot }) { arrivals += 1 }
      unreachable = false
      return true
    } catch {
      if unlisted, case Failure.rejected = error { gone = true }
      if wanted() { unreachable = lines == nil }
      return false
    }
  }

  /// Stays live while the conversation is on screen, reconnecting after each drop.
  func follow(
    sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
  ) async {
    let mine = UUID()
    watch = mine
    defer { if watch == mine { watch = nil } }
    let here = { [unowned self] in watch == mine && !gone && !Task.isCancelled }
    var delay = Duration.milliseconds(250)
    while true {
      if await load(while: here), here() {
        see(sleep)
        try? await session.listen(to: chat) { engine, chunks in
          var frames = Frames()
          for try await chunk in chunks {
            guard here() else { return }
            let events = frames.take(chunk)
            if events.isEmpty { continue }
            let change = try await engine.events(id, events)
            apply(change)
            delay = .milliseconds(250)
            if change.words {
              arrivals += 1
              see(sleep)
            }
            // The page holds the whole reply, even when an event that carried it was unreadable.
            if change.stale { Task { if await load(while: here), here() { see(sleep) } } }
            // At most one update per frame, however fast the server writes.
            try await Task.sleep(for: .milliseconds(16))
          }
        }
      }
      guard session.signedIn, here() else { return }
      do { try await sleep(delay) } catch { return }
      delay = min(delay * 2, .seconds(5))
    }
  }

  func send() async {
    guard canSend else { return }
    let typed = draft
    let message = words
    if unsent?.text != message { unsent = (message, UUID().uuidString) }
    let nonce = unsent!.nonce
    sending = true
    sent += 1
    draft = ""
    refusal = nil
    do {
      let chat = chat
      try await session.ask(
        for: chat,
        { try await $0.send(chat, message, nonce: nonce) }, then: { _, _ in })
      unsent = nil
    } catch {
      draft = draft.isEmpty ? typed : typed + "\n" + draft
      if case Failure.rejected(let reason) = error {
        refusal = reason
      } else {
        refusal = "Failed to send message"
      }
      sending = false
      return
    }
    sending = false
    await load()
  }

  /// Marks what is on screen as read, trying again while the person is still here.
  private func see(_ sleep: @escaping (Duration) async throws -> Void) {
    unseen = true
    guard !marking else { return }
    marking = true
    Task {
      defer { marking = false }
      var delay = Duration.milliseconds(250)
      while unseen, watch != nil, !gone {
        unseen = false
        do {
          let chat = chat
          try await session.ask(for: chat, { try await $0.markRead(chat) }, then: { _, _ in })
          await session.refresh(again: true)
        } catch {
          unseen = true
          guard (try? await sleep(delay)) != nil else { return }
          delay = min(delay * 2, .seconds(5))
        }
      }
    }
  }

  func apply(_ change: Change) {
    var held = Dictionary(uniqueKeysWithValues: (lines ?? []).map { ($0.id, $0) })
    for row in change.rows {
      if let line = held[row.id] { line.row = row } else { held[row.id] = Line(row) }
    }
    if let order = change.order { lines = order.compactMap { held[$0] } }
    set(\.working, change.working)
    set(\.typing, change.typing)
    set(\.activity, change.activity)
    set(\.status, change.status)
    set(\.answering, change.answering)
    set(\.asker, change.asker)
    set(\.workers, change.workers)
    set(\.failure, change.failure)
  }

  /// Leaves a value that did not change alone, so what reads it is not drawn again.
  private func set<T: Equatable>(
    _ path: ReferenceWritableKeyPath<Conversation, T>, _ value: T
  ) {
    if self[keyPath: path] != value { self[keyPath: path] = value }
  }
}
