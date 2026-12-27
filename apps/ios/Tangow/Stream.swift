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
  private var refusal: Data?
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
    if let http = response as? HTTPURLResponse {
      if HTTP.needsBody(http) {
        refusal = Data()
        completionHandler(.allow)
        return
      }
      do { try HTTP.check(http, dataTask.originalRequest, Data()) }
      catch {
        bell.finish(throwing: error)
        completionHandler(.cancel)
        return
      }
    }
    let status = (response as? HTTPURLResponse)?.statusCode
    if status != 200 {
      bell.finish(throwing: Failure.server)
    }
    completionHandler(status == 200 ? .allow : .cancel)
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    if let size = refusal?.count {
      guard size + data.count <= 65536 else {
        bell.finish(throwing: Failure.server)
        dataTask.cancel()
        return
      }
      refusal?.append(data)
      return
    }
    held.withLock { $0.append(data) }
    bell.yield()
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let refusal, let http = task.response as? HTTPURLResponse, error == nil {
      do { try HTTP.check(http, task.originalRequest, refusal) }
      catch { bell.finish(throwing: error); return }
    }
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
  static let streams = client(resourceTimeout: nil)
  /// A large file takes as long as a phone network needs, within reason.
  private static let media = client(resourceTimeout: 300)
  /// Twice what the server takes in as an attachment, once written as text.
  private static let largest = 32_000_000

  /// Writes an answer to a new file, which the caller removes, whole or not.
  static func download(_ request: URLRequest, to place: URL) async throws {
    var request = request
    request.timeoutInterval = 30
    try Data().write(to: place, options: .completeFileProtection)
    let file = try FileHandle(forWritingTo: place)
    defer { try? file.close() }
    var size = 0
    for try await chunk in chunks(request, on: media) {
      size += chunk.count
      guard size <= largest else { throw Failure.invalid }
      try file.write(contentsOf: chunk)
    }
  }

  static func stream(_ request: URLRequest) -> AsyncThrowingStream<Data, Error> {
    var request = request
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    // The server writes a keepalive every five seconds: a longer silence is a dead connection.
    request.timeoutInterval = 20
    return chunks(request, on: streams)
  }

  private static func chunks(_ request: URLRequest, on client: URLSession)
    -> AsyncThrowingStream<Data, Error>
  {
    let feed = Feed()
    let lease = Lease(client.dataTask(with: request))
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
