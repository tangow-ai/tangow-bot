import ImageIO
import UIKit
import UniformTypeIdentifiers

struct SharedLink {
  let url: URL
  let title: String?
}

struct SharedContent {
  var photos: [SharedPhoto] = []
  var text = ""
  var link: SharedLink?

  func message(note: String) -> String {
    [note.trimmingCharacters(in: .whitespacesAndNewlines), text, link?.url.absoluteString ?? ""]
      .filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  static func load(_ items: [NSExtensionItem]) async throws -> Self {
    let count = items.flatMap { $0.attachments ?? [] }.filter { $0.has(.image) }.count
    guard count <= PhotoFormat.maxCount else {
      throw ShareError(
        errorDescription: String(localized: "Choose up to \(PhotoFormat.maxCount) photos."), canRetry: false)
    }

    var content = Self()
    var parts: [String] = []
    func append(_ value: String?) {
      guard let text = value?.trimmingCharacters(in: .whitespacesAndNewlines),
        !text.isEmpty, !parts.contains(text)
      else { return }
      parts.append(text)
    }
    let unavailable = ShareError(errorDescription: String(localized: "Couldn’t read this selection."))
    let unsupported = ShareError(errorDescription: unavailable.errorDescription, canRetry: false)
    for item in items {
      let providers = item.attachments ?? []
      let hasLink = providers.contains { $0.has(.url) && !$0.has(.fileURL) && !$0.has(.image) }
      let caption = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines)
      // Safari supplies the page title here. Explicit text arrives as its own representation.
      let title = item.attributedTitle?.string
      if !hasLink || providers.contains(where: { $0.has(.image) }) || (title != nil && title != caption) {
        append(caption)
      }
      for provider in providers {
        try Task.checkCancellation()
        if provider.has(.image) {
          content.photos.append(try await SharedPhoto.load(provider))
          continue
        }
        if provider.has(.fileURL) || provider.has(.movie) || provider.has(.pdf) { throw unsupported }
        if provider.has(.url) {
          guard let url = await provider.webURL(),
            ["http", "https"].contains(url.scheme?.lowercased()), url.host() != nil,
            content.link == nil || content.link?.url == url
          else { throw unavailable }
          content.link = SharedLink(url: url, title: title ?? caption)
          if !provider.has(.plainText) { continue }
        }
        if provider.has(.plainText) {
          guard let text = await provider.plainText() else { throw unavailable }
          append(text)
        } else if provider.has(.text) {
          let value = try? await provider.loadItem(forTypeIdentifier: UTType.text.identifier)
          guard let richText = value as? NSAttributedString else { throw unsupported }
          append(richText.string)
        } else if !hasLink || provider.has(.content) {
          // A web link can carry app-specific metadata alongside the URL.
          throw unsupported
        }
      }
    }
    if let link = content.link {
      let url = link.url.absoluteString
      parts.removeAll { $0 == url }
      if let title = link.title, parts.contains(title) {
        content.link = SharedLink(url: link.url, title: nil)
      }
      if parts.contains(where: { $0.includesLink(url) }) { content.link = nil }
    }
    content.text = parts.joined(separator: "\n\n")
    guard !content.photos.isEmpty || !content.message(note: "").isEmpty else { throw unavailable }
    return content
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

private extension NSItemProvider {
  func has(_ type: UTType) -> Bool { hasItemConformingToTypeIdentifier(type.identifier) }

  func webURL() async -> URL? {
    await withCheckedContinuation { continuation in
      _ = loadObject(ofClass: URL.self) { url, _ in continuation.resume(returning: url) }
    }
  }

  func plainText() async -> String? {
    let value = try? await loadItem(forTypeIdentifier: UTType.plainText.identifier)
    if let data = value as? Data {
      return String(data: data, encoding: has(.utf16PlainText) && !has(.utf8PlainText) ? .utf16 : .utf8)
    }
    return value as? String ?? (value as? NSAttributedString)?.string
  }
}

struct SharedPhoto {
  let jpeg: Data
  let thumbnail: UIImage

  private static let unavailable = ShareError(
    errorDescription: String(localized: "Couldn’t load a photo. Open it in Photos and try again."))

  static func load(_ provider: NSItemProvider) async throws -> Self {
    return try await withCheckedThrowingContinuation { continuation in
      // An in-memory UIImage offered as public.image can have an archived object as its
      // file representation. Ask UIKit for the object in that case.
      let type = UTType.image.identifier
      if provider.registeredTypeIdentifiers == [type] {
        provider.loadItem(forTypeIdentifier: type) { item, _ in
          continuation.resume(with: Result {
            try autoreleasepool {
              if let url = item as? URL { return try Self(file: url) }
              if let data = item as? Data {
                return try Self(source: CGImageSourceCreateWithData(data as CFData, nil))
              }
              guard let image = item as? UIImage else { throw unavailable }
              return try Self(image: image)
            }
          })
        }
        return
      }
      // The file is valid only inside this callback. Release the large image before
      // requesting the next one, even for an iCloud-backed selection.
      provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
        continuation.resume(with: Result {
          try autoreleasepool {
            guard let url else { throw unavailable }
            return try Self(file: url)
          }
        })
      }
    }
  }

  private init(image: UIImage) throws {
    let side = PhotoFormat.maxSide
    guard let scaled = image.preparingThumbnail(of: CGSize(width: side, height: side)),
      let pixels = scaled.cgImage
    else { throw Self.unavailable }
    if scaled.imageOrientation == .up {
      try self.init(pixels: pixels)
      return
    }
    // UIKit thumbnails keep orientation separately from their pixel buffer.
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let oriented = UIImage(cgImage: pixels, scale: 1, orientation: scaled.imageOrientation)
    let renderer = UIGraphicsImageRenderer(size: oriented.size, format: format)
    guard let upright = renderer.image(actions: { _ in oriented.draw(at: .zero) }).cgImage
    else { throw Self.unavailable }
    try self.init(pixels: upright)
  }

  private init(file: URL) throws {
    try self.init(source: CGImageSourceCreateWithURL(file as CFURL, nil))
  }

  private init(source: CGImageSource?) throws {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: PhotoFormat.maxSide,
    ]
    guard let source,
      let pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { throw Self.unavailable }
    try self.init(pixels: pixels)
  }

  private init(pixels: CGImage) throws {
    // Encode only the oriented pixels. Never copy EXIF or GPS from the original.
    let image = UIImage(cgImage: pixels)
    let side = Tokens.photoSize * 3
    guard let data = image.jpegData(compressionQuality: PhotoFormat.quality),
      let preview = image.preparingThumbnail(of: CGSize(width: side, height: side))
    else { throw Self.unavailable }
    guard data.count <= PhotoFormat.maxBytes else {
      throw ShareError(errorDescription: String(localized: "A photo is too large to send."), canRetry: false)
    }
    jpeg = data
    thumbnail = preview
  }
}
