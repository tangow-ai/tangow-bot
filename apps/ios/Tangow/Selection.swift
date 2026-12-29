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

  // ImageIO copies PNG text chunks verbatim even with the XMP exclusion.
  private static func stripPNGText(_ data: NSMutableData) throws {
    var offset = 8
    while offset < data.length {
      guard data.length - offset >= 12 else { throw Failure.server }
      let header = data.subdata(with: NSRange(location: offset, length: 8))
      let size = header.prefix(4).reduce(0) { $0 * 256 + Int($1) } + 12
      guard size <= data.length - offset else { throw Failure.server }
      if ["iTXt", "tEXt", "zTXt"].contains(String(decoding: header.suffix(4), as: UTF8.self)) {
        data.replaceBytes(in: NSRange(location: offset, length: size), withBytes: nil, length: 0)
      } else {
        offset += size
      }
    }
  }

  // Keep animation and transparency. ImageIO has no WebP writer.
  private static func withoutWebPXMP(_ bytes: Data) throws -> Data {
    guard bytes.range(of: Data("XMP ".utf8)) != nil else { return bytes }
    var output = Data(bytes.prefix(12))
    var offset = 12
    while offset < bytes.count {
      guard bytes.count - offset >= 8 else { throw Failure.server }
      let length = bytes[offset + 4..<offset + 8].reversed().reduce(0) { $0 * 256 + Int($1) }
      let end = offset + 8 + length + length % 2
      guard end <= bytes.count else { throw Failure.server }
      if !bytes[offset..<offset + 4].elementsEqual("XMP ".utf8) {
        output.append(bytes[offset..<end])
      }
      offset = end
    }
    guard output.count > 20, output[12..<16].elementsEqual("VP8X".utf8) else {
      throw Failure.server
    }
    output[20] &= ~0x04
    withUnsafeBytes(of: UInt32(output.count - 8).littleEndian) {
      output.replaceSubrange(4..<8, with: $0)
    }
    return output
  }

  private static func withoutGIFXMP(_ bytes: Data) throws -> Data {
    let header = Data([0x21, 0xff, 0x0b]) + Data("XMP DataXMP".utf8)
    var output = bytes
    // Adobe's GIF XMP application extension ends with a magic trailer and block terminator.
    let trailer = Data([1]) + Data((UInt8.min...UInt8.max).reversed()) + Data([0])
    while let start = output.range(of: header) {
      guard let end = output.range(of: trailer, in: start.upperBound..<output.endIndex)
      else { throw Failure.server }
      output.removeSubrange(start.lowerBound..<end.upperBound)
    }
    return output
  }

  static func photo(_ bytes: Data, name: String, removeLocation: Bool = false) throws -> Selection {
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let identifier = CGImageSourceGetType(source), let type = UTType(identifier as String),
      let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int
    else { throw Failure.server }
    let path = name as NSString
    let base =
      UTType(filenameExtension: path.pathExtension)?.conforms(to: .image) == true
      ? path.deletingPathExtension : name
    if formats.contains(type), type == .gif || max(width, height) <= side,
      let suffix = type == .jpeg ? "jpg" : type.preferredFilenameExtension,
      let mime = type.preferredMIMEType
    {
      let result = Selection(name: base + "." + suffix, type: mime, bytes: bytes, photo: true)
      guard removeLocation else { return result }
      if type == .jpeg || type == .png {
        let output = NSMutableData()
        let metadata = CGImageMetadataCreateMutable()
        guard
          CGImageMetadataSetValueMatchingImageProperty(
            metadata, kCGImagePropertyTIFFDictionary, kCGImagePropertyTIFFOrientation,
            (info[kCGImagePropertyOrientation] as? Int ?? 1) as NSNumber)
        else { throw Failure.server }
        guard let destination = CGImageDestinationCreateWithData(output, identifier, 1, nil),
          CGImageDestinationCopyImageSource(
            destination, source,
            [
              kCGImageDestinationMetadata: metadata,
              kCGImageMetadataShouldExcludeGPS: true, kCGImageMetadataShouldExcludeXMP: true,
            ] as CFDictionary, nil)
        else { throw Failure.server }
        if type == .png { try stripPNGText(output) }
        return Selection(name: result.name, type: mime, bytes: output as Data, photo: true)
      }
      if type == .webP {
        if info[kCGImagePropertyGPSDictionary] == nil {
          return Selection(
            name: result.name, type: mime, bytes: try withoutWebPXMP(bytes), photo: true)
        }
      } else {
        return Selection(
          name: result.name, type: mime, bytes: try withoutGIFXMP(bytes), photo: true)
      }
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
    let progress = Progress(totalUnitCount: 1)
    let bytes: Data = try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        let load = loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
          continuation.resume(
            with: Result {
              guard let url else { throw error ?? Failure.server }
              return try Data(
                contentsOf: url, options: removeLocation ? .alwaysMapped : .mappedIfSafe)
            })
        }
        progress.addChild(load, withPendingUnitCount: 1)
      }
    } onCancel: {
      progress.cancel()
    }
    try Task.checkCancellation()
    if types.first == .svg && type == .image {
      let filename = (name as NSString).pathExtension.isEmpty ? name + ".svg" : name
      return Selection(name: filename, type: "image/svg+xml", bytes: bytes)
    }
    return try Selection.photo(bytes, name: name, removeLocation: removeLocation)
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
