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

  mutating func prepare(_ provider: NSItemProvider, in directory: URL) async throws {
    let photo = try await provider.photo(removeLocation: true)
    try Task.checkCancellation()
    name = photo.name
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
    var pending: [(UUID, NSItemProvider)] = []
    for item in items {
      var hasLink = false
      for provider in item.attachments ?? [] {
        guard !Task.isCancelled else { return }
        func offers(_ type: UTType) -> Bool {
          provider.hasItemConformingToTypeIdentifier(type.identifier)
        }
        if offers(.image) {
          let photo = SharedPhoto(name: provider.photoName)
          photos.append(photo)
          pending.append((photo.id, provider))
        } else if offers(.url), !offers(.fileURL), link != nil {
          hasLink = true
        } else if offers(.plainText), !offers(.fileURL), !offers(.commaSeparatedText),
          !offers(.vCard),
          let string = await withCheckedContinuation({ continuation in
            provider.loadObject(ofClass: NSString.self) { value, _ in
              continuation.resume(returning: value as? String)
            }
          })
        {
          if !words.contains(string) { words.append(string) }
        } else {
          let name = provider.suggestedName ?? t("File")
          photos.append(
            SharedPhoto(name: name, error: t("{name} (unsupported type)", ["name": name])))
        }
      }
      if !hasLink, let caption = item.attributedContentText?.string, !words.contains(caption) {
        words.append(caption)
      }
    }
    text = words.filter { !$0.isEmpty }.joined(separator: "\n\n")
    unsupported =
      photos.isEmpty && link == nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    for (id, provider) in pending {
      guard !Task.isCancelled else { return }
      guard var photo = photos.first(where: { $0.id == id }) else { continue }
      do {
        try await photo.prepare(provider, in: files.create())
      } catch {
        photo.error = photo.name + " (" + t("Could not load") + ")"
      }
      if let index = photos.firstIndex(where: { $0.id == id }) { photos[index] = photo }
    }
  }
}
