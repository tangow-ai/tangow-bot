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
    let host = UIHostingController(
      rootView: Incoming(items: items, suggested: suggested, context: extensionContext))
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

private struct Incoming: View {
  let items: [NSExtensionItem]
  let suggested: String?
  let context: NSExtensionContext?
  @State private var link: SharedLink?
  @State private var cancelled = false

  func cancel() {
    cancelled = true
    context?.cancelRequest(withError: CocoaError(.userCancelled))
  }

  var body: some View {
    if let link {
      ShareView(
        model: ShareModel(link: link, suggested: suggested), onCancel: cancel,
        onDone: { context?.completeRequest(returningItems: nil) })
    } else {
      NavigationStack {
        ProgressView().toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(t("Cancel"), action: cancel) }
        }
      }
      .tint(Tokens.primary)
      .task {
        let value = await ShareViewController.link(in: items)
        guard !cancelled, !Task.isCancelled else { return }
        guard let value else { return cancel() }
        link = value
      }
    }
  }
}
