import CryptoKit
import Foundation
import WidgetKit

struct Conversation {
  let url: URL?
  let character: String?

  /// A group's widget opens the group, any other the bot's chat.
  init?(_ data: Object?, group: Object?) {
    guard
      let url = Self.link("group-thread", "groupId", group) ?? Self.link("thread", "botId", data)
    else { return nil }
    self.url = url
    character = data?["avatarCharacter"] as? String
  }

  // Expo Router's thread screen selects this space before loading the conversation.
  private static func link(_ screen: String, _ key: String, _ data: Object?) -> URL? {
    guard let id = data?[key] as? String, !id.isEmpty,
      let space = data?["spaceId"] as? String, !space.isEmpty
    else { return nil }
    var link = URLComponents()
    link.scheme = "tangow"
    link.host = screen
    link.queryItems = [
      URLQueryItem(name: key, value: id), URLQueryItem(name: "spaceId", value: space),
    ]
    return link.url
  }
}

struct HomeEntry: TimelineEntry {
  enum State {
    case loading, signedOut, empty, gallery
    case drawing(Drawing)
  }
  let date: Date
  let state: State
  let destination: Conversation?

  init(_ state: State, at date: Date = .now, destination: Conversation? = nil) {
    self.date = date
    self.state = state
    self.destination = destination
  }
}

struct HomeSchedule {
  static let format = 1
  let data: Object

  init(_ response: Object, cached: HomeSchedule? = nil) {
    guard let format = response["format"] as? NSNumber, CFGetTypeID(format) != CFBooleanGetTypeID(),
      format == NSNumber(value: Self.format)
    else {
      data = response.filter { ["primaryBot", "group"].contains($0.key) }
      return
    }
    if response["unchanged"] as? NSNumber === kCFBooleanTrue,
      let version = response["versionId"] as? String, version == cached?.version,
      var previous = cached?.data
    {
      if let primary = response["primaryBot"] { previous["primaryBot"] = primary }
      previous["group"] = response["group"]
      data = previous
    } else {
      data = response
    }
  }

  var version: String? { data["versionId"] as? String }

  func entries(now: Date) -> [HomeEntry] {
    let group = data["group"] as? Object
    let primary = Conversation(data["primaryBot"] as? Object, group: group)
    let empty = HomeEntry(.empty, at: now, destination: primary)
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    func date(_ value: Any?) -> Date? {
      guard let string = value as? String, string.count <= 40 else { return nil }
      return parser.date(from: string) ?? ISO8601DateFormatter().date(from: string)
    }
    guard version != nil, let expiry = date(data["expiresAt"]), expiry > now,
      let frames = data["frames"] as? [Object], (1...8).contains(frames.count),
      let source = Conversation(data, group: group)
    else { return [empty] }

    var entries: [HomeEntry] = []
    var previous = Date.distantPast
    for frame in frames {
      guard let at = date(frame["at"]), at > previous, at < expiry, let drawing = Drawing(frame)
      else { return [empty] }
      previous = at
      if at <= now { entries.removeAll() }
      entries.append(HomeEntry(.drawing(drawing), at: max(now, at), destination: source))
    }
    if entries.first?.date != now { entries.insert(empty, at: 0) }
    entries.append(HomeEntry(.empty, at: expiry, destination: primary))
    return entries
  }
}

extension ExtensionSession {
  var owner: String {
    let key = base + "\u{0}" + (headers["authorization"] ?? "")
    return Data(SHA256.hash(data: Data(key.utf8))).base64EncodedString()
  }
}

enum HomeTimeline {
  private enum FetchError: Error { case notFound }

  private static var directory: URL { URL.cachesDirectory.appending(path: "home-widgets") }
  private static var defaultFile: URL { URL.cachesDirectory.appending(path: "home-widget.json") }

  private static func file(for id: String?) -> URL {
    guard let id else { return defaultFile }
    let name = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
    return directory.appending(path: name)
  }

  private static let limit = 256 * 1024

  private static func read(_ file: URL, owner: String) -> HomeSchedule? {
    guard let data = try? Data(contentsOf: file), data.count <= limit,
      let saved = try? JSONSerialization.jsonObject(with: data) as? Object,
      saved["owner"] as? String == owner, let json = saved["json"] as? Object
    else { return nil }
    return HomeSchedule(json)
  }

  private static func save(_ schedule: HomeSchedule, to file: URL, owner: String) {
    do {
      let bytes = try JSONSerialization.data(withJSONObject: [
        "owner": owner, "json": schedule.data,
      ])
      guard bytes.count <= limit else { throw URLError(.dataLengthExceedsMaximum) }
      try FileManager.default.createDirectory(
        at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try bytes.write(
        to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    } catch {
      try? FileManager.default.removeItem(at: file)
    }
  }

  static func entries(id: String?, refresh: Bool, shown: Bool = false) async -> [HomeEntry] {
    do {
      guard let session = try ExtensionSession.load() else { return signedOut() }
      let file = file(for: id)
      let cached = read(file, owner: session.owner)
      guard refresh else { return cached?.entries(now: .now) ?? [HomeEntry(.loading)] }
      let result: Result<Object?, Error>
      do {
        var input: Object = ["format": HomeSchedule.format]
        input["knownVersionId"] = cached?.version
        input["id"] = id
        if shown { input["shown"] = true }
        result = .success(try await fetch(session, "get", input))
      } catch {
        result = .failure(error)
      }
      // A sign-out or server switch while the request was in flight wins.
      guard let current = try ExtensionSession.load() else { return signedOut() }
      guard current.owner == session.owner else { return [HomeEntry(.loading)] }
      guard case .success(let answer) = result else {
        if let cached { return cached.entries(now: .now) }
        // An older server has no widget endpoint.
        if case .failure(FetchError.notFound) = result { return [HomeEntry(.empty)] }
        return [HomeEntry(.loading)]
      }
      guard let json = answer else { return signedOut() }
      let schedule = HomeSchedule(json, cached: cached)
      save(schedule, to: file, owner: session.owner)
      return schedule.entries(now: .now)
    } catch {
      // Before first unlock even the owner is unknown. Leave the file alone.
      return [HomeEntry(.loading)]
    }
  }

  private static func signedOut() -> [HomeEntry] {
    try? FileManager.default.removeItem(at: defaultFile)
    try? FileManager.default.removeItem(at: directory)
    return [HomeEntry(.signedOut)]
  }

  /// Nil when the server refuses the session. Any other answer that isn't Tangow's, such as a
  /// proxy page, throws so the current drawing stays.
  static func fetch(_ session: ExtensionSession, _ method: String, _ input: Object) async throws
    -> Object?
  {
    guard let url = URL(string: session.base + "/rpc/homeWidget/" + method) else {
      throw URLError(.badURL)
    }
    var request = try session.request(url, input)
    // iOS gives a refresh about 30 seconds, for the choices and then the schedule.
    request.timeoutInterval = 10
    let client = URLSession(configuration: .ephemeral)
    defer { client.invalidateAndCancel() }
    let (bytes, response) = try await client.bytes(for: request, delegate: NoRedirect())
    let status = (response as? HTTPURLResponse)?.statusCode
    if status == 401 { return nil }
    if status == 404 { throw FetchError.notFound }
    guard status == 200 else { throw URLError(.badServerResponse) }
    var buffer = Data()
    for try await byte in bytes {
      guard buffer.count < limit else { throw URLError(.dataLengthExceedsMaximum) }
      buffer.append(byte)
    }
    guard let envelope = try JSONSerialization.jsonObject(with: buffer) as? Object,
      let json = envelope["json"] as? Object
    else { throw URLError(.cannotParseResponse) }
    return json
  }
}
