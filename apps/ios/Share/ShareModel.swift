import CryptoKit
import Intents
import SwiftUI

#if !SHARE_EXTENSION
  @testable import Tangow
#endif

struct ShareTarget: Identifiable {
  let id, name, space, updated: String
  let spaceName, character: String?
  let group: Bool
  let destination: String

  var avatar: UIImage? {
    guard !group else { return nil }
    func portrait(_ name: String) -> UIImage? {
      guard !name.contains("/") else { return nil }
      return UIImage(named: "Portraits/" + name)
    }
    let name = character ?? "scout"
    return portrait(name) ?? portrait("scout")
  }

  static func list(_ data: Data, for credential: Credential) async throws -> [Self] {
    struct Chat: Decodable {
      let id, name, updatedAt: String
      let avatarCharacter: String?
    }
    struct Space: Decodable {
      let id, name: String
      let bots, groups: [Chat]
    }
    struct Result: Decodable {
      struct List: Decodable { let spaces: [Space] }
      let json: List
    }
    let spaces = try JSONDecoder().decode(Result.self, from: data).json.spaces
    // A previous login cannot select a chat, even if the two rosters have identical IDs.
    let key = SymmetricKey(data: Data(credential.token.utf8))
    return spaces.flatMap { space in
      func target(_ chat: Chat, group: Bool) -> Self {
        let address = [
          credential.origin.absoluteString, space.id, group ? "group" : "bot", chat.id,
        ]
        let digest = HMAC<SHA256>.authenticationCode(
          for: Data(address.joined(separator: "\0").utf8), using: key)
        return Self(
          id: Data(digest).base64EncodedString(), name: chat.name, space: space.id,
          updated: chat.updatedAt, spaceName: spaces.count > 1 ? space.name : nil,
          character: chat.avatarCharacter, group: group, destination: chat.id)
      }
      return space.bots.map { target($0, group: false) }
        + space.groups.map { target($0, group: true) }
    }.sorted { $0.updated > $1.updated }
  }
}

@MainActor final class ShareModel: ObservableObject {
  enum Phase {
    case loading, signedOut, ready
    case failed(String)
  }
  @Published var link: SharedLink?
  @Published var text = ""
  @Published var unsupported = false
  @Published var photos: [SharedPhoto] = []
  @Published var preparing = false
  var preparation: Task<Void, Never>?
  let files = ShareFiles()
  private var uploads: [String: [UUID: String]] = [:]

  var canSend: Bool {
    !preparing && target != nil && photos.count <= AttachmentLimits.count
      && photos.allSatisfy { $0.file != nil }
      && (!photos.isEmpty || link != nil || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
  }
  let suggested: String?
  @Published var phase = Phase.loading
  @Published var targets: [ShareTarget] = []
  @Published var target: ShareTarget?
  @Published var note = ""
  @Published private(set) var locked = false
  var editingDisabled: Bool { locked || task != nil }
  var loading: (id: UUID, task: Task<SharedPhoto, Never>)?

  func removePhoto(_ id: UUID) {
    guard !editingDisabled else { return }
    guard let index = photos.firstIndex(where: { $0.id == id }) else { return }
    if let url = photos.remove(at: index).file?.url, url.path.hasPrefix("/"), url.deletingLastPathComponent().path == files.directory?.path {
      try? FileManager.default.removeItem(at: url)
    }
    if loading?.id == id { loading?.task.cancel() }
    sendError = nil
  }

  private var sending = false
  @Published var sendError: String?
  @Published var task: Task<Void, Never>?
  private let store: Vault
  private let transport: (URLRequest) async throws -> Data
  private var session: Credential?
  private var nonces: [[String]: String] = [:]
  var donate: (INInteraction) async throws -> Void = { try await $0.donate() }
  var remove: (String) async throws -> Void = { try await INInteraction.delete(with: [$0]) }
  private let last = "lastShareTarget"

  init(
    link: SharedLink?, suggested: String?,
    store: Vault = Vault(service: Bundle.main.infoDictionary!["sessionService"] as! String),
    transport: @escaping (URLRequest) async throws -> Data = {
      try await HTTP.send($0, distinguishRefusal: true)
    }
  ) {
    self.link = link
    self.suggested = suggested
    self.store = store
    self.transport = transport
  }

  func submit(done: @escaping () -> Void) {
    guard task == nil else { return }
    task = Task {
      defer { task = nil }
      guard await send(), !Task.isCancelled else { return }
      await suggest()
      if !Task.isCancelled { done() }
    }
  }

  func cancel() {
    loading?.task.cancel()
    preparation?.cancel()
    task?.cancel()
    files.clean()
  }

  private func current() throws -> Credential {
    guard let credential = try store.load(), session == nil || credential == session else {
      throw Failure.unauthorized
    }
    return credential
  }

  func load() async {
    phase = .loading
    do {
      let credential = try current()
      session = credential
      let request = credential.request("rpc/spaces/list", body: Data(#"{"json":{}}"#.utf8))
      let rows = try await ShareTarget.list(transport(request), for: credential)
      try Task.checkCancellation()
      _ = try current()
      targets = rows
      let previous = UserDefaults.standard.string(forKey: last)
      target = rows.first { $0.id == (suggested ?? previous) }
      phase = .ready
    } catch Failure.unauthorized {
      phase = .signedOut
    } catch let refusal as AccessRefusal {
      phase = .failed(refusal.message)
    } catch Failure.rejected(let reason) {
      phase = .failed(reason.isEmpty ? t("Could not load") : reason)
    } catch { phase = .failed(t("Could not load")) }
  }

  func send() async -> Bool {
    guard canSend, let target, !sending, !Task.isCancelled else { return false }
    sending = true
    sendError = nil
    defer { sending = false }
    let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
    var parts = [trimmed, text].filter { !$0.isEmpty }
    if let url = link?.url.absoluteString, !text.includesLink(url) { parts.append(url) }
    let message = parts.joined(separator: "\n\n")
    let key = [target.id, message] + photos.map { $0.id.uuidString }
    let nonce = nonces[key] ?? UUID().uuidString
    nonces[key] = nonce
    var submitting = false
    do {
      var ids: [String] = []
      for photo in photos {
        if let id = uploads[target.id]?[photo.id] {
          ids.append(id)
        } else {
          let id = try await upload(photo, to: target)
          uploads[target.id, default: [:]][photo.id] = id
          ids.append(id)
        }
      }
      try Task.checkCancellation()
      var payload: [String: Any] = [
        target.group ? "groupId" : "botId": target.destination,
        "clientNonce": nonce, "text": message,
      ]
      if !ids.isEmpty { payload["artifactIds"] = ids }
      let body = try JSONSerialization.data(withJSONObject: ["json": payload])
      let request = try current().request("rpc/threads/send", body: body, space: target.space)
      struct Reply: Decodable {
        struct Receipt: Decodable { let seq: Int }
        let json: Receipt
      }
      submitting = true
      _ = try JSONDecoder().decode(Reply.self, from: await transport(request))
      files.clean()
      return true
    } catch Failure.unauthorized {
      phase = .signedOut
      self.target = nil
    } catch let refusal as AccessRefusal {
      sendError = refusal.message
    } catch Failure.rejected(let reason) {
      sendError = reason.isEmpty ? t("Not sent") : reason
    } catch Failure.storage {
      sendError = t("Could not load")
    } catch let error as URLError
      where [
        .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost,
        .dnsLookupFailed, .secureConnectionFailed, .appTransportSecurityRequiresSecureConnection,
        .serverCertificateHasBadDate, .serverCertificateUntrusted, .serverCertificateHasUnknownRoot,
        .serverCertificateNotYetValid, .clientCertificateRejected, .clientCertificateRequired,
      ].contains(error.code)
    {
      sendError = t("Could not reach that server")
    } catch is CancellationError {
      return false
    } catch {
      if submitting { locked = true }
      sendError = submitting ? t("The message may have been sent.") : t("Not sent")
    }
    return false
  }

  private func upload(_ photo: SharedPhoto, to target: ShareTarget) async throws -> String {
    guard let file = photo.file else { throw Failure.server }
    let body = try await file.body(for: target)
    try Task.checkCancellation()
    let request = try current().request("rpc/artifacts/create", body: body, space: target.space)
    struct Reply: Decodable {
      struct Artifact: Decodable { let id: String }
      let json: Artifact
    }
    return try JSONDecoder().decode(Reply.self, from: await transport(request)).json.id
  }

  private func suggest() async {
    guard let target, (try? current()) != nil else { return }
    UserDefaults.standard.set(target.id, forKey: last)
    let person = INPerson(
      personHandle: INPersonHandle(value: target.id, type: .unknown), nameComponents: nil,
      displayName: target.name, image: target.avatar?.pngData().map { INImage(imageData: $0) },
      contactIdentifier: nil, customIdentifier: target.id)
    let intent = INSendMessageIntent(
      recipients: target.group ? nil : [person], outgoingMessageType: .outgoingMessageText,
      content: nil,
      speakableGroupName: target.group ? INSpeakableString(spokenPhrase: target.name) : nil,
      conversationIdentifier: target.id, serviceName: nil, sender: nil, attachments: nil)
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .outgoing
    try? await donate(interaction)
    if (try? current()) == nil { try? await remove(interaction.identifier) }
  }
}

private extension String {
  func includesLink(_ url: String) -> Bool {
    guard contains(url), let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    else { return false }
    return detector.matches(in: self, range: NSRange(startIndex..., in: self))
      .contains { $0.url?.absoluteString == url }
  }
}
