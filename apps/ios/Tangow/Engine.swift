import JavaScriptCore

struct ChatSection: Decodable, Identifiable {
  let id: String
  let title: String?
  let rows: [Chat]
}

struct Chat: Decodable, Identifiable {
  let id, name, preview: String
  let unread, muted: Bool
  var fresh: Bool { unread && !muted }
  let avatar: String
  let updatedAt: String?
}

/// A request to send, as the engine words it.
struct Read: Decodable {
  let path, body: String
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

  func request(_ name: String) throws -> Read { try call("request", [name]) }

  func inbox(_ raw: String, me: String) throws -> [ChatSection] {
    try call("inbox", [raw, me])
  }

  func read(_ bot: String) throws -> Read { try call("read", [bot]) }
  func markRead(_ bot: String) throws -> Read { try call("markRead", [bot]) }
  func subscribe(_ bot: String) throws -> Read { try call("subscribe", [bot]) }
  func send(_ bot: String, _ text: String, nonce: String) throws -> Read {
    try call("send", [bot, text, nonce])
  }
  func open(_ bot: String, _ raw: String) throws -> Change { try call("open", [bot, raw]) }
  func events(_ bot: String, _ frames: [String]) throws -> Change {
    try call("events", [bot, frames])
  }
}
