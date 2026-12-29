import Intents
import SwiftUI
import UIKit

@MainActor
final class ShareModel: ObservableObject {
  enum Phase {
    case loading
    case signedOut
    case ready(SharedContent)
    case failed(Error)
  }

  let items: [NSExtensionItem]
  /// The target id of the share sheet suggestion the person tapped, if any.
  let suggested: String?
  @Published var phase = Phase.loading
  @Published var targets: [ShareTarget] = []
  @Published var target: ShareTarget?
  @Published var note = ""
  @Published var sending = false
  @Published var sendError: String?

  private var client: ShareClient?
  private var uploadTarget: ShareTarget?
  private var artifactIds: [String] = []
  // After an ambiguous send, retry the same draft. The server replays by conversation and nonce.
  @Published private(set) var pendingNonce: String?
  /// The extension's own memory of where the last message went; empty before the first share.
  private static let lastTargetKey = "lastShareTarget"

  init(items: [NSExtensionItem], suggested: String?) {
    self.items = items
    self.suggested = suggested
  }

  func load() async {
    phase = .loading
    guard let session = try? ExtensionSession.load() else {
      phase = .signedOut
      return
    }
    let client = ShareClient(session: session)
    self.client = client
    do {
      let content = try await SharedContent.load(items)
      targets = try await client.targets()
      let last = UserDefaults.standard.string(forKey: Self.lastTargetKey)
      target = targets.first { $0.id == suggested } ?? targets.first { $0.id == last }
      phase = .ready(content)
    } catch {
      phase = .failed(error)
    }
  }

  func send() async -> Bool {
    guard case .ready(let content) = phase, let client, let target, !sending else { return false }
    sending = true
    sendError = nil
    if uploadTarget != target {
      artifactIds = []
      uploadTarget = target
    }
    var attemptedNonce: String?
    do {
      while artifactIds.count < content.photos.count {
        let index = artifactIds.count
        let id = try await client.upload(content.photos[index], number: index + 1, to: target)
        artifactIds.append(id)
      }
      let nonce = pendingNonce ?? UUID().uuidString
      attemptedNonce = nonce
      try await client.send(content.message(note: note), artifactIds: artifactIds, nonce: nonce, to: target)
      UserDefaults.standard.set(target.id, forKey: Self.lastTargetKey)
      await Self.donate(target)
      return true
    } catch {
      if let nonce = attemptedNonce, (error as? ShareError)?.refused != true {
        pendingNonce = nonce
      }
      sending = false
      sendError = pendingNonce == nil ? error.localizedDescription
        : String(localized: "Couldn’t confirm delivery. Tap Send to retry.")
      return false
    }
  }

  /// Tells iOS the conversation was used, so the share sheet suggests it next time. The
  /// conversation id is the target id the extension reads back when a suggestion is tapped.
  private static func donate(_ target: ShareTarget) async {
    let group = target.kind == .group
    let image = target.avatar?.pngData()
    let bot = INPerson(
      personHandle: INPersonHandle(value: target.targetId, type: .unknown), nameComponents: nil,
      displayName: target.name, image: image.map { INImage(imageData: $0) },
      contactIdentifier: nil, customIdentifier: target.targetId)
    let intent = INSendMessageIntent(
      recipients: group ? nil : [bot], outgoingMessageType: .outgoingMessageText, content: nil,
      speakableGroupName: group ? INSpeakableString(spokenPhrase: target.name) : nil,
      conversationIdentifier: target.id, serviceName: nil, sender: nil, attachments: nil)
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .outgoing
    try? await interaction.donate()
  }
}

struct ShareView: View {
  @StateObject var model: ShareModel
  let onCancel: () -> Void
  let onDone: () -> Void
  @FocusState private var noteFocused: Bool

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 16) {
          content
        }
        .padding(16)
      }
      .background(Tokens.background.ignoresSafeArea())
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", action: onCancel).disabled(model.sending)
        }
        ToolbarItem(placement: .confirmationAction) {
          if model.sending {
            ProgressView()
          } else {
            Button("Send") {
              Task {
                if await model.send() {
                  UINotificationFeedbackGenerator().notificationOccurred(.success)
                  onDone()
                }
              }
            }
            .fontWeight(.semibold)
            .disabled(model.target == nil)
          }
        }
      }
      .navigationBarTitleDisplayMode(.inline)
    }
    .interactiveDismissDisabled(model.sending)
    .tint(Tokens.foreground)
    .task { await model.load() }
  }

  @ViewBuilder private var content: some View {
    switch model.phase {
    case .loading:
      ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
    case .signedOut:
      Notice(text: Text("Sign in to Tangow"))
    case .failed(let error):
      Notice(text: Text(error.localizedDescription))
      if (error as? ShareError)?.canRetry != false {
        Button("Try again") { Task { await model.load() } }
          .controlSize(.large).buttonStyle(.bordered)
      }
    case .ready(let content):
      if let error = model.sendError {
        Text(error).font(.footnote).foregroundStyle(Tokens.destructive)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      Group {
        Card {
          NavigationLink {
            TargetPicker(targets: model.targets, selection: $model.target)
          } label: {
            ToRow(target: model.target)
          }
        }
        Card {
          VStack(alignment: .leading, spacing: 12) {
            TextField("Message…", text: $model.note, axis: .vertical)
              .lineLimit(3...8)
              .focused($noteFocused)
              .onAppear { noteFocused = true }
              .foregroundStyle(Tokens.foreground)
            if !content.photos.isEmpty {
              ScrollView(.horizontal, showsIndicators: false) {
                HStack {
                  ForEach(content.photos.indices, id: \.self) { index in
                    Image(uiImage: content.photos[index].thumbnail)
                      .resizable().scaledToFill()
                      .frame(width: Tokens.photoSize, height: Tokens.photoSize)
                      .clipShape(RoundedRectangle(cornerRadius: Tokens.cardRadius))
                  }
                }
              }
            }
            if !content.text.isEmpty {
              Text(content.text).font(.subheadline).foregroundStyle(Tokens.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
            }
            if let link = content.link { LinkTile(link: link) }
          }
          .padding(16)
        }
      }
      .disabled(model.sending || model.pendingNonce != nil)
    }
  }
}

/// "To" and the chosen target, or nothing chosen yet.
private struct ToRow: View {
  let target: ShareTarget?

  var body: some View {
    HStack(spacing: 12) {
      Text("To").foregroundStyle(Tokens.mutedForeground)
      if let target {
        TargetAvatar(target: target, size: 28)
        TargetName(target: target)
      }
      Spacer(minLength: 0)
      Image(systemName: "chevron.right").font(.footnote.weight(.semibold))
        .foregroundStyle(Tokens.foregroundSubtle)
    }
    .padding(.horizontal, 16)
    .frame(minHeight: 56)
    .contentShape(Rectangle())
  }
}

private struct TargetPicker: View {
  let targets: [ShareTarget]
  @Binding var selection: ShareTarget?
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""

  private var shown: [ShareTarget] {
    query.isEmpty ? targets : targets.filter { $0.name.localizedCaseInsensitiveContains(query) }
  }

  var body: some View {
    ScrollView {
      Card {
        LazyVStack(spacing: 0) {
          ForEach(Array(shown.enumerated()), id: \.element.id) { index, target in
            if index > 0 { Divider().overlay(Tokens.border).padding(.leading, 60) }
            Button {
              selection = target
              dismiss()
            } label: {
              HStack(spacing: 12) {
                TargetAvatar(target: target, size: 32)
                TargetName(target: target)
                Spacer(minLength: 0)
                if target.id == selection?.id {
                  Image(systemName: "checkmark").fontWeight(.semibold)
                    .foregroundStyle(Tokens.foreground)
                }
              }
              .padding(.horizontal, 16)
              .frame(minHeight: 56)
              .contentShape(Rectangle())
            }
            .buttonStyle(PressedRow())
          }
        }
      }
      .padding(16)
    }
    .background(Tokens.background.ignoresSafeArea())
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
    .navigationTitle(Text("To"))
    .navigationBarTitleDisplayMode(.inline)
  }
}

/// The target's name, over its space when the person has several.
private struct TargetName: View {
  let target: ShareTarget

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(target.name).foregroundStyle(Tokens.foreground).lineLimit(1)
      if let space = target.spaceName {
        Text(space).font(.footnote).foregroundStyle(Tokens.mutedForeground).lineLimit(1)
      }
    }
  }
}

/// A bot wears its character, as in the app; a group gets a neutral glyph.
private struct TargetAvatar: View {
  let target: ShareTarget
  let size: CGFloat

  var body: some View {
    if let image = target.avatar {
      Image(uiImage: image).resizable().frame(width: size, height: size).clipShape(Circle())
    } else {
      Circle().fill(Tokens.well).frame(width: size, height: size)
        .overlay(
          Image(systemName: "person.2.fill").font(.system(size: size * 0.42))
            .foregroundStyle(Tokens.mutedForeground))
    }
  }
}

private struct LinkTile: View {
  let link: SharedLink

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "link").font(.system(size: 20)).foregroundStyle(Tokens.mutedForeground)
        .frame(width: 56, height: 56)
        .background(Tokens.group, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
      VStack(alignment: .leading, spacing: 2) {
        Text(link.title ?? link.url.absoluteString).font(.subheadline.weight(.semibold))
          .foregroundStyle(Tokens.foreground).lineLimit(2)
        Text(link.url.host() ?? "").font(.footnote).foregroundStyle(Tokens.mutedForeground)
          .lineLimit(1)
      }
      Spacer(minLength: 0)
    }
    .padding(8)
    .background(Tokens.well, in: RoundedRectangle(cornerRadius: Tokens.cardRadius, style: .continuous))
  }
}

private struct Notice: View {
  let text: Text

  var body: some View {
    Card {
      text.foregroundStyle(Tokens.mutedForeground).padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

private struct Card<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    content
      .background(Tokens.group, in: RoundedRectangle(cornerRadius: Tokens.groupRadius, style: .continuous))
      .clipShape(RoundedRectangle(cornerRadius: Tokens.groupRadius, style: .continuous))
  }
}

private struct PressedRow: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.background(configuration.isPressed ? Tokens.accent : .clear)
  }
}

extension Color {
  init(light: UInt32, dark: UInt32) {
    self.init(
      UIColor { traits in
        UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light)
      })
  }
}

extension UIColor {
  convenience init(rgb: UInt32) {
    self.init(
      red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255,
      blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
  }
}

extension ShareTarget {
  /// The bot's character, the neutral one when the server sent none. Groups have none.
  var avatar: UIImage? {
    kind == .bot ? AvatarRenderer.character(character) : nil
  }
}
