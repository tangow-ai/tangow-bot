import UIKit

/// The images and files the signed-in person has seen.
actor Media {
  enum Fit { case top, middle, whole }
  init(folder: URL, fetch: @escaping (Artifact, Chat) async throws -> URL) {}
  func file(_ artifact: Artifact, in chat: Chat) async throws -> URL { throw Failure.server }
  func picture(_ artifact: Artifact, in chat: Chat, filling size: CGSize, _ fit: Fit) async throws
    -> UIImage
  { throw Failure.server }
  func close() {}
}
