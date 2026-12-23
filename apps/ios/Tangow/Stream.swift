import Foundation
import Synchronization

/// Cuts a server-sent event stream into the data each event carries.
///
/// Works on bytes: `AsyncLineSequence` drops the empty lines that end an event, and a chunk can
/// stop in the middle of a character.
struct Frames {
  private var line = Data()
  private var data: [Data] = []

  mutating func take(_ chunk: Data) -> [String] {
    var frames: [String] = []
    for byte in chunk {
      guard byte == UInt8(ascii: "\n") else {
        line.append(byte)
        continue
      }
      if line.last == UInt8(ascii: "\r") { line.removeLast() }
      if line.isEmpty {
        if !data.isEmpty { frames.append(String(decoding: Data(data.joined(separator: [10])), as: UTF8.self)) }
        data = []
      } else if line.starts(with: Data("data:".utf8)) {
        let value = line.dropFirst(5)
        data.append(value.first == UInt8(ascii: " ") ? value.dropFirst() : value)
      }
      line.removeAll(keepingCapacity: true)
    }
    return frames
  }
}

/// Gathers a response's bytes. What arrives while the reader is busy comes as one piece.
private final class Feed: HTTP, URLSessionDataDelegate {
  private let held = Mutex(Data())
  private let (ready, bell) = AsyncThrowingStream.makeStream(
    of: Void.self, bufferingPolicy: .bufferingNewest(1))

  func next() async throws -> Data? {
    for try await _ in ready { return take() }
    let rest = take()
    return rest.isEmpty ? nil : rest
  }
  private func take() -> Data {
    held.withLock { data in
      defer { data = Data() }
      return data
    }
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    let accepted = (response as? HTTPURLResponse)?.statusCode == 200
    if !accepted { bell.finish(throwing: Failure.server) }
    completionHandler(accepted ? .allow : .cancel)
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    held.withLock { $0.append(data) }
    bell.yield()
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    bell.finish(throwing: error)
  }
}

/// Ends the request once nobody holds its bytes.
private final class Lease {
  let task: URLSessionTask
  init(_ task: URLSessionTask) { self.task = task }
  deinit { task.cancel() }
}

extension HTTP {
  private static let streams = client(resourceTimeout: nil)

  static func streaming(_ request: URLRequest) -> URLRequest {
    var request = request
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    // The server writes a keepalive every five seconds: a longer silence is a dead connection.
    request.timeoutInterval = 20
    return request
  }

  static func stream(_ request: URLRequest) -> AsyncThrowingStream<Data, Error> {
    let feed = Feed()
    let lease = Lease(streams.dataTask(with: streaming(request)))
    lease.task.delegate = feed
    lease.task.resume()
    return AsyncThrowingStream {
      try await withTaskCancellationHandler {
        try await feed.next()
      } onCancel: {
        lease.task.cancel()
      }
    }
  }
}
