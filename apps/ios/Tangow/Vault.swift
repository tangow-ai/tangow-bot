import Foundation
import Security

struct Credential: Codable, Equatable {
  let origin: URL
  let token: String
  var access: Access?
}

struct Vault {
  let service: String
  let account: String
  private let group: String?
  var copyItem = SecItemCopyMatching
  var deleteItem = SecItemDelete

  init(service: String, account: String = "session",
       sharedGroup: String = Bundle.main.infoDictionary!["sessionGroup"] as! String) {
    self.service = service
    self.account = account
    #if !SHARE_EXTENSION
    // A locally signed app may lack the sharing entitlement. Keep its original
    // default group for every operation, including sign-out.
    if account != "session" {
      group = nil
      return
    }
    let probe: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccessGroup as String: sharedGroup,
    ]
    if SecItemCopyMatching(probe as CFDictionary, nil) == errSecMissingEntitlement {
      group = nil
      return
    }
    #endif
    group = sharedGroup
  }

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

  private var query: [String: Any] {
    var fields: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: account, kSecAttrSynchronizable as String: false,
    ]
    fields[kSecAttrAccessGroup as String] = group
    return fields
  }

  private var originalQuery: [String: Any] {
    var fields = query
    fields[kSecAttrAccessGroup as String] = Bundle.main.infoDictionary!["privateGroup"]
    return fields
  }

  func load() throws -> Credential? {
    try endpoint()?.credential
  }

  func endpoint() throws -> Endpoint? {
    var data = try read()
    #if !SHARE_EXTENSION
    // After an interrupted move the shared copy wins. Never delete the installed
    // record before reading and decoding its replacement.
    if group != nil, let original = try read(originalQuery) {
      if data == nil {
        _ = try decode(original)
        try insert(original)
        data = try read()
        guard data == original else { throw Failure.storage }
      }
      guard let data else { throw Failure.storage }
      let current = try decode(data)
      try? erase(originalQuery)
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

  private func read(_ fields: [String: Any]? = nil) throws -> Data? {
    var request = fields ?? query
    request[kSecReturnData as String] = true
    var item: CFTypeRef?
    let status = copyItem(request as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw Failure.storage }
    return data
  }

  #if !SHARE_EXTENSION
  func commit(_ endpoint: Endpoint?) throws {
    guard let endpoint else { return try clear() }
    if group != nil, endpoint.token == nil { try erase(originalQuery) }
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
    if group != nil { try erase(originalQuery) }
    try erase(query)
  }

  private func erase(_ query: [String: Any]) throws {
    let status = deleteItem(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.storage }
  }
  #endif
}
