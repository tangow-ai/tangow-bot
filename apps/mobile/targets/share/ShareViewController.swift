import Intents
import SwiftUI
import UIKit

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    let context = extensionContext
    let items = context?.inputItems as? [NSExtensionItem] ?? []
    let suggested = (context?.intent as? INSendMessageIntent)?.conversationIdentifier
    let root = ShareView(
      model: ShareModel(items: items, suggested: suggested),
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
