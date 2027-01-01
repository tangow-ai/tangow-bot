import Intents
import SwiftUI
import UIKit
import UniformTypeIdentifiers

#if !SHARE_EXTENSION
  @testable import Tangow
#endif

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
    let context = extensionContext
    let model = ShareModel(link: nil, suggested: suggested)
    model.preparation = Task { await model.prepare(items) }
    let host = UIHostingController(
      rootView: ShareView(
        model: model,
        onCancel: { context?.cancelRequest(withError: CocoaError(.userCancelled)) },
        onDone: { context?.completeRequest(returningItems: nil) }
      ))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }

  static func link(in items: [NSExtensionItem]) async -> SharedLink? {
    let links = items.flatMap { item in
      (item.attachments ?? []).filter {
        $0.hasItemConformingToTypeIdentifier(UTType.url.identifier)
      }
      .map { (item, $0) }
    }
    var result: SharedLink?
    for (item, provider) in links {
      guard !Task.isCancelled else { return nil }
      guard
        let url = await withCheckedContinuation({ continuation in
          provider.loadObject(ofClass: NSURL.self) { value, _ in
            continuation.resume(returning: value as? URL)
          }
        }),
        let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
        url.host?.isEmpty == false
      else { continue }
      if provider.has(.plainText), let text = await provider.plainText(),
        text != url.absoluteString { continue }
      if let result, result.url != url { return nil }
      let title = [item.attributedTitle, item.attributedContentText].compactMap {
        value -> String? in
        guard let value else { return nil }
        return String(decoding: value.string.utf8.prefix(512), as: UTF8.self)
          .trimmingCharacters(in: .whitespacesAndNewlines)
      }.first { !$0.isEmpty && !$0.contains("://") }
      result = SharedLink(url: url, title: title ?? result?.title)
    }
    return result
  }
}
