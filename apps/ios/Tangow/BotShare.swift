import SwiftUI

struct BotAccess: Decodable {
  let shared, canShareAsPrimary: Bool
  static let privateBot = BotAccess(shared: false, canShareAsPrimary: false)
}

struct BotSharing: Decodable {
  let access: BotAccess
  let visibility, snapshot: String
  let keys, userIds: [String]
}

private struct UnknownSharing: Error {}

extension BotModel {
  func sharingChanged(_ access: BotAccess) {
    drafts.version += 1
    profile?.access = access
    memoryVersion += 1
    Task { await session.refresh(again: true) }
  }

  func changeSharing(_ shown: BotSharing, _ fields: [String: String]) async throws -> BotSharing {
    guard !locked else { throw CancellationError() }
    // Stopping applies to every audience, including a retry after the privacy write committed.
    let stop = fields["stop"] == "true"
    if !stop {
      let current: BotSharing = try await rpc("bots/sharing")
      guard current.snapshot == shown.snapshot, !locked else { return current }
    }
    var args = fields
    args["sharing"] = shown.snapshot
    do { return try await rpc("bots/share", args) } catch let refusal as Failure {
      if case .rejected = refusal { throw refusal }
      if case .server = refusal, stop { throw refusal }
    } catch {}
    guard let latest: BotSharing = try? await rpc("bots/sharing") else { throw UnknownSharing() }
    guard stop ? latest.visibility == "private" : latest.snapshot != shown.snapshot
    else { throw Failure.rejected(t("Could not save")) }
    return latest
  }
}

struct BotShare: View {
  struct PersonPhoto: View {
    let person: Person
    var body: some View {
      Group {
        if let photo = person.photo {
          Image(uiImage: photo).resizable().scaledToFill()
        } else {
          Text(person.initials).font(.caption).lineLimit(1).minimumScaleFactor(0.6)
            .frame(width: 28, height: 28).background(Tokens.background, in: Circle())
        }
      }.frame(width: 28, height: 28).clipShape(Circle()).accessibilityHidden(true)
    }
  }

  struct Person {
    let userId, name: String
    let photo: UIImage?
    var initials: String {
      let letters = name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first)
      return letters.isEmpty ? "?" : String(letters).uppercased()
    }
  }

  nonisolated static func members(_ raw: String, excluding viewer: String) throws -> [Person] {
    struct Member: Decodable {
      let userId, name: String
      let image: String?
    }
    struct Members: Decodable { let members: [Member] }
    struct Reply: Decodable { let json: Members }
    return try JSONDecoder().decode(Reply.self, from: Data(raw.utf8)).json.members.compactMap {
      guard $0.userId != viewer else { return nil }
      return Person(userId: $0.userId, name: $0.name, photo: $0.image.flatMap(AccountState.decode))
    }
  }
  struct Viewer: Decodable { let userId: String; let primaryBotId: String? }
  struct Named: Decodable, Identifiable {
    let id, name: String
    let value: String?
  }
  struct Spaces: Decodable { let spaces: [Named] }
  let page: BotModel
  @Environment(\.dynamicTypeSize) private var size
  @State private var sharing: BotSharing?
  @State private var people: [Person] = []
  @State private var apps: [Named] = []
  @State private var space = ""
  @State private var error: String?
  @State private var busy = false
  @State private var retryStop = false
  @State private var attempt = 0
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      Form {
        if busy {
          ProgressView(t("Saving…"))
        } else if let sharing, page.isPrimary {
          Button(t("Stop sharing")) { save(sharing, ["stop": "true"]) }
        } else if let sharing {
          Section {
            toggle(t("Everyone in {space}", ["space": space]), sharing.visibility == "space", [:])
          }
          if sharing.visibility != "space" {
            Section {
              ForEach(people, id: \.userId) { person in
                HStack {
                  PersonPhoto(person: person)
                  toggle(
                    person.name, sharing.userIds.contains(person.userId), ["person": person.userId])
                }
              }
            }
          }
          if sharing.visibility != "private" {
            BotSkills(page: page, sharing: sharing, changed: { self.sharing = $0 }).id(
              sharing.snapshot)
            if !apps.isEmpty {
              Section(t("Apps this bot can use")) {
                ForEach(apps) { app in
                  if let value = app.value {
                    toggle(app.name, sharing.keys.contains(app.id), ["app": value])
                  }
                }
              }
            }
            Text(t("Everyone who uses this bot can see its files and browser sign-ins."))
              .foregroundStyle(.secondary)
          }
        } else if error == nil {
          ProgressView()
        }
        if let error {
          SettingsError(message: error)
          Button(t("Retry")) {
            if retryStop, let sharing { save(sharing, ["stop": "true"]) }
            else { attempt += 1 }
          }.tint(Tokens.primary)
        }
      }.disabled(busy || page.locked).navigationTitle(
        t("Share {name}", ["name": page.value("name")])
      )
      .navigationBarTitleDisplayMode(size.isAccessibilitySize ? .inline : .automatic)
      .tint(Tokens.primary)
      .toolbar { Button(t("Done")) { dismiss() } }
      .task(id: attempt) { await load() }
    }
  }

  func toggle(_ name: String, _ on: Bool, _ args: [String: String]) -> some View {
    Toggle(
      name,
      isOn: Binding(
        get: { on },
        set: { enabled in
          guard let sharing else { return }
          var fields = args
          fields["enabled"] = String(enabled)
          save(sharing, fields)
        }))
  }

  func save(_ shown: BotSharing, _ fields: [String: String]) {
    guard !busy, !page.locked else { return }
    busy = true
    retryStop = fields["stop"] == "true"
    error = nil
    Task {
      defer { busy = false }
      do {
        let saved = try await page.changeSharing(shown, fields)
        sharing = saved
        page.sharingChanged(saved.access)
        if page.isPrimary && saved.visibility == "private" { dismiss() }
      } catch {
        if error is UnknownSharing { sharing = nil }
        self.error = settingsFailure(error, t("Could not save"))
      }
    }
  }

  func load() async {
    retryStop = false
    error = nil
    do {
      let bot: BotProfile = try await page.rpc("bots/get")
      guard !bot.readOnly else {
        dismiss()
        return
      }
      page.profile = bot
      let viewer: Viewer = try await page.rpc("me")
      page.viewerPrimary = viewer.primaryBotId
      if page.isPrimary {
        let state: BotSharing = try await page.rpc("bots/sharing")
        if state.visibility == "private" {
          page.sharingChanged(state.access)
          dismiss()
        } else { sharing = state }
        return
      }
      let members = try await page.session.ask(
        for: page.chat,
        { try await $0.botRequest("spaces/members", page.id, ["spaceId": bot.spaceId]) },
        then: { _, raw in
          try await Task.detached { try Self.members(raw, excluding: viewer.userId) }.value
        })
      guard page.current else { return }
      people = members
      let state: BotSharing = try await page.rpc("bots/sharing")
      sharing = state
      let spaces: Spaces? = try? await page.rpc("spaces/list")
      space = spaces?.spaces.first { $0.id == bot.spaceId }?.name ?? ""
      let rows: String = try await page.rpc("connections/list")
      let catalog: String = (try? await page.rpc("connections/catalog")) ?? "[]"
      let servers: String = try await page.rpc("mcp/servers/list")
      apps = try await page.rpc(
        "mcp/assignments/list",
        context: ["sharing": state.snapshot, "rows": rows, "catalog": catalog, "servers": servers])
    } catch { self.error = settingsFailure(error, t("Try again.")) }
  }
}
