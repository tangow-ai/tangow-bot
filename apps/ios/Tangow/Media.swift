import ImageIO
import UIKit

/// The images and files one person has seen on one server.
///
/// Its bytes go from the network to a file, and from there to a picture of the size drawn. It works
/// on one at a time, away from the main thread, so a page full of images is never unpacked at once.
actor Media {
  /// What is kept of a picture that has not the shape of its frame.
  enum Fit { case top, middle, whole }
  private struct Answer: Decodable {
    struct Artifact: Decodable { let contentBase64: Data }
    let json: Artifact
  }

  private let folder: URL
  /// Writes the server's answer to a file.
  private let fetch: (Artifact, Chat, URL) async throws -> Void
  /// Those under way, and who waits for each.
  private var downloads: [String: (task: Task<Void, Error>, waiting: Set<UUID>)] = [:]
  private var closed = false
  /// The latest pictures drawn, so scrolling back shows them at once. Any thread may read it.
  private nonisolated(unsafe) let drawn = {
    let cache = NSCache<NSString, UIImage>()
    cache.totalCostLimit = 64 << 20
    return cache
  }()
  /// The name a picture left with, by the one the server gave it: what is drawn of it serves both.
  private nonisolated(unsafe) let names = NSCache<NSString, NSString>()
  /// The most points a picture is drawn with, and the most it may hold: a phone's own camera
  /// makes 48 million.
  private static let sharpest = 8e6
  private static let largest = 50e6

  init(folder: URL, fetch: @escaping (Artifact, Chat, URL) async throws -> Void) {
    self.folder = folder
    self.fetch = fetch
  }

  nonisolated func heldProfile(_ value: String, edge: Int) -> UIImage? {
    guard value.utf8.count <= 32768 else { return nil }
    return drawn.object(forKey: "profile-\(edge)-\(value)" as NSString)
  }

  func profile(_ value: String, edge: Int) -> UIImage? {
    guard !closed, value.utf8.count <= 32768 else { return nil }
    let key = "profile-\(edge)-\(value)" as NSString
    if let image = drawn.object(forKey: key) { return image }
    guard let image = AccountState.decode(value, edge: edge) else { return nil }
    drawn.setObject(image, forKey: key, cost: 4 * edge * edge + value.utf8.count)
    return image
  }

  /// Where an artifact is kept once it is there, under the name it leaves the app with.
  nonisolated func place(_ artifact: Artifact) -> URL { folder.appending(path: artifact.file) }

  /// Downloads an artifact, unless it is there.
  func file(_ artifact: Artifact, in chat: Chat) async throws -> URL {
    guard !closed else { throw CancellationError() }
    let (place, me) = (place(artifact), UUID())
    if downloads[artifact.file] == nil {
      if FileManager.default.fileExists(atPath: place.path) { return place }
      downloads[artifact.file] = (Task { try await keep(artifact, in: chat, at: place) }, [])
    }
    downloads[artifact.file]?.waiting.insert(me)
    defer { leave(artifact, me) }
    let task = downloads[artifact.file]?.task
    try await withTaskCancellationHandler {
      try await task?.value
    } onCancel: {
      Task { await leave(artifact, me) }
    }
    return place
  }

  /// Ends a download nobody waits for any more.
  private func leave(_ artifact: Artifact, _ one: UUID) {
    downloads[artifact.file]?.waiting.remove(one)
    guard downloads[artifact.file]?.waiting.isEmpty == true else { return }
    downloads.removeValue(forKey: artifact.file)?.task.cancel()
  }

  private func keep(_ artifact: Artifact, in chat: Chat, at place: URL) async throws {
    try Task.checkCancellation()
    // In the same folder, so half an answer is erased with the rest.
    let answer = folder.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: answer) }
    try await fetch(artifact, chat, answer)
    try Task.checkCancellation()
    let bytes = try JSONDecoder().decode(
      Answer.self, from: Data(contentsOf: answer, options: .mappedIfSafe)
    ).json.contentBase64
    try store(bytes, as: artifact)
  }

  func store(_ bytes: Data, as artifact: Artifact, shown: Artifact? = nil) throws {
    guard !closed else { throw CancellationError() }
    let place = place(artifact)
    try FileManager.default.createDirectory(
      at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
    try bytes.write(to: place, options: [.atomic, .completeFileProtection])
    if let shown { names.setObject(shown.file as NSString, forKey: artifact.file as NSString) }
  }

  private nonisolated func key(_ artifact: Artifact, _ size: CGSize, _ fit: Fit) -> NSString {
    let name = names.object(forKey: artifact.file as NSString) ?? artifact.file as NSString
    return "\(name) \(Int(size.width))x\(Int(size.height)) \(fit)" as NSString
  }
  nonisolated func held(_ artifact: Artifact, filling size: CGSize, _ fit: Fit) -> UIImage? {
    drawn.object(forKey: key(artifact, size, fit))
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
    drawn.setObject(picture, forKey: key(artifact, size, fit), cost: cost)
    return picture
  }

  private static func draw(_ place: URL, _ size: CGSize, _ fit: Fit) -> UIImage? {
    guard let source = CGImageSourceCreateWithURL(place as CFURL, nil) else { return nil }
    return draw(source, size, fit)
  }

  @MainActor private static var pictures = pictureCache()

  @MainActor private static func pictureCache() -> NSCache<NSURL, UIImage> {
    let cache = NSCache<NSURL, UIImage>()
    cache.totalCostLimit = 32 << 20
    cache.countLimit = 64
    return cache
  }
  @MainActor static func forgetPictures() { pictures = pictureCache() }

  @MainActor static func remote(_ url: URL) async throws -> UIImage? {
    let cache = pictures
    if let image = cache.object(forKey: url as NSURL) { return image }
    guard let image = try await downloadPicture(url), let pixels = image.cgImage else { return nil }
    cache.setObject(image, forKey: url as NSURL, cost: pixels.bytesPerRow * pixels.height)
    return image
  }

  private static func downloadPicture(_ url: URL) async throws -> UIImage? {
    let data = try await HTTP.image(url)
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    return draw(source, CGSize(width: 1200, height: 1200), .whole)
  }

  static func inlineThumbnail(_ value: String, edge: CGFloat, fit: Fit) -> UIImage? {
    guard let payload = value.split(separator: ",").last,
      let data = Data(base64Encoded: String(payload)),
      let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    return draw(source, CGSize(width: edge, height: edge), fit)
  }

  private static func draw(_ source: CGImageSource, _ size: CGSize, _ fit: Fit) -> UIImage? {
    guard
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

  /// Forgets what is in memory and stops the downloads.
  func close() {
    closed = true
    for download in downloads.values { download.task.cancel() }
    drawn.removeAllObjects()
  }
}
