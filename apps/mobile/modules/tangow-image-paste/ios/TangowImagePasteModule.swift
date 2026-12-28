import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

public class TangowImagePasteModule: Module {
  // UITextView holds its paste delegate weakly.
  private var delegates: [Int: ImagePasteDelegate] = [:]

  public func definition() -> ModuleDefinition {
    Name("TangowImagePaste")
    Events("onImagePaste")

    AsyncFunction("setEnabled") { [weak self] (viewTag: Int, enabled: Bool) in
      guard let self else { return }
      // Fabric may already have removed the tag and recycled the text view.
      if let old = self.delegates.removeValue(forKey: viewTag), let field = old.field,
         field.pasteDelegate === old {
        field.pasteDelegate = nil
        field.allowsEditingTextAttributes = false
      }
      guard enabled,
            let view = self.appContext?.findView(withTag: viewTag, ofType: UIView.self),
            let field = view.subviews.compactMap({ $0 as? UITextView }).first else { return }
      let delegate = ImagePasteDelegate(field: field) { [weak self] images in
        self?.sendEvent("onImagePaste", ["viewTag": viewTag, "images": images])
      }
      self.delegates[viewTag] = delegate
      field.pasteDelegate = delegate
      // A custom pasteConfiguration alone leaves Paste hidden for an image-only clipboard.
      field.allowsEditingTextAttributes = true
    }.runOnQueue(.main)
  }
}

private final class ImagePasteDelegate: NSObject, UITextPasteDelegate {
  weak var field: UITextView?
  private let onPaste: ([[String: String]]) -> Void
  private var images: [[String: String]] = []
  private var pending = 0

  init(field: UITextView, onPaste: @escaping ([[String: String]]) -> Void) {
    self.field = field
    self.onPaste = onPaste
  }

  func textPasteConfigurationSupporting(
    _ supporting: UITextPasteConfigurationSupporting, transform item: UITextPasteItem
  ) {
    let provider = item.itemProvider
    let imageType = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.first {
      $0.conforms(to: .image)
    }
    // Let UIKit insert plain text at the selection, never an inline image or rich caption.
    if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      provider.loadObject(ofClass: NSString.self) { text, _ in
        if let text = text as? String {
          item.setResult(string: text)
        } else {
          item.setNoResult()
        }
      }
    } else if imageType != nil {
      item.setNoResult()
    } else {
      item.setDefaultResult()
    }
    guard let imageType, let field = supporting as? UITextView, field.isEditable else { return }

    // UIKit calls us once per item. Deliver one batch in clipboard order for the attachment limit.
    let index = images.count
    images.append([:])
    pending += 1
    provider.loadFileRepresentation(forTypeIdentifier: imageType.identifier) { url, _ in
      let image = url.flatMap { try? Self.cache($0) } ?? [:]
      DispatchQueue.main.async {
        self.images[index] = image
        self.pending -= 1
        if self.pending == 0 {
          self.onPaste(self.images)
          self.images = []
        }
      }
    }
  }

  // The provider's file expires as soon as its completion handler returns.
  nonisolated private static func cache(_ file: URL) throws -> [String: String] {
    let destination = URL.cachesDirectory
      .appendingPathComponent(UUID().uuidString)
      .appendingPathExtension(file.pathExtension)
    try FileManager.default.copyItem(at: file, to: destination)
    return ["uri": destination.absoluteString]
  }
}
