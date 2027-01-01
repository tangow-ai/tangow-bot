import Foundation
import Security

/// The app's session, read from the keychain group the app and extensions share.
struct ExtensionSession {
  let base: String
  let headers: [String: String]

  /// The app’s expo-secure-store keys (lib/session-keys.ts).
  private enum Key {
    static let session = "tangow.session_token"
    static let apiBase = "tangow.api_base"
    static let space = "tangow.space_id"
    static let access = "tangow.cf_access"
  }

  /// The local server the app falls back to when the build sets none (lib/endpoint.ts).
  private static let localApi = "http://127.0.0.1:3100"

  static func load() throws -> ExtensionSession? {
    let service = "tangow.shared"
    let address = try Keychain.read(Key.apiBase, service: service)
    func read(_ key: String) throws -> String? {
      try Keychain.read(key, service: address == nil ? "app" : service)
    }
    let stored = try address ?? read(Key.apiBase)
    guard let token = try read(Key.session), !token.isEmpty else { return nil }
    let space = try read(Key.space)
    let credentials = try read(Key.access)
    // An endpoint change clears the bearer before writing the new address.
    // Retry later if our reads straddled that change or the initial migration.
    guard try read(Key.apiBase) == stored,
      try Keychain.read(Key.apiBase, service: service) == address
    else {
      throw Keychain.Unavailable()
    }
    let info = containingAppInfo()
    let defaultBase = info["TangowApiBase"] as? String ?? localApi
    let base = stored ?? defaultBase
    guard let url = URL(string: base), ["https", "http"].contains(url.scheme),
      url.host != nil, url.user == nil, url.password == nil, url.path.isEmpty,
      url.query == nil, url.fragment == nil
    else { throw Keychain.Unavailable() }
    var headers = [
      "content-type": "application/json",
      "origin": "tangow://",
      "authorization": "Bearer \(token)",
    ]
    if let space, !space.isEmpty { headers["x-tangow-space-id"] = space }
    if let access = access(credentials, base: base, defaultBase: defaultBase, info: info) {
      headers["CF-Access-Client-Id"] = access.clientId
      headers["CF-Access-Client-Secret"] = access.clientSecret
    }
    return ExtensionSession(base: base, headers: headers)
  }

  func request(_ url: URL, _ input: [String: Any], spaceId: String? = nil) throws -> URLRequest {
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = "POST"
    headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
    if let spaceId { request.setValue(spaceId, forHTTPHeaderField: "x-tangow-space-id") }
    request.httpBody = try JSONSerialization.data(withJSONObject: ["json": input])
    return request
  }

  /// Same rule as `accessFor`: a stored token only for its own origin, the build-time token only
  /// for the build-time server. A token never reaches another server.
  private static func access(_ raw: String?, base: String, defaultBase: String, info: [String: Any])
    -> (clientId: String, clientSecret: String)?
  {
    if let raw,
      let object = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
      let origin = object["origin"] as? String, origin == base,
      let id = (object["clientId"] as? String)?.trimmingCharacters(in: .whitespaces), !id.isEmpty,
      let secret = (object["clientSecret"] as? String)?.trimmingCharacters(in: .whitespaces),
      !secret.isEmpty
    {
      return (id, secret)
    }
    guard base == defaultBase,
      let id = info["TangowAccessClientId"] as? String, !id.isEmpty,
      let secret = info["TangowAccessClientSecret"] as? String, !secret.isEmpty
    else { return nil }
    return (id, secret)
  }

  /// The app's Info.plist: the extension lives in `Tangow.app/PlugIns/`.
  private static func containingAppInfo() -> [String: Any] {
    let appURL = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
    return Bundle(url: appURL)?.infoDictionary ?? [:]
  }
}

/// Reads items exactly as expo-secure-store writes them. Without an access group the query
/// searches every group the extension is entitled to, which includes the app's.
enum Keychain {
  struct Unavailable: Error {}

  static func read(_ key: String, service: String) throws -> String? {
    let account = Data(key.utf8)
    for service in [service + ":no-auth", service] {
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrGeneric as String: account,
        kSecAttrAccount as String: account,
        kSecMatchLimit as String: kSecMatchLimitOne,
        kSecReturnData as String: true,
      ]
      var item: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &item)
      if status == errSecItemNotFound { continue }
      guard status == errSecSuccess, let data = item as? Data,
        let value = String(data: data, encoding: .utf8)
      else { throw Unavailable() }
      return value
    }
    return nil
  }
}

/// Access headers are credentials too. Never follow a redirect with them.
final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
