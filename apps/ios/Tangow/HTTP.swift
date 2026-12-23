import Foundation

enum Failure: Error {
  case unauthorized, storage, invalid, server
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

final class HTTP: NSObject, URLSessionTaskDelegate {
  private static let client: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.urlCredentialStorage = nil
    config.timeoutIntervalForResource = 8
    return URLSession(configuration: config, delegate: HTTP(), delegateQueue: nil)
  }()

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  static func send(_ request: URLRequest) async throws -> Data {
    let (data, response) = try await client.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw Failure.server }
    if request.url?.path == "/api/auth/sign-in/email", (400..<500).contains(http.statusCode),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let message = json["message"] as? String, !message.isEmpty
    {
      throw Failure.rejected(message)
    }
    if http.statusCode == 401 { throw Failure.unauthorized }
    guard (200..<300).contains(http.statusCode) else { throw Failure.server }
    return data
  }
}

func post(_ base: URL, _ path: String, body: Data, token: String? = nil) -> URLRequest {
  var request = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: 8)
  request.httpMethod = "POST"
  request.httpBody = body
  request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  request.setValue("tangow://", forHTTPHeaderField: "Origin")
  if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
  return request
}
