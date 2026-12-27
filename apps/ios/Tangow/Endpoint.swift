import Foundation

struct AccessRefusal: Error {
  let refused: Bool
  var message: String {
    refused ? Access.message(refused: true) : t("Add a Cloudflare Access service token in Settings > Server.")
  }
}

struct Access: Codable, Equatable {
  let clientId, clientSecret: String

  var valid: Bool {
    [clientId, clientSecret].allSatisfy {
      !$0.isEmpty && $0.utf8.allSatisfy { (33...126).contains($0) }
    }
  }

  static func message(refused: Bool) -> String {
    refused
      ? t("Cloudflare Access rejected that service token. Check the policy uses the Service Auth action and includes this token.")
      : t("That server sits behind Cloudflare Access. Add a service token below.")
  }
}

/// One Keychain write changes the destination and both credentials together.
/// The former signed-in record decodes unchanged.
struct Endpoint: Codable, Equatable {
  struct Look: Codable, Equatable {
    let name: String
    let avatarCharacter: String
  }
  enum Arrival: Codable, Equatable {
    case registered
    case choosing(String, original: Look? = nil, sent: Look? = nil)
    case dressed(String)

    func belongs(to id: String) -> Bool {
      switch self {
      case .registered: true
      case .choosing(let bot, _, _), .dressed(let bot): bot == id
      }
    }
  }
  let origin: URL
  var choiceOrigin: String?
  var access: Access?
  var token: String?
  var starting: Arrival?

  var credential: Credential? {
    token.map { Credential(origin: origin, token: $0, access: access) }
  }

  func request(_ path: String, body: Data, space: String? = nil) -> URLRequest {
    var request = post(origin, path, body: body, token: token, space: space)
    if let access {
      request.setValue(access.clientId, forHTTPHeaderField: "CF-Access-Client-Id")
      request.setValue(access.clientSecret, forHTTPHeaderField: "CF-Access-Client-Secret")
    }
    return request
  }

  func probe() async throws {
    let request = Endpoint(origin: origin, access: access).request("rpc/health", body: Data(#"{"json":{}}"#.utf8))
    struct Health: Decodable {
      struct Result: Decodable { let ok: Bool }
      let json: Result
      enum CodingKeys: String, CodingKey { case json, error }
      init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        guard try !values.contains(.error) || values.decodeNil(forKey: .error) else { throw Failure.server }
        json = try values.decode(Result.self, forKey: .json)
      }
    }
    let data = try await HTTP.health(request)
    guard (try? JSONDecoder().decode(Health.self, from: data).json.ok) == true else { throw Failure.server }
  }
}

extension Credential {
  func request(_ path: String, body: Data, space: String? = nil) -> URLRequest {
    Endpoint(origin: origin, access: access, token: token).request(path, body: body, space: space)
  }
}
