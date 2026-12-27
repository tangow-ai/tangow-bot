import Intents
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The web link the host app shared, with the title it gave it.
struct SharedLink {
  let url: URL
  let title: String?
}

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
    // Set when the person picked a suggested conversation in the share sheet.
    let suggested = (extensionContext?.intent as? INSendMessageIntent)?.conversationIdentifier
    Task { @MainActor [weak self] in
      let link = await Self.link(in: items)
      guard let self else { return }
      guard let link else {
        cancel()
        return
      }
      let context = extensionContext
      let root = ShareView(
        model: ShareModel(link: link, suggested: suggested),
        onCancel: { context?.cancelRequest(withError: CocoaError(.userCancelled)) },
        onDone: { context?.completeRequest(returningItems: nil) })
      let host = UIHostingController(rootView: root)
      addChild(host)
      host.view.frame = view.bounds
      host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      view.addSubview(host.view)
      host.didMove(toParent: self)
    }
  }

  private func cancel() {
    extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
  }

  static func link(in items: [NSExtensionItem]) async -> SharedLink? {
    let links = items.flatMap { item in
      (item.attachments ?? []).filter {
        $0.hasItemConformingToTypeIdentifier(UTType.url.identifier)
      }
      .map { (item, $0) }
    }
    guard links.count == 1, let (item, provider) = links.first,
      let url = await withCheckedContinuation({ continuation in
        provider.loadObject(ofClass: NSURL.self) { value, _ in
          continuation.resume(returning: value as? URL)
        }
      }),
      let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
      url.host?.isEmpty == false
    else { return nil }
    let title = [item.attributedTitle, item.attributedContentText].compactMap { value -> String? in
      guard let value else { return nil }
      return String(decoding: value.string.utf8.prefix(512), as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    }.first { !$0.isEmpty && URL(string: $0)?.scheme == nil }
    return SharedLink(url: url, title: title)
  }
}
