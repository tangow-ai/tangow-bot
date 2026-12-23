import Foundation
import Security

struct Credential: Codable, Equatable {
  let origin: URL
  let token: String
}

struct Vault {
  let service: String
  private var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: "session", kSecAttrSynchronizable as String: false,
    ]
  }

  func load() throws -> Credential? {
    var request = query
    request[kSecReturnData as String] = true
    var item: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw Failure.storage }
    return try JSONDecoder().decode(Credential.self, from: data)
  }

  func save(_ credential: Credential) throws {
    var item = query
    item[kSecValueData as String] = try JSONEncoder().encode(credential)
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.storage }
  }

  func clear() throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.storage }
  }
}
