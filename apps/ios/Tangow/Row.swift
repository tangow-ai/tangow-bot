import Foundation

struct Reaction: Decodable, Equatable {
  let emoji: String
  let count: Int
}

struct Failed: Decodable, Equatable {
  let run, text: String
}

/// One line of a conversation, ready to draw.
struct Row: Decodable, Equatable, Identifiable {
  enum Kind: String, Decodable { case user, bot, line, divider, failure, unsupported }
  let id: String
  let kind: Kind
  let text: String
  let gap: CGFloat
  let marker, title, quote, count: String?
  let reactions: [Reaction]
  /// Still being written.
  var writing: Bool { id.hasPrefix("progress:") }
  /// `text`, laid out. The engine fills it in away from the main thread.
  var blocks: [Block] = []

  private enum CodingKeys: CodingKey {
    case id, kind, text, gap, marker, title, quote, count, reactions
  }
}

/// What a snapshot or streamed events changed.
struct Change: Decodable {
  /// Every row's id, oldest first, when rows came, left or moved.
  let order: [String]?
  /// The rows that are new or read differently.
  var rows: [Row]
  let working, typing, answering, words: Bool
  /// A run finished, failed or was stopped.
  let ended: Bool
  let activity, status: String?
  let failure: Failed?
}
