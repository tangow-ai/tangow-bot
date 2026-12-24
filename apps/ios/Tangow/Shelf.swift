import UIKit

/// Opens the images and files of one conversation.
@MainActor @Observable final class Shelf {
  init(_ conversation: Conversation, on stage: UIViewController) {}
  func open(_ file: Artifact) async {}
  func view(_ images: [Artifact], from author: String, out picture: PictureView?) {}
}
final class PictureView: UIImageView {}
