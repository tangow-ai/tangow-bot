import Foundation
import Security

struct Credential: Codable, Equatable {
  let origin: URL
  let token: String
}

struct Vault {
  let service: String
  var account = "session"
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

  private var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: account, kSecAttrSynchronizable as String: false,
    ]
  }

  func load() throws -> Credential? {
    guard let data = try read() else { return nil }
    return try JSONDecoder().decode(Credential.self, from: data)
  }

  private func read() throws -> Data? {
    var request = query
    request[kSecReturnData as String] = true
    var item: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw Failure.storage }
    return data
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
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.storage }
  }
}
