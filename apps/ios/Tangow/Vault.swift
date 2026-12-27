import Foundation
import Security

struct Credential: Codable, Equatable {
  let origin: URL
  let token: String
  var access: Access?
}

struct Vault {
  let service: String
  var account = "session"

  #if !SHARE_EXTENSION
  static func preference(_ key: String) -> Vault {
    Vault(service: Bundle.main.bundleIdentifier!, account: key)
  }

  var value: String? {
    guard let data = try? read() else { return nil }
    return String(data: data, encoding: .utf8)
  }

  func set(_ value: String) {
    let data = Data(value.utf8)
    if SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
      == errSecItemNotFound
    {
      try? insert(data)
    }
  }
  #endif

  private var group: String { account == "session" ? "sessionGroup" : "privateGroup" }

  private var query: [String: Any] { query(in: group) }

  private func query(in key: String) -> [String: Any] {
    [
      kSecAttrAccessGroup as String: Bundle.main.infoDictionary![key] as! String,
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: account, kSecAttrSynchronizable as String: false,
    ]
  }

  func load() throws -> Credential? {
    try endpoint()?.credential
  }

  func endpoint() throws -> Endpoint? {
    var data = try read()
    #if !SHARE_EXTENSION
    // After an interrupted move the shared copy wins. Never delete the installed
    // record before reading and decoding its replacement.
    if account == "session", let original = try read(in: "privateGroup") {
      if data == nil {
        _ = try decode(original)
        try insert(original)
        data = try read()
        guard data == original else { throw Failure.storage }
      }
      guard let data else { throw Failure.storage }
      let current = try decode(data)
      try erase(query(in: "privateGroup"))
      return current
    }
    #endif
    return try data.map(decode)
  }

  private func decode(_ data: Data) throws -> Endpoint {
    var value = try JSONDecoder().decode(Endpoint.self, from: data)
    guard var parts = URLComponents(url: value.origin, resolvingAgainstBaseURL: false),
      let host = parts.encodedHost, let scheme = parts.scheme?.lowercased() else { throw Failure.storage }
    parts.scheme = scheme
    parts.encodedHost = host.lowercased()
    if parts.port == (scheme == "https" ? 443 : 80) { parts.port = nil }
    guard let canonical = parts.url else { throw Failure.storage }
    if canonical.absoluteString != value.origin.absoluteString {
      value = Endpoint(origin: canonical, choiceOrigin: value.origin.absoluteString, access: value.access, token: value.token, starting: value.starting)
    }
    guard value.access?.valid != false else { throw Failure.storage }
    return value
  }

  private func read(in key: String? = nil) throws -> Data? {
    var request = query(in: key ?? group)
    request[kSecReturnData as String] = true
    var item: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw Failure.storage }
    return data
  }

  #if !SHARE_EXTENSION
  func commit(_ endpoint: Endpoint?) throws {
    guard let endpoint else { return try clear() }
    if endpoint.token == nil { try erase(query(in: "privateGroup")) }
    let data = try JSONEncoder().encode(endpoint)
    switch SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary) {
    case errSecSuccess: return
    case errSecItemNotFound: try insert(data)
    default: throw Failure.storage
    }
  }

  func save(_ credential: Credential) throws {
    try insert(JSONEncoder().encode(credential))
  }

  func replace(_ credential: Credential) throws {
    let changes = [kSecValueData as String: try JSONEncoder().encode(credential)]
    guard SecItemUpdate(query as CFDictionary, changes as CFDictionary) == errSecSuccess else {
      throw Failure.storage
    }
  }

  private func insert(_ data: Data) throws {
    var item = query
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.storage }
  }

  func clear() throws {
    if account == "session" { try erase(query(in: "privateGroup")) }
    try erase(query)
  }

  private func erase(_ query: [String: Any]) throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.storage }
  }
  #endif
}
