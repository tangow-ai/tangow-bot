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
  /// `person` is another person of a group: only the signed-in one is `user`.
  enum Kind: String, Decodable { case user, person, bot, line, divider, failure, unsupported }
  let id: String
  let kind: Kind
  let text: String
  let gap: CGFloat
  let marker, title, quote, count: String?
  let reactions: [Reaction]
  /// In a group, who it is from: `named` above it and `faced` beside it once per burst.
  let speaker: Speaker?
  let named, faced: Bool
  /// Still being written.
  var writing: Bool { id.hasPrefix("progress:") }
  var copyText: String?
  /// `text`, laid out. The engine fills it in away from the main thread.
  var blocks: [Block] = []

  private enum CodingKeys: CodingKey {
    case copyText, id, kind, text, gap, marker, title, quote, count, reactions, speaker, named, faced
  }
}

/// What a snapshot or streamed events changed.
struct Change: Decodable {
  /// Every row's id, oldest first, when rows came, left or moved.
  let order: [String]?
  /// The rows that are new or read differently.
  var rows: [Row]
  let working, typing, answering, words: Bool
  /// The page holds more than the events brought: a run ended, or they left someone unnamed.
  let stale: Bool
  var older, focus: String?
  var stoppable: Bool?
  /// The bots at work in a group.
  let workers: [Speaker]
  /// The bot a group's next message goes to.
  let asker: String?
  let activity, status: String?
  let failure: Failed?
}
