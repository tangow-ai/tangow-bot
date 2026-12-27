import Foundation

enum Failure: Error {
  case missingRoute, unauthorized, wrongPassword, storage, invalid, server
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

  static func checkAccess(_ http: HTTPURLResponse, _ request: URLRequest?) throws {
    let host = http.value(forHTTPHeaderField: "Location").flatMap { URL(string: $0, relativeTo: http.url)?.host?.lowercased() }
    if (300..<400).contains(http.statusCode) && (host == "cloudflareaccess.com" || host?.hasSuffix(".cloudflareaccess.com") == true)
      || http.mimeType == "text/html" {
      throw AccessRefusal(refused: request?.value(forHTTPHeaderField: "CF-Access-Client-Id") != nil)
    }
  }

  static func health(_ request: URLRequest) async throws -> Data {
    let (bytes, response) = try await client.bytes(for: request)
    defer { bytes.task.cancel() }
    guard let http = response as? HTTPURLResponse else { throw Failure.server }
    try checkAccess(http, request)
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
    if request.httpMethod == "POST" { try checkAccess(http, request) }
    if redirects > 0, [301, 302, 303, 307, 308].contains(http.statusCode),
      let location = http.value(forHTTPHeaderField: "Location"),
      let url = URL(string: location, relativeTo: request.url)?.absoluteURL,
      url.scheme?.lowercased() == "https", url.host != nil, url.user == nil, url.password == nil
    {
      // Start from scratch. No headers from the original request cross the redirect.
      return try await bounded(
        URLRequest(url: url), client: client, timeout: timeout, redirects: redirects - 1)
    }
    if http.statusCode == 401 { throw Failure.unauthorized }
    guard (200..<300).contains(http.statusCode) else { throw Failure.server }
    var data = Data()
    for try await byte in bytes {
      guard data.count < 16 * 1024 * 1024 else { throw Failure.invalid }
      data.append(byte)
    }
    return data
  }

  static func send(_ request: URLRequest) async throws -> Data {
    if request.url?.path == "/api/voice/speak" {return try await sample(request)}
    let session = ["/rpc/artifacts/create", "/rpc/bots/share"].contains(request.url?.path ?? "")
      ? uploads : client
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw Failure.server }
    try checkAccess(http, request)
    func refusalMessage(_ text: String) -> Failure {
      for field in ["CF-Access-Client-Secret", "CF-Access-Client-Id", "Authorization"] {
        if let value = request.value(forHTTPHeaderField: field),
          text.contains(field == "Authorization" ? String(value.dropFirst(7)) : value) {
          return Failure.server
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
      if http.statusCode == 401 { throw Failure.unauthorized }
      if (400..<500).contains(http.statusCode), http.statusCode != 408 { throw Failure.rejected("") }
      throw Failure.server
    }
    if request.url?.path == "/api/auth/sign-in/email", (400..<500).contains(http.statusCode),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let message = (json["code"] as? String).flatMap(Language.shared.authError)
        ?? json["message"] as? String, !message.isEmpty
    {
      throw refusalMessage(message)
    }
    if http.statusCode == 401 { throw Failure.unauthorized }
    if !(200..<300).contains(http.statusCode),
      ["webhookSecret", "rotateWebhookSecret"].contains(request.url?.lastPathComponent ?? "") {
      throw Failure.server
    }
    if http.statusCode == 404, http.mimeType == "text/plain",
      ["/rpc/memory/account", "/rpc/memory/listRecords"].contains(request.url?.path ?? "")
    { throw Failure.missingRoute }
    if (400..<500).contains(http.statusCode), let message = refusal(data) {
      throw refusalMessage(message)
    }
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
