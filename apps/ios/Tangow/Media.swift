import ImageIO
import UIKit
import UniformTypeIdentifiers

/// The images and files one person has seen on one server.
///
/// Its bytes go from the network to a file, and from there to a picture of the size drawn. It works
/// on one at a time, away from the main thread, so a page full of images never fills the memory.
actor Media {
  /// What is kept of a picture that has not the shape of its frame.
  enum Fit { case top, middle, whole }
  private struct Answer: Decodable {
    struct Artifact: Decodable { let contentBase64: Data }
    let json: Artifact
  }

  private let folder: URL
  private let fetch: (Artifact, Chat) async throws -> URL
  private var downloads: [String: Task<URL, Error>] = [:]
  private var closed = false
  /// The latest pictures drawn, so scrolling back shows them at once. Any thread may read it.
  private nonisolated(unsafe) let drawn = {
    let cache = NSCache<NSString, UIImage>()
    cache.totalCostLimit = 64 << 20
    return cache
  }()
  /// The most points a picture is drawn with, and the most it may hold: a phone's own camera
  /// makes 48 million.
  private static let sharpest = 8e6
  private static let largest = 50e6

  init(folder: URL, fetch: @escaping (Artifact, Chat) async throws -> URL) {
    self.folder = folder
    self.fetch = fetch
  }

  /// Where an artifact is kept, once it is there.
  func file(_ artifact: Artifact, in chat: Chat) async throws -> URL {
    guard !closed else { throw CancellationError() }
    if let running = downloads[artifact.file] { return try await running.value }
    let place = folder.appending(path: artifact.file)
    if FileManager.default.fileExists(atPath: place.path) { return place }
    let download = Task { try await keep(artifact, in: chat, at: place) }
    downloads[artifact.file] = download
    defer { downloads[artifact.file] = nil }
    return try await download.value
  }

  private func keep(_ artifact: Artifact, in chat: Chat, at place: URL) async throws -> URL {
    let answer = try await fetch(artifact, chat)
    defer { try? FileManager.default.removeItem(at: answer) }
    guard !closed else { throw CancellationError() }
    let bytes = try JSONDecoder().decode(
      Answer.self, from: Data(contentsOf: answer, options: .mappedIfSafe)
    ).json.contentBase64
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try bytes.write(to: place, options: [.atomic, .completeFileProtection])
    return place
  }

  /// The same file under the name it leaves the app with.
  func named(_ name: String, _ artifact: Artifact, in chat: Chat) async throws -> URL {
    let place = try await file(artifact, in: chat)
    guard !closed else { throw CancellationError() }
    let shelf = folder.appending(path: "named/" + artifact.file)
    let link = shelf.appending(path: name)
    if !FileManager.default.fileExists(atPath: link.path) {
      try FileManager.default.createDirectory(at: shelf, withIntermediateDirectories: true)
      try FileManager.default.linkItem(at: place, to: link)
    }
    return link
  }

  private static func key(_ artifact: Artifact, _ size: CGSize, _ fit: Fit) -> NSString {
    "\(artifact.file) \(Int(size.width))x\(Int(size.height)) \(fit)" as NSString
  }
  nonisolated func held(_ artifact: Artifact, filling size: CGSize, _ fit: Fit) -> UIImage? {
    drawn.object(forKey: Self.key(artifact, size, fit))
  }

  /// The picture in an image file, for a frame of `size` pixels.
  func picture(_ artifact: Artifact, in chat: Chat, filling size: CGSize, _ fit: Fit) async throws
    -> UIImage
  {
    let place = try await file(artifact, in: chat)
    guard !closed, !Task.isCancelled else { throw CancellationError() }
    if let held = held(artifact, filling: size, fit) { return held }
    guard let picture = Self.draw(place, size, fit) else {
      // Trying again asks the server again.
      try? FileManager.default.removeItem(at: place)
      throw Failure.invalid
    }
    let cost = picture.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
    drawn.setObject(picture, forKey: Self.key(artifact, size, fit), cost: cost)
    return picture
  }

  private static func draw(_ place: URL, _ size: CGSize, _ fit: Fit) -> UIImage? {
    guard let source = CGImageSourceCreateWithURL(place as CFURL, nil),
      let type = CGImageSourceGetType(source) as String?,
      UTType(type)?.conforms(to: .image) == true,
      let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      var width = facts[kCGImagePropertyPixelWidth] as? Double,
      var height = facts[kCGImagePropertyPixelHeight] as? Double,
      width > 0, height > 0, width * height <= largest
    else { return nil }
    // From 5 on, the picture was taken with the phone on its side.
    if (facts[kCGImagePropertyOrientation] as? Int ?? 1) > 4 { swap(&width, &height) }
    let across = size.width / width
    let down = size.height / height
    let scale = min(
      1, fit == .whole ? min(across, down) : max(across, down),
      (sharpest / (width * height)).squareRoot())
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: max(1, (max(width, height) * scale).rounded(.up)),
    ]
    guard let small = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { return nil }
    if fit == .whole { return UIImage(cgImage: small) }
    // Only what shows is kept.
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.preferredRange = .standard
    format.opaque = [.none, .noneSkipFirst, .noneSkipLast].contains(small.alphaInfo)
    let cover = max(size.width / Double(small.width), size.height / Double(small.height))
    let whole = CGSize(width: Double(small.width) * cover, height: Double(small.height) * cover)
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
      UIImage(cgImage: small).draw(
        in: CGRect(
          origin: CGPoint(
            x: (size.width - whole.width) / 2,
            y: fit == .top ? 0 : (size.height - whole.height) / 2),
          size: whole))
    }
  }

  /// Forgets what is in memory and refuses the downloads still to come.
  func close() {
    closed = true
    drawn.removeAllObjects()
  }
}
