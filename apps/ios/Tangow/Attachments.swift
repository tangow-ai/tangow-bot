import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct FileRule: Decodable {
  let name: String
  let type, reason: String?
}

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
    guard let image = CGImageSourceCreateThumbnailAtIndex(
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
      if pixels.colorSpace?.name == CGColorSpace.displayP3 { format.preferredRange = .extended }
      upright = UIGraphicsImageRenderer(size: image.size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(CGRect(origin: .zero, size: image.size))
        image.draw(at: .zero)
      }
    }
    guard let bytes = upright.jpegData(compressionQuality: 0.8) else { throw Failure.server }
    return Selection(name: name, type: "image/jpeg", bytes: bytes, photo: true)
  }

  static func photo(_ bytes: Data, name: String) throws -> Selection {
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let identifier = CGImageSourceGetType(source), let type = UTType(identifier as String),
      let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int
    else { throw Failure.server }
    let path = name as NSString
    let base = UTType(filenameExtension: path.pathExtension)?.conforms(to: .image) == true
      ? path.deletingPathExtension : name
    if formats.contains(type), type == .gif || max(width, height) <= side,
      let suffix = type == .jpeg ? "jpg" : type.preferredFilenameExtension,
      let mime = type.preferredMIMEType
    {
      return Selection(name: base + "." + suffix, type: mime, bytes: bytes, photo: true)
    }
    return try jpeg(thumbnail(source, side), name: base + ".jpg")
  }
}

struct PendingFile: Identifiable {
  let id = UUID()
  let name, type: String
  let bytes: Data
  let preview: UIImage?
  var artifact: Artifact?
  var fromEdit = false
}

extension Read {
  // Uploads reserve a final empty field. Append base64 in multiples of three bytes.
  func bodyData(_ bytes: Data?) async throws -> Data {
    guard let bytes else { return Data(body.utf8) }
    let suffix = path == "rpc/agentSkills/import" ? #""data":""}}"# : #""contentBase64":""}}"#
    guard body.hasSuffix(suffix) else { throw Failure.server }
    var data = Data()
    data.reserveCapacity(body.utf8.count + (bytes.count + 2) / 3 * 4)
    data.append(contentsOf: body.dropLast(3).utf8)
    let chunk = 3 * 16384
    for start in stride(from: 0, to: bytes.count, by: chunk) {
      try Task.checkCancellation()
      data.append(bytes[start..<min(start + chunk, bytes.count)].base64EncodedData())
    }
    data.append(contentsOf: body.suffix(3).utf8)
    return data
  }
}

extension Conversation {
  var canPick: Bool { !gone && !picking && !sending && !dictation.on }

  func pickPhotos(_ providers: [NSItemProvider]) {
    pick(providers, name: { $0.photoName }, read: { try await $0.photo() })
  }

  func pickCamera(_ image: UIImage) {
    pick([image], name: { _ in t("Camera") }) { image in
      try await Task.detached { try Selection.camera(image) }.value
    }
  }

  private func pick<Item>(_ items: [Item], name: @escaping (Item) -> String,
    read: @escaping (Item) async throws -> Selection
  ) {
    guard canPick else { return }
    let space = chat.spaceId
    picking = true
    skips = []
    Task {
      defer { picking = false }
      for input in items {
        do {
          let item = try await read(input)
          guard !gone, space == chat.spaceId else { return }
          await attach(item)
        } catch {
          guard !gone, space == chat.spaceId else { return }
          skips.append(name(input))
        }
      }
    }
  }

  func attach(_ item: Selection) async {
    let space = chat.spaceId
    guard let engine = session?.engine, !gone else { return }
    let result = try? await engine.filterFile(pending.count, item.name, item.type, item.bytes.count)
    guard !gone, space == chat.spaceId else { return }
    guard let rule = result else {
      skips.append(item.name)
      return
    }
    if let reason = rule.reason {
      skips.append("\(rule.name) (\(reason))")
      return
    }
    guard let type = rule.type else { return }
    let preview = await item.preview()
    guard !gone, space == chat.spaceId else { return }
    pending.append(PendingFile(name: rule.name, type: type, bytes: item.bytes, preview: preview))
  }
}

struct FilesRow: View {
  let conversation: Conversation
  var body: some View {
    if !conversation.pending.isEmpty {
      ScrollView(.horizontal) {
        HStack(spacing: 12) {
          ForEach(conversation.pending) { file in
            Group {
              if let preview = file.preview {
                Image(uiImage: preview).resizable().scaledToFill().frame(
                  width: Tokens.attachmentThumb, height: Tokens.attachmentThumb)
              } else {
                Label(file.name, systemImage: "paperclip").lineLimit(1).font(.subheadline).frame(
                  maxWidth: Tokens.attachmentTile
                ).padding(.horizontal, 10).frame(height: Tokens.attachmentThumb).background(
                  Tokens.secondary)
              }
            }.clipShape(.rect(cornerRadius: Tokens.banner)).overlay(alignment: .topTrailing) {
              Button {
                conversation.pending.removeAll { $0.id == file.id }
              } label: {
                Image(systemName: "xmark").font(.system(size: 11)).foregroundStyle(
                  Tokens.primaryForeground
                ).frame(width: Tokens.attachmentRemove, height: Tokens.attachmentRemove).background(
                  Tokens.primary, in: .circle
                ).frame(
                  width: 44, height: 44
                ).contentShape(.rect)
              }.buttonStyle(.plain).accessibilityLabel(t("Remove {name}", ["name": file.name])).offset(x: 17, y: -17)
                .disabled(conversation.dictation.on)
            }
          }
        }.padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 6)
      }.scrollIndicators(.hidden)
    }
  }
}

struct AttachButton: View {
  let conversation: Conversation
  @State private var photos = false
  @State private var camera = false
  @State private var documents = false
  @State private var denied = false
  @Environment(\.openURL) private var openURL
  var body: some View {
    Menu {
      Button(t("Photo library"), systemImage: "photo.on.rectangle") { photos = true }
      Button(t("Camera"), systemImage: "camera") {
        Task {
          if await AVCaptureDevice.requestAccess(for: .video) {
            camera = true
          } else {
            denied = true
          }
        }
      }.disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
      Button(t("File"), systemImage: "doc") { documents = true }
    } label: {
      Image(systemName: "plus").font(.system(size: 21)).frame(width: Tokens.composerTarget, height: Tokens.composerTarget)
        .contentShape(.rect)
    }
    .foregroundStyle(Tokens.foreground).accessibilityLabel(t("Attach file")).disabled(
      !conversation.canPick
    )
    .alert(t("Skipped Camera (permission denied)"), isPresented: $denied) {
      Button(t("Settings")) { openURL(URL(string: UIApplication.openSettingsURLString)!) }
      Button(t("Cancel"), role: .cancel) {}
    }
    .fileImporter(
      isPresented: $documents, allowedContentTypes: [.item], allowsMultipleSelection: true
    ) { result in
      Task {
        conversation.picking = true
        defer { conversation.picking = false }
        conversation.skips = []
        do {
          for url in try result.get() {
            do { await conversation.attach(try await Selection.read(url)) } catch {
              conversation.skips.append(url.lastPathComponent)
            }
          }
        } catch { conversation.skips.append(t("File")) }
      }
    }
    .sheet(isPresented: $photos) {
      Library { results in
        photos = false
        conversation.pickPhotos(results.map(\.itemProvider))
      }
    }
    .fullScreenCover(isPresented: $camera) {
      Camera { image in
        camera = false
        if let image { conversation.pickCamera(image) }
      }.ignoresSafeArea()
    }
  }
}

extension NSItemProvider {
  private var imageTypes: [UTType] {
    registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .image) }
  }

  fileprivate var photoName: String {
    suggestedName ?? "image." + (imageTypes.first?.preferredFilenameExtension ?? "jpg")
  }

  fileprivate func photo() async throws -> Selection {
    let types = imageTypes
    let type = types.contains(.gif) ? .gif : types.first(where: Selection.formats.contains) ?? .image
    let name = photoName
    let bytes: Data = try await withCheckedThrowingContinuation { continuation in
      loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
        continuation.resume(with: Result {
          guard let url else { throw error ?? Failure.server }
          return try Data(contentsOf: url, options: .mappedIfSafe)
        })
      }
    }
    if types.first == .svg && type == .image {
      let filename = (name as NSString).pathExtension.isEmpty ? name + ".svg" : name
      return Selection(name: filename, type: "image/svg+xml", bytes: bytes)
    }
    return try Selection.photo(bytes, name: name)
  }
}

private struct Library: UIViewControllerRepresentable {
  let done: ([PHPickerResult]) -> Void
  func makeCoordinator() -> Delegate { Delegate(done) }
  func makeUIViewController(context: Context) -> PHPickerViewController {
    var config = PHPickerConfiguration()
    config.filter = .images
    config.selectionLimit = 0
    config.preferredAssetRepresentationMode = .compatible
    let picker = PHPickerViewController(configuration: config)
    picker.delegate = context.coordinator
    return picker
  }
  func updateUIViewController(_ controller: PHPickerViewController, context: Context) {}
  final class Delegate: NSObject, PHPickerViewControllerDelegate {
    let done: ([PHPickerResult]) -> Void
    init(_ done: @escaping ([PHPickerResult]) -> Void) { self.done = done }
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
      done(results)
    }
  }
}

private struct Camera: UIViewControllerRepresentable {
  let done: (UIImage?) -> Void
  func makeCoordinator() -> Delegate { Delegate(done) }
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.delegate = context.coordinator
    return picker
  }
  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
  final class Delegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let done: (UIImage?) -> Void
    init(_ done: @escaping (UIImage?) -> Void) { self.done = done }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil) }
    func imagePickerController(
      _ picker: UIImagePickerController,
      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) { done(info[.originalImage] as? UIImage) }
  }
}
