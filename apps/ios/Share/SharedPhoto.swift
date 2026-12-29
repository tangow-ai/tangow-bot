import SwiftUI
import UniformTypeIdentifiers

#if !SHARE_EXTENSION
  @testable import Tangow
#endif

final class ShareFiles {
  private(set) var directory: URL?
  func create() throws -> URL {
    if let directory { return directory }
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
    directory = url
    return url
  }

  func clean() {
    guard let directory, directory.path.hasPrefix("/"), directory.path != "/" else { return }
    try? FileManager.default.removeItem(at: directory)
    self.directory = nil
  }

  deinit { clean() }
}

struct SharedPhoto: Identifiable {
  let id = UUID()
  var name: String
  var error: String?
  var file: File?

  struct File {
    let url: URL
    let name, type: String
    let preview: UIImage

    func body(for target: ShareTarget) async throws -> Data {
      let fields = try JSONSerialization.data(withJSONObject: [
        target.group ? "groupId" : "botId": target.destination,
        "name": name, "mimeType": type,
      ])
      let prefix = String(decoding: fields.dropLast(), as: UTF8.self)
      let read = Read(
        path: "rpc/artifacts/create", body: #"{"json":\#(prefix),"contentBase64":""}}"#)
      return try await read.bodyData(Data(contentsOf: url, options: .alwaysMapped))
    }
  }

  mutating func store(_ photo: Selection, in directory: URL) async throws {
    try Task.checkCancellation()
    guard photo.photo else {
      error = t("{name} (unsupported type)", ["name": name])
      return
    }
    guard photo.bytes.count <= AttachmentLimits.bytes else {
      error = t("{name} (over 10 MiB)", ["name": name])
      return
    }
    guard let preview = await photo.preview() else { throw Failure.server }
    try Task.checkCancellation()
    let url = directory.appendingPathComponent(id.uuidString)
    try photo.bytes.write(to: url)
    file = File(url: url, name: name, type: photo.type, preview: preview)
  }
}

extension ShareModel {
  func prepare(_ items: [NSExtensionItem]) async {
    preparing = true
    defer { preparing = false }
    link = await ShareViewController.link(in: items)
    var words: [String] = []
    func append(_ value: String) {
      let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty && !words.contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed }) {
        words.append(value)
      }
    }
    var pending: [(UUID, NSItemProvider)] = []
    for item in items {
      let providers = item.attachments ?? []
      let hasLink = link != nil && providers.contains { $0.has(.url) && !$0.has(.fileURL) }
      let hasPhoto = providers.contains { $0.has(.image) }
      for provider in providers {
        guard !Task.isCancelled else { return }
        if provider.has(.image) {
          let name = provider.suggestedName ?? "photo-\(pending.count + 1).jpg"
          let photo = SharedPhoto(name: name)
          photos.append(photo)
          pending.append((photo.id, provider))
        } else if provider.has(.fileURL) || provider.has(.commaSeparatedText) || provider.has(.vCard) {
          refuse(provider)
        } else if provider.has(.plainText), let string = await provider.plainText() {
          append(string)
        } else if !(hasLink && (provider.has(.url) || !provider.has(.content))) {
          refuse(provider)
        }
      }
      if let caption = item.attributedContentText?.string,
        !hasLink || hasPhoto || (item.attributedTitle != nil && item.attributedTitle?.string != caption) {
        append(caption)
      }
    }
    text = words.filter { !$0.isEmpty }.joined(separator: "\n\n")
    unsupported =
      photos.isEmpty && link == nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    for (id, provider) in pending {
      guard !Task.isCancelled else { return }
      guard let initial = photos.first(where: { $0.id == id }) else { continue }
      let task = Task {
        var photo = initial
        do {
          let selection = try await provider.photo(removeLocation: true)
          try Task.checkCancellation()
          if provider.suggestedName != nil { photo.name = selection.name }
          try await photo.store(selection, in: files.create())
        } catch {
          photo.error = photo.name + " (" + t("Could not load") + ")"
        }
        return photo
      }
      loading = (id, task)
      let photo = await task.value
      loading = nil
      if let index = photos.firstIndex(where: { $0.id == id }) { photos[index] = photo }
    }
  }

  private func refuse(_ provider: NSItemProvider) {
    let name = provider.suggestedName ?? t("File")
    photos.append(SharedPhoto(name: name, error: t("{name} (unsupported type)", ["name": name])))
  }
}

private extension NSItemProvider {
  func has(_ type: UTType) -> Bool { hasItemConformingToTypeIdentifier(type.identifier) }

  func plainText() async -> String? {
    let value = try? await loadItem(forTypeIdentifier: UTType.plainText.identifier)
    if let data = value as? Data {
      return String(data: data, encoding: has(.utf16PlainText) && !has(.utf8PlainText) ? .utf16 : .utf8)
    }
    return value as? String ?? (value as? NSAttributedString)?.string
  }
}
