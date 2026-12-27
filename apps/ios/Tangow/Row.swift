import Foundation

struct Reaction: Decodable, Equatable {
  let emoji: String
  let count: Int
}

struct Failed: Decodable, Equatable {
  let run, text: String
}

/// An image or a file of a message, which the server keeps.
struct Artifact: Decodable, Hashable, Identifiable {
  let id, name: String
  /// Its place in the cache: a folder of its own, then the name it leaves the app with.
  let file: String
  let size: Int?
  /// The day it came.
  let when: String?
  var kind: String? = nil
}

/// The preview of a page a message links to.
struct LinkCard: Decodable, Equatable {
  enum Format: String, Decodable { case compact, large, photo }
  let format: Format
  let url, site, initial, label: String
  let title: String?
  let image: Artifact?
  /// How tall the picture is for its width.
  let ratio: CGFloat?
  /// The picture is the site's icon, shown whole.
  let icon: Bool
}

/// The message a reply or a reaction goes to.
struct Target: Decodable, Equatable {
  let id: String
  /// Its words, as the banner above the field shows them.
  let text: String
  let reacts: Bool
  /// All of them, when the live page does not hold the message and could not quote it in a reply.
  let quote: String?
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
  /// Oldest first: the newest is on top of the pile.
  var images: [Artifact]?
  var files: [Artifact]?
  var routineResult: Bool?
  var widget: Artifact?
  var prompt: Prompt?
  var questionLine: String?
  var card: LinkCard?
  /// How much of the column its images or its card may take.
  var share: CGFloat?
  /// Still being written.
  var writing: Bool { id.hasPrefix("progress:") }
  struct Reading: Decodable, Equatable { let text: String; let botId: String? }
  var speech: Bool?
  var tableSource: String?
  var copyText: String?
  /// None for a line, and for a message still being written.
  var target: Target?
  var edit: MessageEdit?
  var swipe: Bool?
  var previewID: String?
  /// `text`, laid out. The engine fills it in away from the main thread.
  var blocks: [Block] = []

  private enum CodingKeys: CodingKey {
    case id, kind, text, gap, marker, title, quote, count, reactions, speaker, named, faced
    case tableSource, speech, edit, swipe, previewID, copyText, target, images, files, widget, routineResult, card, share, prompt, questionLine
  }
}

/// What a snapshot or streamed events changed.
struct Change: Decodable {
  var clearID: String?
  var rowCount: Int?
  var context: ReplyContext?
  /// Every row's id, oldest first, when rows came, left or moved.
  let order: [String]?
  /// The rows that are new or read differently.
  var rows: [Row]
  /// All the rows of the page a search opened, when their reactions may have changed.
  var found: [Row]?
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
