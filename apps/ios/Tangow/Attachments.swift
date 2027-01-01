import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct FileRule: Decodable {
  let name: String
  let type, reason: String?
}

struct PendingFile: Identifiable {
  let id = UUID()
  let name, type: String
  let bytes: Data
  let preview: UIImage?
  var artifact: Artifact?
  var fromEdit = false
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
            AttachmentTile(name: file.name, preview: file.preview) {
              conversation.pending.removeAll { $0.id == file.id }
            }.disabled(conversation.dictation.on)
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
