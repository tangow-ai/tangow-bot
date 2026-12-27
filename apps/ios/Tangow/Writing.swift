import SwiftUI

struct MessageEdit: Equatable, Decodable {
  let id, text: String
  let files: [String]
  let position: Int
}

struct SlashOption: Decodable, Identifiable, Equatable {
  let id, name: String
  let detail, action: String?
}

struct DraftCard: Decodable {
  let site: String
  let title, thumbnail: String?
  let fit: Bool
}

struct LinkChange: Decodable {
  let url: String?
  let delay: Int
  let empty: Bool
}

@MainActor @Observable final class Writing {
  private weak var talk: Conversation?
  private(set) var options = [SlashOption]()
  private(set) var card: DraftCard?
  var skill: String?
  var removed = false
  var action: String?
  @ObservationIgnored private var catalog = #"{"json":[]}"#
  @ObservationIgnored private var caret: Int?
  @ObservationIgnored private var filter: Task<Void, Never>?
  @ObservationIgnored private var scan: Task<Void, Never>?
  @ObservationIgnored private var fetch: Task<Void, Never>?
  @ObservationIgnored private var url: String?

  init(_ talk: Conversation) { self.talk = talk }

  func stock() async {
    guard let talk, let session = talk.session else { return }
    let chat = talk.chat
    guard
      let raw = try? await session.ask(
        for: chat,
        {
          try await $0.botRequest("agentSkills/list", chat.id, [:])
        }, then: { _, raw in raw }), !Task.isCancelled, !talk.gone,
      chat.spaceId == talk.chat.spaceId
    else { return }
    catalog = raw
    read(caret)
  }

  func hide() {
    filter?.cancel()
    options = []
  }

  func read(_ caret: Int?) {
    self.caret = caret
    filter?.cancel()
    options = []
    guard let talk, !talk.gone, skill == nil, talk.draft.hasPrefix("/"), !talk.dictation.on,
      let engine = talk.session?.engine
    else { return }
    let draft = talk.draft
    filter = Task {
      guard !Task.isCancelled,
        let choices = try? await engine.slash(
          catalog, draft, talk.chat.shared == true, caret ?? -1),
        !Task.isCancelled, !talk.dictation.on, draft == talk.draft
      else { return }
      options = choices
    }
  }

  func choose(_ option: SlashOption) {
    guard let talk, options.contains(option), !talk.dictation.on else { return }
    skill = option.action == nil ? option.name : nil
    talk.mentions.clear()
    let words = skill.map { "/\($0) " } ?? ""
    talk.place(words, over: NSRange(0..<talk.draft.utf16.count))
    action = option.action
  }

  func changed(from previous: String) {
    guard let talk else { return }
    let text = talk.draft
    if let skill {
      let token = "/" + skill
      let start = text.prefix(token.count)
      if start.lowercased() != token.lowercased()
        || text.dropFirst(token.count).first?.isWhitespace == false
      {
        self.skill = nil
      }
    }
    filter?.cancel()
    options = []
    scan?.cancel()
    if text.isEmpty {
      removed = false
      cancel()
      return
    }
    guard !talk.gone, let engine = talk.session?.engine else { return }
    let prior = url
    scan = Task {
      guard !Task.isCancelled, let link = try? await engine.linkChange(previous, text, prior ?? ""),
        !Task.isCancelled
      else { return }
      if link.empty { removed = false }
      guard !removed, url != link.url else { return }
      start(link)
    }
  }

  private func start(_ link: LinkChange) {
    fetch?.cancel()
    card = nil
    url = link.url
    guard let url else { return }
    fetch = Task {
      do {
        try await Task.sleep(for: .milliseconds(link.delay))
        await scan?.value
        try Task.checkCancellation()
        guard let talk, let session = talk.session, let thread = talk.context?.threadId else {
          return
        }
        let result = try await session.ask(
          for: talk.chat,
          {
            try await $0.previewRequest(thread, url)
          }, then: { try await $0.previewResult(url, $1) })
        try Task.checkCancellation()
        await scan?.value
        guard !Task.isCancelled, !talk.gone, talk.context?.threadId == thread else { return }
        card = result
      } catch {}
    }
  }

  func remove() {
    removed = true
    cancel()
  }

  func cancel() {
    filter?.cancel()
    scan?.cancel()
    fetch?.cancel()
    url = nil
    card = nil
    options = []
  }
}

struct WritingBanner: View {
  let talk: Conversation
  @State private var image: UIImage?
  @Environment(\.displayScale) private var scale

  var body: some View {
    if let edit = talk.editing {
      let count = max(0, talk.rowCount - edit.position - 1)
      HStack {
        Text(
          count == 1
            ? t("Editing message · 1 message after it will be removed")
            : t(
              "Editing message · {count} messages after it will be removed",
              [
                "count": count.formatted(
                  .number.locale(Language.shared.locale))
              ])
        )
        .font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
        Button {
          talk.editing = nil
        } label: {
          close
        }.accessibilityLabel(t("Cancel edit"))
      }.padding(.leading, 14)
        .background(Tokens.card, in: .rect(cornerRadius: Tokens.banner))
        .overlay { RoundedRectangle(cornerRadius: Tokens.banner).strokeBorder(Tokens.border) }
    }
    if let card = talk.writing.card {
      HStack {
        if let image {
          Image(uiImage: image).resizable().aspectRatio(contentMode: card.fit ? .fit : .fill)
            .frame(width: 44, height: 44).clipped().accessibilityHidden(true)
        }
        VStack(alignment: .leading) {
          Text(card.site).font(.caption).foregroundStyle(Tokens.mutedForeground)
          if let title = card.title { Text(title).font(.footnote).lineLimit(2) }
        }.frame(maxWidth: .infinity, alignment: .leading)
        Button {
          talk.writing.remove()
        } label: {
          close
        }.accessibilityLabel(t("Remove preview")).disabled(talk.dictation.on)
      }.padding(.leading, 14).background(Tokens.card, in: .rect(cornerRadius: Tokens.banner))
        .task(id: card.thumbnail) {
          image = nil
          guard let value = card.thumbnail else { return }
          let edge = 44 * scale
          let decoded = await Task.detached {
            Media.inlineThumbnail(value, edge: edge, fit: card.fit ? .whole : .middle)
          }.value
          if !Task.isCancelled { image = decoded }
        }
    }
  }

  private var close: some View {
    Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(.rect).foregroundStyle(
      Tokens.mutedForeground)
  }
}

struct ChatAccount: View {
  let session: Session
  @State private var profile: SettingsModel.Profile?
  @State private var failed = false
  var body: some View {
    Group {
      if let profile {
        ProfilePage(session: session, profile: profile, account: session.account)
      } else if failed {
        Button(t("Try again.")) { failed = false }
      } else {
        ProgressView().task {
          do {
            profile = try await session.ask(
              { try await $0.setting("me", "", false) }, then: { try await $0.reply("me", $1) })
          } catch { failed = true }
        }
      }
    }.tint(Tokens.primary)
  }
}
