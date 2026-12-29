import JavaScriptCore

struct ChatSection: Decodable, Equatable, Identifiable {
  let id: String
  let title, icon: String?
  let folded: Bool
  /// Folded over an unread chat.
  let news: Bool
  let rows: [Chat]
  var namedID: String? = nil
  var direct: String? = nil

  /// What VoiceOver reads after its name.
  var state: String { folded ? news ? t("Collapsed, unread") : t("Collapsed") : t("Expanded") }
}

/// A bot, or another person of a group, as their messages are signed.
struct Speaker: Decodable, Hashable, Identifiable {
  let id, name: String
  /// A bot's character; a person has initials instead.
  let avatar, initials: String?
  var image: String?
}

struct Chat: Decodable, Hashable, Identifiable {
  let id, name, preview: String
  let unread, muted: Bool
  var fresh: Bool { unread && !muted }
  let avatar: String
  let updatedAt: String?
  let status: String
  let working: Bool
  var sectionId: String? = nil
  var pinned: Bool? = nil
  var shared: Bool? = nil
  var isShared: Bool? = nil
  var canMute: Bool? = nil
  var spaceId: String? = nil
  /// The bots of a group; none for a chat with one bot.
  var members: [Speaker]? = nil
  var isGroup: Bool { members != nil }

  /// What VoiceOver reads for its row in the list.
  func spoken(at time: String?) -> String {
    [
      name, working ? t("Working") : nil, muted ? t("notifications silenced") : nil,
      unread ? t("unread") : nil, time, preview,
    ].compactMap { $0 }.joined(separator: ", ")
  }
}

struct SpacePage: Decodable, Equatable, Identifiable {
  let id, name: String
  let unread, canRename, canDelete: Bool
  let sections: [ChatSection]
  let allKey, foldKey: String
  let folded, foldNews: Bool
  let hidden: Bool?
  let named: [NamedSection]
  let layout: [FilingRow]
}

struct WaitingItem: Decodable, Identifiable, Hashable {
  let id, entryId, name, avatar, space, time: String
  let group: String?
  var sender: String { group.map { name + " · #" + $0 } ?? name }
  let chat: Chat
  let prompt: Prompt?
}

struct Inbox: Decodable {
  let isDeploymentOwner: Bool?
  let turns: [WaitingItem]
  let viewer: String?
  let due: Bool?
  let personal: String?
  let current: String
  var pages: [SpacePage]
  /// Every bot and group across spaces, folded away or not.
  let roster: [Chat]
  let primary: Chat?
  let initials: String
}

/// Where a chosen name goes, and how it is written there.
struct Spot: Decodable {
  let start, end: Int
  let words: String
}
/// What a draft becomes when it leaves: the routines it runs, then its words, if any are left.
struct Plan: Decodable {
  let text, mentions: String
  let sends: Bool
  let runs: [Read]
}

private struct Segment: Decodable {
  let text: String
  let href: String?
}

actor Engine {
  private var debugging: Bool
  init(debug: Bool = false) { debugging = debug }

  func debug(_ enabled: Bool) throws {
    debugging = enabled
    let _: Bool = try call("debug", [enabled])
  }

  func redraw(_ id: String) throws -> Change? {
    let value: Change? = try call("redraw", [id])
    return value.map(laidOut)
  }

  func steps<T: Decodable>(_ chat: String, _ row: String, pinned: Bool, index: Int) throws -> T {
    try call("stepDetail", [chat, row, pinned, index])
  }

  func creationRequest(_ path: String, _ fields: [String:String], _ bots: [String], _ people: [String]) throws -> Read? {
    try call("creationRequest", [path, fields, bots, people])
  }

  func creationReply<T: Decodable>(_ path: String, _ raw: String, _ id: String) throws -> T {
    try call("creationReply", [path, raw, id])
  }

  func limits() throws -> GroupLimits { try call("groupLimits", []) }
  func candidates(_ path: String, _ raw: String, _ name: String) throws -> [Candidate] {
    try call("candidates", [path, raw, name])
  }
  func created(_ path: String, _ raw: String, _ space: String) throws -> Created {
    try call("created", [path, raw, space])
  }

  private var context: JSContext?

  private func call<T: Decodable>(_ name: String, _ arguments: [Any]) throws -> T {
    let value = try invoke(name, arguments)
    guard value.isString, let string = value.toString() else { throw CocoaError(.coderInvalidValue) }
    return try JSONDecoder().decode(T.self, from: Data(string.utf8))
  }

  private func invoke(_ name: String, _ arguments: [Any]) throws -> JSValue {
    if context == nil {
      guard let js = JSContext(),
        let url = Bundle.main.url(forResource: "engine", withExtension: "js")
      else { throw CocoaError(.fileNoSuchFile) }
      let parts: @convention(block) (String) -> [String: String]? = Self.parts
      js.setObject(parts, forKeyedSubscript: "urlParts" as NSString)
      let translate: @convention(block) (String, [String: Any]) -> String = t
      let language: @convention(block) () -> String = { Language.shared.code }
      js.setObject(translate, forKeyedSubscript: "translate" as NSString)
      js.setObject(language, forKeyedSubscript: "language" as NSString)
      js.evaluateScript(try String(contentsOf: url, encoding: .utf8))
      guard js.exception == nil else { throw CocoaError(.coderInvalidValue) }
      if debugging { js.objectForKeyedSubscript("engine")?.invokeMethod("debug", withArguments: [true]) }
      context = js
    }
    context?.exception = nil
    guard let js = context,
      let value = js.objectForKeyedSubscript("engine")?.invokeMethod(
        name, withArguments: arguments),
      js.exception == nil
    else { throw CocoaError(.coderInvalidValue) }
    return value
  }

  func primaryDecision(shared: Bool, refusal: String = "") throws -> String {
    let read = try invoke("primaryDecision", [shared, refusal])
    guard let result = read.call(withArguments: []), result.isString else {
      throw CocoaError(.coderInvalidValue)
    }
    return result.toString()
  }

  /// An address as the browser's `URL` words it.
  private static func parts(_ text: String) -> [String: String]? {
    guard let url = URL(string: text),
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      let scheme = parts.scheme, let host = parts.encodedHost, !host.isEmpty
    else { return nil }
    return [
      "origin": scheme.lowercased() + "://" + host.lowercased() + (parts.port.map { ":\($0)" } ?? ""),
      "href": url.absoluteString, "pathname": parts.percentEncodedPath,
      "host": host + (parts.port.map { ":\($0)" } ?? ""),
      "protocol": scheme.lowercased() + ":", "username": parts.user ?? "",
      "password": parts.password ?? "", "hostname": host.lowercased(),
    ]
  }

  func library(_ filter: String, _ results: [String: String]) throws -> LibraryPage {
    try call("library", [filter, results])
  }

  func search(_ q: String) throws -> Read { try call("search", [q]) }
  func results(_ raw: String) throws -> [Match] { try call("results", [raw]) }

  func preference(_ locale: String, me: String = "", zone: String = "") throws -> Read? {
    try call("preference", [locale, me, zone])
  }

  func threadMenu(shared: Bool, primary: Bool = false, isShared: Bool = false) throws -> [ThreadAction] {
    try call("threadMenu", [shared, primary, isShared])
  }

  func request(_ name: String) throws -> Read { try call("request", [name]) }

  func inbox(_ raw: String, me: String, folded: Set<String> = [], version: Int = 0) throws -> Inbox {
    try call("inbox", [raw, me, Array(folded), version])
  }
  func filingRequest(_ space: String, _ key: String, _ fields: [String: String]) throws -> Read {
    try call("filingRequest", [space, key, fields])
  }
  func filingCheck(_ raw: String, _ space: String, _ fields: [String: String], before: Bool) throws
    -> Bool
  {
    try call("filingCheck", [raw, space, fields, before])
  }
  func settle(_ key: String, version: Int) throws {
    let _: [String: String] = try call("settleMove", [key, version])
  }
  func drop(_ rows: [FilingRow], from: Int, to: Int) throws -> [String: String]? {
    try call("filingDrop", [rows.map(\.key), from, to])
  }
  func icons() throws -> [String] { try call("filingIcons", []) }
  func named(_ raw: String) throws -> [NamedSection] { try call("sectionList", [raw]) }
  func organize(_ chat: Chat, action: String, value: Bool) throws -> Read {
    try call("organize", [chat.id, chat.isGroup, action, value])
  }
  func restore(_ chat: Chat) throws {
    let _: [String: String] = try call("organize", [chat.id, chat.isGroup, "", false])
  }
  func receipt(_ key: String, _ body: String) throws -> Prompt {
    try call("receipt", [key, body])
  }
  func translatedTurns() throws -> [WaitingItem] { try call("translatedTurns", []) }
  func refold(_ folded: Set<String>) throws -> [SpacePage] {
    try call("refold", [Array(folded)])
  }
  func read(_ chat: Chat) throws -> Read { try call("read", [chat.id, chat.isGroup]) }
  func history(_ chat: Chat, before: String, around: String) throws -> Read {
    try call("history", [chat.id, chat.isGroup, before, around])
  }
  func page(_ id: String, _ raw: String, around: String, before: String, pinned: Bool) throws
    -> Change
  {
    laidOut(try call("pageOf", [id, raw, around, before, pinned]))
  }
  func editError(_ key: String, fields: [String: String]) throws -> String {
    try call("editError", [key, fields])
  }
  func question(_ chat: Chat, row: String, key: String, intent: String, value: String) throws
    -> QuestionView
  {
    var view: QuestionView = try call("question", [chat.id, chat.isGroup, row, key, intent, value])
    if let text = view.text { view.markdown = blocks(of: text, link: address) }
    return view
  }
  func finishQuestion(_ chat: Chat, row: String, key: String, error: String) throws {
    let _: Bool = try call("finishQuestion", [chat.id, chat.isGroup, row, key, error])
  }
  func closeCards(_ id: String) throws {
    let _: Bool = try call("closeCards", [id])
  }
  func answer(_ chat: Chat, row: String, key: String, input: String, secret: String) throws -> Read
  {
    try call("answer", [chat.id, chat.isGroup, row, key, input, secret])
  }
  func stop(_ chat: Chat) throws -> Read { try call("stop", [chat.id, chat.isGroup]) }
  func markRead(_ chat: Chat) throws -> Read { try call("markRead", [chat.id, chat.isGroup]) }
  func subscribe(_ chat: Chat) throws -> Read { try call("subscribe", [chat.id, chat.isGroup]) }
  func filterFile(_ count: Int, _ name: String, _ type: String, _ size: Int) throws -> FileRule {
    try call("filterFile", [count, name, type, size, Int(Date.now.timeIntervalSince1970 * 1000)])
  }
  func upload(_ chat: Chat, _ name: String, _ type: String) throws -> Read {
    try call("upload", [chat.id, chat.isGroup, name, type])
  }
  func uploaded(_ raw: String, _ name: String, _ type: String) throws -> Artifact {
    try call("uploaded", [raw, name, type])
  }
  func outgoing(
    _ nonce: String, _ group: Bool, _ text: String, _ quote: String, _ files: [[String: Any]]
  ) throws -> [Row] {
    var rows: [Row] = try call("outgoing", [nonce, group, text, quote, files])
    layOut(&rows)
    return rows
  }
  /// What a draft that names these becomes when it leaves.
  func plan(_ text: String, naming picks: [Pick], attached: Bool, skill: String? = nil) throws -> Plan {
    let runs = picks.map(\.run.uuidString)
    return try call("plan", [text, try worded(picks.map(\.mention)), runs, attached, skill ?? ""])
  }
  struct MailEdit: Encodable, Sendable {
    let row: String
    let fields: [String: String]
  }
  func send(_ chat: Chat, _ plan: Plan, nonce: String, to target: Target?, files: [String], removed: Bool = false, mail: MailEdit? = nil)
    throws -> Read
  {
    try call(
      "send",
      [
        chat.id, chat.isGroup, plan.text, nonce, target?.id ?? "", target?.quote ?? "",
        plan.mentions, files, removed, try mail.map { try worded($0) } ?? "",
      ])
  }
  func reaction(_ chat: Chat, _ emoji: String, to entry: String, nonce: String) throws -> Read {
    try call("reaction", [chat.id, chat.isGroup, entry, emoji, nonce])
  }
  /// Shows a reaction before the server takes it; without an `emoji` it takes back a refused one.
  func react(_ id: String, _ emoji: String?, to entry: String, nonce: String) throws -> Change {
    laidOut(try call("react", [id, nonce, entry, emoji ?? ""]))
  }
  /// Takes a page in; `whole` returns all of it, for a conversation that holds no row yet.
  func open(_ id: String, _ raw: String, whole: Bool = false) throws -> Change {
    laidOut(try call("open", [id, raw, whole]))
  }
  /// What the latest list changes in a conversation, or nil when none of it was read.
  func again(_ id: String) throws -> Change? {
    let change: Change? = try call("again", [id])
    return change.map(laidOut)
  }
  func events(_ id: String, _ frames: [String]) throws -> Change {
    laidOut(try call("events", [id, frames]))
  }

  func artifact(_ chat: Chat, _ id: String) throws -> Read {
    try call("artifact", [chat.id, chat.isGroup, id])
  }

  func face(_ character: String, status: String, before: String, reduced: Bool) -> Face? {
    try? call("face", [character, status, before, reduced])
  }

  private func laidOut(_ change: Change) -> Change {
    var change = change
    layOut(&change.rows)
    if change.found != nil { layOut(&change.found!) }
    return change
  }
  func reportCall(_ key: String, _ index: Int) throws -> StepCall.Payload {
    try call("reportCall", [key, index])
  }

  func releaseReport(_ key: String) { let _: Bool? = try? call("releaseReport", [key]) }

  func releaseTranscript(_ key: String) { let _: Bool? = try? call("releaseTranscript", [key]) }

  func formatted(_ rows: [Row]) -> [Row] { var result = rows; layOut(&result); return result }

  private func layOut(_ rows: inout [Row]) {
    for index in rows.indices {
      let row = rows[index]
      switch row.kind {
      case .bot:
        rows[index].blocks = blocks(of: row.text, images: row.routineResult != true, link: address)
      case .user, .person:
        guard !row.text.isEmpty else { continue }
        rows[index].blocks = [.text(.init(text: linked(AttributedString(row.text))))]
      default: break
      }
      guard let mentions = row.mentions else { continue }
      for i in rows[index].blocks.indices {
        guard case .text(var line) = rows[index].blocks[i] else { continue }
        var result = AttributedString()
        for run in line.text.runs {
          var words = AttributedString(line.text[run.range])
          if let url = run.link, let mention: InlineLink = try? call(
            "inlineLink", [mentions, url.absoluteString, String(words.characters)]) {
            words = AttributedString(mention.label, attributes: run.attributes)
            line.icons.updateValue(mention.icon, forKey: url)
          }
          result.append(words)
        }
        line.text = result
        rows[index].blocks[i] = .text(line)
      }
    }
  }

  private struct InlineLink: Decodable { let label: String; let icon: Artifact? }

  func reading(_ chat: String, _ row: String, pinned: Bool) throws -> Row.Reading {
    try call("reading", [chat, row, pinned, false])
  }

  func tableText(_ chat: String, _ row: String, pinned: Bool) throws -> String {
    try call("reading", [chat, row, pinned, true])
  }

  func records(_ preview: [[AttributedString]], source: String?, index: Int) -> [[AttributedString]] {
    var rows = preview
    if let source {
      let tables = blocks(of: source, link: address).compactMap { block -> [[AttributedString]]? in
        if case .table(let table) = block { return table }
        return nil
      }
      if tables.indices.contains(index) { rows = tables[index] }
    }
    guard (rows.first?.count ?? 0) > 1 else { return rows }
    let numbers = rows.dropFirst().map { String($0[0].characters) }
    guard let numbered: Bool = try? call("numberedRows", [numbers]), numbered else { return rows }
    return rows.enumerated().map { index, cells in
      let prefix = String(cells[0].characters).trimmingCharacters(in: .whitespacesAndNewlines.union(.init(charactersIn: ".")))
      return [AttributedString(prefix + ". ") + cells[1]] + cells.dropFirst(2)
    }
  }

  func reportBlocks(_ text: String) -> [Block] { blocks(of: text, link: address) }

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
  func usage(_ raw: String, _ dimension: String, _ key: String) throws -> [UsageReport] {
    try call("usage", [raw, dimension, key])
  }
  func modelError(_ fields: [String: String]) throws -> String? {
    try call("modelError", [fields])
  }
  func models(_ raw: [String: String]) throws -> ModelSettings {
    try call("models", [raw])
  }

  func skillIssue(_ text:String) throws -> String? {
    try call("skillIssue",[text])
  }

  func botRequest(_ path: String, _ id: String, _ args: [String: String]) throws -> Read {
    try call("botRequest", [path, id, args])
  }

  func botReply<T: Decodable>(_ path: String, _ raw: String, _ context: [String:String]) throws -> T {
    try call("botReply", [path, raw, context])
  }

  func skills(_ raw: String, _ query: String, _ filter: String) throws -> SkillList {
    try call("skills", [raw, query, filter])
  }
  func skillBots(_ raw: String) throws -> [SkillList.Bot] { try call("skillBots", [raw]) }
  func connectorRequest(
    _ path: String, _ values: [String: String], _ ids: [String], _ secret: String
  ) throws -> Read {
    try call("connectorRequest", [path, values, ids, secret])
  }
  func connectorReply<T: Decodable>(_ path: String, _ raw: String) throws -> T {
    try call("connectorReply", [path, raw])
  }
  func catalog(_ items: String, _ rows: String, query: String, pages: Int) throws -> Catalog {
    try call("catalog", [items, rows, query, pages])
  }
  func setting(_ path: String, _ id: String, _ value: Bool) throws -> Read {
    try call("settingsRequest", [path, id, value])
  }

  func reply<T: Decodable>(_ path: String, _ raw: String) throws -> T {
    try call("settingsReply", [path, raw])
  }
}

extension Engine {
  private func worded(_ value: some Encodable) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
  }
  /// The names to offer for the one typed at the caret, unless it is one of those picked, which
  /// start at `past`.
  func mentions(_ chat: Chat, _ draft: String, caret: Int, past: [Int]) throws -> [Mention] {
    try call("mentions", [chat.id, chat.isGroup, draft, caret, past])
  }
  func mention(_ draft: String, caret: Int, _ chosen: Mention) throws -> Spot? {
    try call("mention", [draft, caret, try worded(chosen)])
  }
  func sources(_ chat: Chat) throws -> [Read] { try call("sources", [chat.id, chat.isGroup]) }
  func stock(_ chat: Chat, _ answers: [String]) throws {
    let _: Bool = try call("stock", [chat.id, answers])
  }
  func spokenIn(_ id: String, draft: String, supported: [String]) throws -> [String] {
    try call("spokenIn", [id, draft, supported])
  }
}

extension Engine {
  func endpoint(_ input: String, id: String = "", secret: String = "", saved: Endpoint? = nil) throws -> Endpoint {
    struct Parsed: Decodable { let url, error: String? }
    struct Choice: Decodable { let keep: Bool; let clientId: String? }
    let parsed: Parsed = try call("endpoint", [input])
    if let error = parsed.error {
      throw Failure.rejected(error.hasSuffix("https://")
        ? t("Public servers need https://. HTTP only works on your local network.") : error)
    }
    // Foundation accepts ambiguous numeric hosts, escaped authorities and userinfo.
    // Validate the original authority before accepting the engine's stripped URL.
    let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
    let address = text.range(of: #"^[a-zA-Z][a-zA-Z0-9+.\-]*://"#, options: .regularExpression) == nil
      ? "https://" + text : text
    guard let raw = URLComponents(string: address, encodingInvalidCharacters: false),
      raw.user == nil, raw.password == nil, let host = raw.encodedHost?.lowercased(),
      !host.contains("%"), !host.hasSuffix("."), !host.contains(".."),
      raw.port.map({ (1...65535).contains($0) }) ?? true,
      let normalized = parsed.url?.lowercased(), var parts = URLComponents(string: normalized),
      parts.encodedHost == host, parts.port == raw.port, parts.scheme == raw.scheme?.lowercased()
    else { throw Failure.rejected(t("That doesn’t look like a URL")) }
    if parts.scheme == "http", host.hasPrefix("100."), !host.hasSuffix(".local") {
      throw Failure.rejected(t("Public servers need https://. HTTP only works on your local network."))
    }
    if host.allSatisfy({ $0.isNumber || $0 == "." }) {
      let numbers = host.components(separatedBy: ".")
      guard numbers.count == 4, numbers.allSatisfy({ UInt8($0).map(String.init) == $0 })
      else { throw Failure.rejected(t("That doesn’t look like a URL")) }
    }
    if parts.port == (parts.scheme == "https" ? 443 : 80) { parts.port = nil }
    guard let url = parts.url else { throw Failure.invalid }
    let trimmed = secret.trimmingCharacters(in: .whitespacesAndNewlines)
    let choice: Choice = try call("accessInput", [
      url.absoluteString, id, !trimmed.isEmpty, saved?.origin.absoluteString ?? "", saved?.access?.clientId ?? "",
    ])
    let access = choice.keep ? saved?.access : choice.clientId.map { Access(clientId: $0, clientSecret: trimmed) }
    if access?.valid == false { throw Failure.rejected(Access.message(refused: true)) }
    return Endpoint(origin: url, access: access)
  }

  func slash(_ raw: String, _ text: String, _ shared: Bool, _ caret: Int) throws -> [SlashOption] {
    try call("slash", [raw, text, shared, caret])
  }
  func linkChange(_ previous: String, _ text: String, _ current: String) throws -> LinkChange {
    try call("linkChange", [previous, text, current])
  }
  func previewRequest(_ thread: String, _ url: String) throws -> Read {
    try call("previewRequest", [thread, url])
  }
  func previewResult(_ url: String, _ raw: String) throws -> DraftCard? {
    try call("previewResult", [url, raw])
  }
  func rewind(_ chat: Chat, _ message: String) throws -> Read {
    try call("rewind", [chat.id, chat.isGroup, message])
  }
  func removeCard(_ id: String) throws -> Read { try call("removeCard", [id]) }
}

extension Engine {
  func screenAllowed(_ candidate: String, _ screen: String) throws -> Bool {
    guard (try? endpoint(screen)) != nil else { return false }
    return try call("screenAllowed", [candidate, screen])
  }
  func screenEvent(_ id: String, _ event: String, _ now: Double, source: String = "", data: String = "", away: Double = 0) throws -> ScreenStep {
    try call("screenEvent", [id, event, now, source, data, away])
  }
  func liveStatus(_ raw: String, _ chat: Chat) throws -> LiveStatus {
    try call("liveStatus", [raw, chat.id, chat.name, chat.shared == true])
  }
}
