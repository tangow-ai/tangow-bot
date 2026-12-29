import Foundation

enum Failure: Error {
  case verification, missingRoute, unauthorized, wrongPassword, storage, invalid, server
  case rejected(String)
}

func origin(_ input: String) throws -> URL {
  let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
  let address = text.contains("://") ? text : "https://" + text
  guard var parts = URLComponents(string: address, encodingInvalidCharacters: false),
    let host = parts.host?.lowercased(), !host.isEmpty, parts.user == nil, parts.password == nil,
    parts.scheme?.lowercased() == "https"
      || (parts.scheme?.lowercased() == "http"
        && ["localhost", "127.0.0.1", "[::1]"].contains(host))
  else { throw Failure.invalid }
  parts.path = ""
  parts.query = nil
  parts.fragment = nil
  guard let url = parts.url else { throw Failure.invalid }
  return url
}

class HTTP: NSObject, URLSessionTaskDelegate {
  private static let client = client(resourceTimeout: 8)
  private static let uploads = client(resourceTimeout: 60)

  static func client(resourceTimeout: TimeInterval?) -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.urlCredentialStorage = nil
    if let resourceTimeout { config.timeoutIntervalForResource = resourceTimeout }
    return URLSession(configuration: config, delegate: HTTP(), delegateQueue: nil)
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  static func needsBody(_ response: HTTPURLResponse) -> Bool {
    response.statusCode == 401 || response.mimeType == "text/html"
  }

  static func check(_ http: HTTPURLResponse, _ request: URLRequest?, _ data: Data) throws {
    let host = http.value(forHTTPHeaderField: "Location").flatMap { URL(string: $0, relativeTo: http.url)?.host?.lowercased() }
    let login = (300..<400).contains(http.statusCode)
      && (host == "cloudflareaccess.com" || host?.hasSuffix(".cloudflareaccess.com") == true)
    // Access team domains host the application session endpoints under /cdn-cgi/access/.
    let page = http.mimeType == "text/html"
    if login || (page && String(decoding: data.prefix(65536), as: UTF8.self)
      .range(of: #"https://[a-z0-9-]+\.cloudflareaccess\.com/cdn-cgi/access/"#, options: [.regularExpression, .caseInsensitive]) != nil) {
      throw AccessRefusal(refused: request?.value(forHTTPHeaderField: "CF-Access-Client-Id") != nil)
    }
    if let path = request?.url?.path, (400..<500).contains(http.statusCode),
      path == "/api/auth/sign-in/email" || path == "/api/auth/sign-up/email" { return }
    guard !page else { throw Failure.server }
    guard http.statusCode == 401, let path = request?.url?.path else { return }
    guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Failure.server }
    if path == "/api/voice/speak", body["error"] as? String == "Unauthorized" { throw Failure.unauthorized }
    let rpc = body["json"] as? [String: Any]
    if path.hasPrefix("/rpc/"), rpc?["status"] as? Int == 401,
      rpc?["code"] as? String == "UNAUTHORIZED", rpc?["message"] as? String == "Unauthorized",
      rpc?["defined"] as? Bool == false { throw Failure.unauthorized }
    if path == "/api/auth/get-session", body["code"] as? String == "FAILED_TO_GET_SESSION",
      body["message"] as? String == "Failed to get session" { throw Failure.unauthorized }
    if ["/api/auth/change-password", "/api/auth/update-user", "/api/auth/delete-user"].contains(path),
      body["code"] as? String == "UNAUTHORIZED",
      body["message"] as? String == "Unauthorized" { throw Failure.unauthorized }
    throw Failure.server
  }

  private static func checkBytes(_ http: HTTPURLResponse, _ request: URLRequest, _ bytes: URLSession.AsyncBytes) async throws {
    var data = Data()
    if needsBody(http) {
      defer { bytes.task.cancel() }
      for try await byte in bytes {
        guard data.count < 65536 else { throw Failure.server }
        data.append(byte)
      }
    }
    try check(http, request, data)
  }

  static func health(_ request: URLRequest) async throws -> Data {
    let (bytes, response) = try await client.bytes(for: request)
    defer { bytes.task.cancel() }
    guard let http = response as? HTTPURLResponse else { throw Failure.server }
    try await checkBytes(http, request, bytes)
    guard (200..<300).contains(http.statusCode) else { throw Failure.server }
    let limit = 64 * 1024
    guard http.expectedContentLength <= limit else { throw Failure.invalid }
    var data = Data()
    for try await byte in bytes {
      guard data.count < limit else { throw Failure.invalid }
      data.append(byte)
    }
    return data
  }

  private static let audio = client(resourceTimeout: 70)
  static func sample(_ request: URLRequest) async throws -> Data {
    try await bounded(request, client: audio, timeout: 70)
  }

  static func image(_ url: URL, using client: URLSession = client) async throws -> Data {
    try await bounded(URLRequest(url: url), client: client, timeout: 8, redirects: 4)
  }

  private static func bounded(
    _ request: URLRequest, client: URLSession, timeout: TimeInterval, redirects: Int = 0
  ) async throws -> Data {
    var request = request
    request.timeoutInterval = timeout
    let (bytes, response) = try await client.bytes(for: request)
    guard let http = response as? HTTPURLResponse else { throw Failure.server }
    if request.httpMethod == "POST" { try await checkBytes(http, request, bytes) }
    if redirects > 0, [301, 302, 303, 307, 308].contains(http.statusCode),
      let location = http.value(forHTTPHeaderField: "Location"),
      let url = URL(string: location, relativeTo: request.url)?.absoluteURL,
      url.scheme?.lowercased() == "https", url.host != nil, url.user == nil, url.password == nil
    {
      // Start from scratch. No headers from the original request cross the redirect.
      return try await bounded(
        URLRequest(url: url), client: client, timeout: timeout, redirects: redirects - 1)
    }
    guard (200..<300).contains(http.statusCode) else { throw Failure.server }
    var data = Data()
    for try await byte in bytes {
      guard data.count < 16 * 1024 * 1024 else { throw Failure.invalid }
      data.append(byte)
    }
    return data
  }

  static func send(_ request: URLRequest) async throws -> Data {
    try await send(request, distinguishRefusal: false)
  }

  static func send(_ request: URLRequest, distinguishRefusal: Bool) async throws -> Data {
    if request.url?.path == "/api/voice/speak" {return try await sample(request)}
    let session = ["/rpc/artifacts/create", "/rpc/bots/share"].contains(request.url?.path ?? "")
      ? uploads : client
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw Failure.server }
    let refused = distinguishRefusal && (400..<500).contains(http.statusCode) && http.statusCode != 408
    do { try check(http, request, data) }
    catch Failure.server where refused { throw Failure.rejected("") }
    func refusalMessage(_ text: String) -> Failure {
      for field in ["CF-Access-Client-Secret", "CF-Access-Client-Id", "Authorization"] {
        if let value = request.value(forHTTPHeaderField: field),
          text.contains(field == "Authorization" ? String(value.dropFirst(7)) : value) {
          return refused ? Failure.rejected("") : Failure.server
        }
      }
      return Failure.rejected(text)
    }
    if let path = request.url?.path,
      ["/api/auth/change-password", "/api/auth/delete-user", "/api/auth/update-user"].contains(path),
      !(200..<300).contains(http.statusCode)
    {
      // Never forward server text from a request carrying a password or a photo.
      if let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        body["code"] as? String == "INVALID_PASSWORD" { throw Failure.wrongPassword }
      if (400..<500).contains(http.statusCode), http.statusCode != 408 { throw Failure.rejected("") }
      throw Failure.server
    }
    if let path = request.url?.path, ["/api/auth/sign-in/email", "/api/auth/sign-up/email"].contains(path),
      (400..<500).contains(http.statusCode), http.statusCode != 408
    {
      if http.statusCode == 429 { throw Failure.rejected(t("Too many attempts. Try again later.")) }
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
      let code = json?["code"] as? String ?? ""
      switch code {
      case "EMAIL_NOT_VERIFIED": throw Failure.verification
      case "INVALID_EMAIL": throw Failure.rejected(t("Not an email address"))
      case "PASSWORD_TOO_LONG": throw Failure.rejected(t("Password is too long"))
      case "BANNED_USER": throw Failure.rejected(t("This account is suspended."))
      default: break
      }
      if let message = Language.shared.authError(code) { throw Failure.rejected(message) }
      if http.statusCode == 404 { throw Failure.rejected(t("That URL did not look like a Tangow server")) }
      if code == "PASSWORD_TOO_SHORT" { throw Failure.rejected(t("Password is too short")) }
      throw Failure.rejected(t("Could not continue"))
    }
    if let path = request.url?.path, path.hasPrefix("/api/auth/"), !(200..<300).contains(http.statusCode) {
      throw Failure.server
    }
    if !(200..<300).contains(http.statusCode),
      ["webhookSecret", "rotateWebhookSecret"].contains(request.url?.lastPathComponent ?? "") {
      throw Failure.server
    }
    if http.statusCode == 404, http.mimeType == "text/plain",
      ["/rpc/memory/account", "/rpc/memory/save", "/rpc/memory/listRecords", "/rpc/memory/nightApps",
        "/rpc/memory/observations"].contains(request.url?.path ?? "")
    { throw Failure.missingRoute }
    if (400..<500).contains(http.statusCode), let message = refusal(data) {
      throw refusalMessage(message)
    }
    if refused { throw Failure.rejected("") }
    guard (200..<300).contains(http.statusCode) else { throw Failure.server }
    return data
  }

  /// What the server says when it refuses a call, in words meant for the person.
  static func refusal(_ data: Data) -> String? {
    let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    let message = (body?["json"] as? [String: Any])?["message"] as? String
    return message?.isEmpty == false ? message : nil
  }
}

func post(_ base: URL, _ path: String, body: Data, token: String? = nil, space: String? = nil)
  -> URLRequest
{
  let timeout: TimeInterval = switch path {
  case "rpc/artifacts/create", "rpc/bots/share": 60
  case "rpc/links/preview": 12 // Two seconds beyond the server's ten-second deadline.
  default: 8
  }
  var request = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: timeout)
  request.httpMethod = "POST"
  request.httpBody = body
  request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  request.setValue("tangow://", forHTTPHeaderField: "Origin")
  request.setValue(space, forHTTPHeaderField: "x-tangow-space-id")
  if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
  return request
}

/// A request to send, as the engine words it.
struct Read: Decodable {
  let path, body: String
}

extension Read {
  // Uploads reserve a final empty field. Append base64 in multiples of three bytes.
  func bodyData(_ bytes: Data?) async throws -> Data {
    guard let bytes else { return Data(body.utf8) }
    let suffix = path == "rpc/agentSkills/import" ? #""data":""}}"# : #""contentBase64":""}}"#
    guard body.hasSuffix(suffix) else { throw Failure.server }
    var data = Data()
    data.reserveCapacity(body.utf8.count + (bytes.count + 2) / 3 * 4)
    data.append(contentsOf: body.dropLast(3).utf8)
    let chunk = 3 * 16384
    for start in stride(from: 0, to: bytes.count, by: chunk) {
      try Task.checkCancellation()
      data.append(bytes[start..<min(start + chunk, bytes.count)].base64EncodedData())
    }
    data.append(contentsOf: body.suffix(3).utf8)
    return data
  }
}
