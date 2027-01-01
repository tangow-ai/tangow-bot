import Foundation

/// A bot or group the selection can be sent to.
struct ShareTarget: Identifiable, Hashable {
  enum Kind: String { case bot, group }

  let kind: Kind
  let targetId: String
  let name: String
  /// The bot's character; groups have none.
  let character: String?
  let spaceId: String
  /// Shown only when the person belongs to more than one space.
  let spaceName: String?
  let updatedAt: String

  var id: String { "\(kind.rawValue):\(targetId)" }
}

struct ShareError: LocalizedError {
  let errorDescription: String?
  var refused = false
  var canRetry = true
}

/// The app's oRPC endpoint.
struct ShareClient {
  let session: ExtensionSession

  /// Every active bot and group across the person's spaces, most recent first.
  func targets() async throws -> [ShareTarget] {
    let spaces = try await call("spaces/list", [:]) as Navigation
    let named = spaces.spaces.count > 1
    return spaces.spaces.flatMap { space in
      let label = named ? space.name : nil
      let bots = space.bots.map { bot in
        ShareTarget(
          kind: .bot, targetId: bot.id, name: bot.name, character: bot.avatarCharacter,
          spaceId: space.id, spaceName: label, updatedAt: bot.updatedAt)
      }
      let groups = space.groups.map { group in
        ShareTarget(
          kind: .group, targetId: group.id, name: group.name, character: nil,
          spaceId: space.id, spaceName: label, updatedAt: group.updatedAt)
      }
      return bots + groups
    }
    .sorted { $0.updatedAt > $1.updatedAt }
  }

  func upload(_ photo: SharedPhoto, number: Int, to target: ShareTarget) async throws -> String {
    struct Artifact: Decodable { let id: String }
    let artifact: Artifact = try await call(
      "artifacts/create",
      [
        target.kind == .bot ? "botId" : "groupId": target.targetId,
        "name": "photo-\(number).jpg",
        "mimeType": "image/jpeg",
        "contentBase64": photo.jpeg.base64EncodedString(),
      ], spaceId: target.spaceId)
    return artifact.id
  }

  func send(_ text: String, artifactIds: [String], nonce: String, to target: ShareTarget) async throws {
    struct Receipt: Decodable { let seq: Int }
    let _: Receipt = try await call(
      "threads/send",
      [
        target.kind == .bot ? "botId" : "groupId": target.targetId,
        "clientNonce": nonce,
        "text": text,
        "artifactIds": artifactIds,
      ], spaceId: target.spaceId)
  }

  private struct Navigation: Decodable {
    struct Space: Decodable {
      let id: String
      let name: String
      let bots: [Listed]
      let groups: [Listed]
    }
    let spaces: [Space]
  }

  /// The navigation lists hold active bots and groups only.
  private struct Listed: Decodable {
    let id: String
    let name: String
    let avatarCharacter: String?
    let updatedAt: String
  }

  private struct Envelope<T: Decodable>: Decodable { let json: T }

  private func call<T: Decodable>(
    _ procedure: String, _ input: [String: Any], spaceId: String? = nil
  ) async throws -> T {
    try JSONDecoder().decode(Envelope<T>.self, from: await post(procedure, input, spaceId: spaceId)).json
  }

  /// `spaceId` overrides the app's selected space for a target that lives in another one.
  private func post(_ procedure: String, _ input: [String: Any], spaceId: String? = nil)
    async throws -> Data
  {
    guard let url = URL(string: "\(session.base)/rpc/\(procedure)") else {
      throw ShareError(errorDescription: session.base)
    }
    let request = try session.request(url, input, spaceId: spaceId)
    let (data, response) = try await URLSession.shared.data(for: request, delegate: NoRedirect())
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      throw ShareError(
        errorDescription: message(data) ?? String(localized: "Couldn’t reach Tangow."),
        refused: (400..<500).contains(status))
    }
    return data
  }

  /// oRPC puts a refusal's reason in `json.message`.
  private func message(_ data: Data) -> String? {
    let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    let json = object?["json"] as? [String: Any]
    return json?["message"] as? String
  }
}
