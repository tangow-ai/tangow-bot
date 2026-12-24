import JavaScriptCore

struct ChatSection: Decodable, Equatable, Identifiable {
  let id: String
  let title, icon: String?
  let folded: Bool
  /// Folded over an unread chat.
  let news: Bool
  let rows: [Chat]

  /// What VoiceOver reads after its name.
  var state: String { folded ? news ? "Collapsed, unread" : "Collapsed" : "Expanded" }
}

struct Chat: Decodable, Hashable, Identifiable {
  let id, name, preview: String
  let unread, muted: Bool
  var fresh: Bool { unread && !muted }
  let avatar: String
  let updatedAt: String?
  let status: String
  let working: Bool

  /// What VoiceOver reads for its row in the list.
  func spoken(at time: String?) -> String {
    [
      name, working ? "Working" : nil, muted ? "notifications silenced" : nil,
      unread ? "unread" : nil, time, preview,
    ].compactMap { $0 }.joined(separator: ", ")
  }
}

struct Inbox: Decodable {
  /// Every bot of the space, folded away or not.
  let roster: [Chat]
  let primary: Chat?
  let space, initials: String
  let sections: [ChatSection]
}

/// A request to send, as the engine words it.
struct Read: Decodable {
  let path, body: String
}

private struct Segment: Decodable {
  let text: String
  let href: String?
}

actor Engine {
  private var context: JSContext?

  private func call<T: Decodable>(_ name: String, _ arguments: [Any]) throws -> T {
    if context == nil {
      guard let js = JSContext(),
        let url = Bundle.main.url(forResource: "engine", withExtension: "js")
      else { throw CocoaError(.fileNoSuchFile) }
      js.evaluateScript(try String(contentsOf: url, encoding: .utf8))
      guard js.exception == nil else { throw CocoaError(.coderInvalidValue) }
      context = js
    }
    context?.exception = nil
    guard let js = context,
      let value = js.objectForKeyedSubscript("engine")?.invokeMethod(
        name, withArguments: arguments),
      js.exception == nil, value.isString, let string = value.toString()
    else { throw CocoaError(.coderInvalidValue) }
    return try JSONDecoder().decode(T.self, from: Data(string.utf8))
  }

  func search(_ q: String) throws -> Read { try call("search", [q]) }
  func results(_ raw: String) throws -> [Match] { try call("results", [raw]) }

  func request(_ name: String) throws -> Read { try call("request", [name]) }

  func inbox(_ raw: String, me: String, folded: Set<String> = []) throws -> Inbox {
    try call("inbox", [raw, me, Array(folded)])
  }
  func sections(folded: Set<String>) throws -> [ChatSection] {
    try call("sections", [Array(folded)])
  }

  func read(_ bot: String) throws -> Read { try call("read", [bot]) }
  func markRead(_ bot: String) throws -> Read { try call("markRead", [bot]) }
  func subscribe(_ bot: String) throws -> Read { try call("subscribe", [bot]) }
  func send(_ bot: String, _ text: String, nonce: String) throws -> Read {
    try call("send", [bot, text, nonce])
  }
  func open(_ bot: String, _ raw: String) throws -> Change {
    laidOut(try call("open", [bot, raw]))
  }
  func events(_ bot: String, _ frames: [String]) throws -> Change {
    laidOut(try call("events", [bot, frames]))
  }

  func face(_ character: String, status: String, before: String, reduced: Bool) -> Face? {
    try? call("face", [character, status, before, reduced])
  }

  private func laidOut(_ change: Change) -> Change {
    var change = change
    for index in change.rows.indices {
      let row = change.rows[index]
      switch row.kind {
      case .bot:
        change.rows[index].blocks = blocks(of: row.text, link: address)
      case .user:
        change.rows[index].blocks = [.text(.init(text: linked(AttributedString(row.text))))]
      default: break
      }
    }
    return change
  }

  /// The address a link may open, or nil for one that stays text.
  private func address(_ link: String) -> URL? {
    let safe: String? = try? call("address", [link])
    return safe.flatMap(URL.init(string:))
  }

  /// Turns the web addresses written in plain words into links.
  private func linked(_ words: AttributedString) -> AttributedString {
    let text = String(words.characters)
    guard text.contains("://") || text.localizedCaseInsensitiveContains("www."),
      let parts: [Segment] = try? call("segments", [text])
    else { return words }
    var words = words
    var start = words.startIndex
    for part in parts {
      let end = words.index(start, offsetByCharacters: part.text.count)
      if let href = part.href {
        words[start..<end].link = URL(string: href)
        words[start..<end].swiftUI.underlineStyle = .single
      }
      start = end
    }
    return words
  }
}

extension Engine {
  func setting(_ path: String, _ id: String, _ value: Bool) throws -> Read {
    try call("settingsRequest", [path, id, value])
  }

  func reply<T: Decodable>(_ path: String, _ raw: String) throws -> T {
    try call("settingsReply", [path, raw])
  }
}
