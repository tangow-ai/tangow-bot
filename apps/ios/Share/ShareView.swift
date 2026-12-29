import SwiftUI

#if !SHARE_EXTENSION
  @testable import Tangow
#endif

struct ShareView: View {
  @StateObject var model: ShareModel
  let onCancel: () -> Void
  let onDone: () -> Void
  @State private var reload = 0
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
          Button(t("Cancel")) {
            model.cancel()
            onCancel()
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          if model.task != nil {
            ProgressView()
          } else {
            Button(t("Send")) {
              model.submit {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                onDone()
              }
            }
            .fontWeight(.semibold)
            .disabled(!model.canSend)
          }
        }
      }
      .navigationBarTitleDisplayMode(.inline)
    }
    .tint(Tokens.primary)
    .task(id: reload) { await model.load() }
    .onDisappear { model.cancel() }
  }

  private var recipient: some View {
    Card {
      NavigationLink {
        TargetPicker(targets: model.targets, selection: $model.target)
      } label: {
        ToRow(target: model.target)
      }
    }
    .disabled(model.task != nil)
  }

  @ViewBuilder private var content: some View {
    switch model.phase {
    case .loading:
      ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
    case .signedOut:
      Notice(text: Text(t("Sign in to Tangow")))
    case .failed(let message):
      Notice(text: Text(message))
      Button(t("Retry")) { reload += 1 }
    case .ready:
      if model.targets.isEmpty {
        Notice(text: Text(t("No chats yet")))
      } else {
        recipient
      }
      Card {
        VStack(alignment: .leading, spacing: 12) {
          TextField(t("Message…"), text: $model.note, axis: .vertical)
            .lineLimit(3...8)
            .disabled(model.task != nil)
            .focused($noteFocused)
            .onAppear { noteFocused = true }
            .foregroundStyle(Tokens.foreground)
          if !model.text.isEmpty {
            Text(verbatim: String(model.text.prefix(512))).lineLimit(4)
              .font(.subheadline).foregroundStyle(Tokens.mutedForeground)
          }
          if let link = model.link { LinkTile(link: link) }
          if !model.photos.isEmpty {
            ScrollView(.horizontal) {
              HStack(spacing: 12) {
                ForEach(model.photos) { photo in
                  AttachmentTile(name: photo.name, preview: photo.file?.preview,
                    loading: photo.file == nil && photo.error == nil) {
                    model.photos.removeAll { $0.id == photo.id }
                    model.sendError = nil
                  }
                }
              }.padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 6)
            }.scrollIndicators(.hidden).disabled(model.task != nil)
          }
          if model.photos.count > AttachmentLimits.count {
            Text(t("{name} (max {count} attachments)", [
              "name": model.photos[AttachmentLimits.count].name, "count": AttachmentLimits.count,
            ])).font(.footnote).foregroundStyle(Tokens.destructive)
          }
          ForEach(model.photos) { photo in
            if let error = photo.error {
              Text(error).font(.footnote).foregroundStyle(Tokens.destructive)
            }
          }
          if model.unsupported {
            Text(t("unsupported type")).foregroundStyle(Tokens.destructive)
          } else if model.preparing && model.photos.isEmpty {
            ProgressView()
          }
        }
        .padding(16)
      }
      if let error = model.sendError {
        Text(error).font(.footnote).foregroundStyle(Tokens.destructive)
          .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
      }
    }
  }
}

/// "To" and the chosen target, or nothing chosen yet.
private struct ToRow: View {
  let target: ShareTarget?

  var body: some View {
    HStack(spacing: 12) {
      Text(t("To")).foregroundStyle(Tokens.mutedForeground)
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
                    .foregroundStyle(Tokens.primary)
                }
              }
              .padding(.horizontal, 16)
              .frame(minHeight: 56)
              .contentShape(Rectangle())
            }
            .accessibilityAddTraits(target.id == selection?.id ? .isSelected : [])
            .buttonStyle(PressedRow())
          }
        }
      }
      .padding(16)
    }
    .background(Tokens.background.ignoresSafeArea())
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(t("Search")))
    .navigationTitle(Text(t("To")))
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
        .background(
          Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.thumbRadius, style: .continuous))
      VStack(alignment: .leading, spacing: 2) {
        Text(link.title ?? link.url.absoluteString).font(.subheadline.weight(.semibold))
          .foregroundStyle(Tokens.foreground).lineLimit(2)
        Text(link.url.host() ?? "").font(.footnote).foregroundStyle(Tokens.mutedForeground)
          .lineLimit(1)
      }
      Spacer(minLength: 0)
    }
    .padding(8)
    .background(
      Tokens.well, in: RoundedRectangle(cornerRadius: Tokens.linkRadius, style: .continuous))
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
      .background(
        Tokens.card, in: RoundedRectangle(cornerRadius: Tokens.cardRadius, style: .continuous)
      )
      .clipShape(RoundedRectangle(cornerRadius: Tokens.cardRadius, style: .continuous))
  }
}

private struct PressedRow: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.background(configuration.isPressed ? Tokens.pressed : .clear)
  }
}
