import SwiftUI
import Synchronization

private struct Messages: Decodable {
  let catalogs: [String: [String: String]]
  let labels: [String: String]
  let auth: [String: String]
  let choices: [String]
  let fallback: String?
}

@Observable final class Language {
  static let shared = Language()
  private let messages = try! JSONDecoder().decode(
    Messages.self,
    from: Data(contentsOf: Bundle.main.url(forResource: "Messages", withExtension: "json")!))
  @ObservationIgnored private let active = Mutex("en")
  var code: String {
    access(keyPath: \.code)
    return active.withLock { $0 }
  }
  var locale: Locale { Locale(identifier: code == "en" ? "en-US" : code) }
  var choices: [String] { messages.choices }
  func label(_ code: String) -> String { messages.labels[code] ?? code }

  func activate(_ code: String) {
    withMutation(keyPath: \.code) { active.withLock { $0 = code } }
  }

  init() {
    #if SHARE_EXTENSION
    let saved: String? = nil
    #else
    let saved = Vault.preference("tangow.uiLocale").value
    #endif
    let tag = saved ?? messages.fallback ?? Locale.preferredLanguages.first ?? "en"
    activate(Self.normalized(tag))
  }

  static func normalized(_ tag: String) -> String {
    let tag = tag.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      .replacingOccurrences(of: "_", with: "-")
    if ["zh", "zh-cn", "zh-hans", "zh-sg"].contains(tag) || tag.hasPrefix("zh-hans-")
      || tag.hasPrefix("zh-cn-")
    {
      return "zh-CN"
    }
    if tag == "ru" || tag.hasPrefix("ru-") { return "ru" }
    if tag == "fr" || tag.hasPrefix("fr-") { return "fr" }
    return "en"
  }

  func authError(_ code: String) -> String? { messages.auth[code].map(template) }

  func template(_ key: String) -> String { messages.catalogs[code]?[key] ?? key }
}

func t(_ key: String, _ values: [String: Any] = [:]) -> String {
  let template = Language.shared.template(key)
  guard !values.isEmpty else { return template }
  return template.replacing(#/\{([A-Za-z0-9_]+)\}/#) { match in
    guard let value = values[String(match.1)] else { return String(match.0) }
    if let number = value as? NSNumber {
      return number.doubleValue.formatted(.number.locale(Language.shared.locale))
    }
    return String(describing: value)
  }
}
