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

  func preview() async -> UIImage? {
    guard photo, let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceShouldCacheImmediately: true,
          kCGImageSourceThumbnailMaxPixelSize: 192,
        ] as CFDictionary)
    else { return nil }
    return UIImage(cgImage: image)
  }
}

struct PendingFile: Identifiable {
  let id = UUID()
  let name, type: String
  let bytes: Data
  let preview: UIImage?
  var artifact: Artifact?
}

extension Read {
  // Only the upload has this final, empty field. Append base64 in multiples of three bytes.
  func bodyData(_ bytes: Data?) async throws -> Data {
    guard let bytes else { return Data(body.utf8) }
    guard body.hasSuffix(#""contentBase64":""}}"#) else { throw Failure.server }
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
  func attach(_ item: Selection) async {
    let space = chat.spaceId
    guard let engine = session?.engine, !gone, !sending else { return }
    do {
      let rule = try await engine.filterFile(pending.count, item.name, item.type, item.bytes.count)
      guard !gone, !sending, space == chat.spaceId else { return }
      if let reason = rule.reason {
        skips.append("\(rule.name) (\(reason))")
        return
      }
      guard let type = rule.type else { return }
      let preview = await item.preview()
      guard !gone, !sending, space == chat.spaceId else { return }
      pending.append(PendingFile(name: rule.name, type: type, bytes: item.bytes, preview: preview))
    } catch { skips.append(item.name) }
  }
}

struct FilesRow: View {
  let conversation: Conversation
  var body: some View {
    if !conversation.skips.isEmpty {
      Text("Skipped " + conversation.skips.joined(separator: ", ")).font(.footnote).foregroundStyle(
        Tokens.mutedForeground).padding(.horizontal, 12).padding(.top, 10).lineLimit(3)
    }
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
                  Tokens.card)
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
              }.buttonStyle(.plain).accessibilityLabel("Remove " + file.name).offset(x: 17, y: -17)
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
      Button("Photo library", systemImage: "photo.on.rectangle") { photos = true }
      Button("Camera", systemImage: "camera") {
        Task {
          if await AVCaptureDevice.requestAccess(for: .video) {
            camera = true
          } else {
            denied = true
          }
        }
      }.disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
      Button("File", systemImage: "doc") { documents = true }
    } label: {
      Image(systemName: "plus").frame(width: Tokens.attachmentButton, height: Tokens.attachmentButton).contentShape(.rect)
    }
    .foregroundStyle(Tokens.foreground).accessibilityLabel("Attach file").disabled(
      conversation.picking || conversation.sending
    )
    .alert("Skipped Camera (permission denied)", isPresented: $denied) {
      Button("Settings") { openURL(URL(string: UIApplication.openSettingsURLString)!) }
      Button("Cancel", role: .cancel) {}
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
        } catch { conversation.skips.append("File") }
      }
    }
    .sheet(isPresented: $photos) {
      Library { results in
        photos = false
        Task {
          conversation.picking = true
          defer { conversation.picking = false }
          conversation.skips = []
          for result in results {
            do { await conversation.attach(try await result.itemProvider.photo()) } catch {
              conversation.skips.append(result.itemProvider.suggestedName ?? "Photo library")
            }
          }
        }
      }
    }
    .fullScreenCover(isPresented: $camera) {
      Camera { image in
        camera = false
        if let image {
          Task {
            conversation.picking = true
            defer { conversation.picking = false }
            conversation.skips = []
            if let data = await Task.detached(operation: { image.jpegData(compressionQuality: 1) })
              .value
            {
              await conversation.attach(
                Selection(name: "", type: "image/jpeg", bytes: data, photo: true))
            } else {
              conversation.skips.append("Camera")
            }
          }
        }
      }.ignoresSafeArea()
    }
  }
}

extension NSItemProvider {
  fileprivate func photo() async throws -> Selection {
    try await withCheckedThrowingContinuation { continuation in
      loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
        guard let url else {
          continuation.resume(throwing: error ?? Failure.server)
          return
        }
        do {
          let type = UTType(filenameExtension: url.pathExtension)
          continuation.resume(
            returning: Selection(
              name: url.lastPathComponent, type: type?.preferredMIMEType ?? "",
              bytes: try Data(contentsOf: url, options: .mappedIfSafe), photo: true))
        } catch { continuation.resume(throwing: error) }
      }
    }
  }
}

private struct Library: UIViewControllerRepresentable {
  let done: ([PHPickerResult]) -> Void
  func makeCoordinator() -> Delegate { Delegate(done) }
  func makeUIViewController(context: Context) -> PHPickerViewController {
    var config = PHPickerConfiguration()
    config.filter = .images
    config.selectionLimit = 0
    config.preferredAssetRepresentationMode = .current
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
