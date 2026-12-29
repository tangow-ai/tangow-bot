import SwiftUI
import UniformTypeIdentifiers

struct Selection {
  let name, type: String
  let bytes: Data
  var photo = false

  static func read(_ url: URL) async throws -> Selection {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    return Selection(
      name: url.lastPathComponent,
      type: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "",
      bytes: try Data(contentsOf: url, options: .mappedIfSafe))
  }

  static let formats: [UTType] = [.jpeg, .png, .webP, .gif]
  private static let side = 2048

  private static func thumbnail(_ source: CGImageSource, _ limit: Int) -> UIImage? {
    guard
      let image = CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceShouldCacheImmediately: true,
          kCGImageSourceThumbnailMaxPixelSize: limit,
        ] as CFDictionary), image.dataProvider?.data != nil
    else { return nil }
    return UIImage(cgImage: image)
  }

  func preview() async -> UIImage? {
    guard photo, let source = CGImageSourceCreateWithData(bytes as CFData, nil) else { return nil }
    return Self.thumbnail(source, 192)
  }

  static func camera(_ image: UIImage) throws -> Selection {
    guard let pixels = image.cgImage else { throw Failure.server }
    let image = UIImage(cgImage: pixels, scale: 1, orientation: image.imageOrientation)
    let size = CGSize(width: side, height: side)
    let large = max(pixels.width, pixels.height) > side
    return try jpeg(large ? image.preparingThumbnail(of: size) : image, name: "")
  }

  private static func jpeg(_ image: UIImage?, name: String) throws -> Selection {
    guard let image, let pixels = image.cgImage else { throw Failure.server }
    let hasAlpha = ![.none, .noneSkipFirst, .noneSkipLast].contains(pixels.alphaInfo)
    let upright: UIImage
    if image.imageOrientation == .up, !hasAlpha {
      upright = image
    } else {
      let format = image.imageRendererFormat
      format.scale = 1
      format.opaque = true
      upright = UIGraphicsImageRenderer(size: image.size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(CGRect(origin: .zero, size: image.size))
        image.draw(at: .zero)
      }
    }
    guard let bytes = upright.jpegData(compressionQuality: 0.8) else { throw Failure.server }
    return Selection(name: name, type: "image/jpeg", bytes: bytes, photo: true)
  }

  private static func imageBase(_ name: String) -> String {
    let path = name as NSString
    return UTType(filenameExtension: path.pathExtension)?.conforms(to: .image) == true
      ? path.deletingPathExtension : name
  }

  static func shared(_ item: Any?, name: String) throws -> Selection {
    let filename = imageBase(name) + ".jpg"
    if let image = item as? UIImage {
      let result = try camera(image)
      return Selection(name: filename, type: result.type, bytes: result.bytes, photo: true)
    }
    if let url = item as? URL {
      guard url.isFileURL else { throw Failure.server }
      return try photo(Data(contentsOf: url, options: .alwaysMapped), name: name, removeLocation: true)
    }
    guard let data = item as? Data else { throw Failure.server }
    return try photo(data, name: name, removeLocation: true)
  }

  static func photo(_ bytes: Data, name: String, removeLocation: Bool = false) throws -> Selection {
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let identifier = CGImageSourceGetType(source), let type = UTType(identifier as String),
      let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int
    else { throw Failure.server }
    let base = imageBase(name)
    if !removeLocation, formats.contains(type), type == .gif || max(width, height) <= side,
      let suffix = type == .jpeg ? "jpg" : type.preferredFilenameExtension,
      let mime = type.preferredMIMEType
    {
      return Selection(name: base + "." + suffix, type: mime, bytes: bytes, photo: true)
    }
    return try jpeg(thumbnail(source, side), name: base + ".jpg")
  }
}

extension NSItemProvider {
  private var imageTypes: [UTType] {
    registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .image) }
  }

  var photoName: String {
    suggestedName ?? "image." + (imageTypes.first?.preferredFilenameExtension ?? "jpg")
  }

  func photo(removeLocation: Bool = false) async throws -> Selection {
    let types = imageTypes
    let type =
      types.contains(.gif) ? .gif : types.first(where: Selection.formats.contains) ?? .image
    let name = photoName
    let files = AsyncThrowingStream<Selection, Error> { stream in
      if removeLocation && registeredTypeIdentifiers == [UTType.image.identifier] {
        loadItem(forTypeIdentifier: UTType.image.identifier) { item, _ in
          stream.yield(with: Result { try autoreleasepool { try Selection.shared(item, name: name) } })
          stream.finish()
        }
      } else {
        let load = loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
          stream.yield(with: Result {
            try autoreleasepool {
              guard let url else { throw error ?? Failure.server }
              if types.first == .svg && type == .image {
                let filename = (name as NSString).pathExtension.isEmpty ? name + ".svg" : name
                return Selection(name: filename, type: "image/svg+xml",
                  bytes: try Data(contentsOf: url, options: .mappedIfSafe))
              }
              if removeLocation { return try Selection.shared(url, name: name) }
              return try Selection.photo(Data(contentsOf: url, options: .mappedIfSafe), name: name)
            }
          })
          stream.finish()
        }
        stream.onTermination = { if case .cancelled = $0 { load.cancel() } }
      }
    }
    var iterator = files.makeAsyncIterator()
    guard let photo = try await iterator.next() else { throw CancellationError() }
    try Task.checkCancellation()
    return photo
  }
}

struct AttachmentTile: View {
  let name: String
  let preview: UIImage?
  var loading = false
  let remove: () -> Void
  var body: some View {
    Group {
      if loading {
        ProgressView().frame(width: Tokens.attachmentThumb, height: Tokens.attachmentThumb)
      } else if let preview {
        Image(uiImage: preview).resizable().scaledToFill().frame(
          width: Tokens.attachmentThumb, height: Tokens.attachmentThumb)
      } else {
        Label(name, systemImage: "paperclip").lineLimit(1).font(.subheadline).frame(
          maxWidth: Tokens.attachmentTile
        ).padding(.horizontal, 10).frame(height: Tokens.attachmentThumb).background(
          Tokens.secondary)
      }
    }.clipShape(.rect(cornerRadius: Tokens.banner)).overlay(alignment: .topTrailing) {
      Button(action: remove) {
        Image(systemName: "xmark").font(.system(size: 11)).foregroundStyle(
          Tokens.primaryForeground
        ).frame(width: Tokens.attachmentRemove, height: Tokens.attachmentRemove).background(
          Tokens.primary, in: .circle
        ).frame(
          width: 44, height: 44
        ).contentShape(.rect)
      }.buttonStyle(.plain).accessibilityLabel(t("Remove {name}", ["name": name])).offset(
        x: 17, y: -17)
    }
  }
}
