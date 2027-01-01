import XCTest

@testable import Tangow

/// The images and files a person sees: where they come from, where they are kept, how they are drawn.
@MainActor final class Pictures: XCTestCase {
  let server = Server()
  let store = Vault(service: UUID().uuidString)
  var session: Session!
  let bot = Chat(
    id: "b", name: "Scout", preview: "", unread: false, muted: false, avatar: "scout",
    updatedAt: nil, status: "", working: false, spaceId: "s")
  let frame = CGSize(width: 40, height: 30)

  override func setUp() async throws {
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { Sample.list(groups: [Sample.group()]) }
    try await enter()
  }
  override func tearDown() async throws {
    try? FileManager.default.removeItem(at: session.cabinet)
    try store.clear()
  }
  /// Opens the app as whoever the server says is signed in.
  func enter() async throws {
    if try store.load() == nil {
      try store.save(Credential(origin: try origin("localhost"), token: "next"))
    }
    session = Session(
      store: store, transport: server.reply, stream: server.stream, download: server.download)
    await session.refresh()
  }
  func image(_ id: String) -> Artifact {
    Artifact(id: id, name: "photo.png", file: id + ".png/photo.png", size: nil, when: nil)
  }
  /// Red on top, blue under it.
  static func striped(_ size: CGSize, top: CGFloat = 0.5) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
      UIColor.blue.setFill()
      context.fill(CGRect(origin: .zero, size: size))
      UIColor.red.setFill()
      context.fill(CGRect(x: 0, y: 0, width: size.width, height: size.height * top))
    }
  }
  static func color(_ image: UIImage, _ x: CGFloat, _ y: CGFloat) -> [Int] {
    var pixel = [UInt8](repeating: 0, count: 4)
    let context = CGContext(
      data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let (width, height) = (CGFloat(image.cgImage!.width), CGFloat(image.cgImage!.height))
    context.draw(
      image.cgImage!, in: CGRect(x: -x * width, y: -(1 - y) * height, width: width, height: height))
    return pixel.prefix(3).map { $0 > 127 ? 1 : 0 }
  }
  func kept() -> [String] {
    let files = FileManager.default.enumerator(at: session.cabinet, includingPropertiesForKeys: nil)
    return (files?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }
      .map(\.lastPathComponent)
  }
  func fails(_ id: String, _ what: String, line: UInt = #line) async {
    do {
      _ = try await session.media?.picture(image(id), in: bot, filling: frame, .top)
      XCTFail(what, line: line)
    } catch {}
  }

  func testFetch() async throws {
    let media = try XCTUnwrap(session.media)
    server.artifacts = ["a": Self.striped(frame), "f": Data("words".utf8)]
    // Asked for twice at once, then again after a relaunch: one download.
    async let one = media.file(image("a"), in: bot)
    async let two = media.picture(image("a"), in: bot, filling: frame, .top)
    let (place, _) = try await (one, two)
    XCTAssertEqual(try Data(contentsOf: place), server.artifacts["a"])
    try await enter()
    _ = try await session.media?.file(image("a"), in: bot)
    XCTAssertEqual(server.requests.count, 1)
    let request = try XCTUnwrap(server.requests.first)
    XCTAssertEqual(request.url?.absoluteString, "https://localhost/rpc/artifacts/get")
    XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer session")
    XCTAssertEqual(request.value(forHTTPHeaderField: "x-tangow-space-id"), "s")
    XCTAssertEqual(
      server.bodies["artifacts/get"]?.first as? [String: String], ["botId": "b", "artifactId": "a"])

    let group = try XCTUnwrap(session.sections?.flatMap(\.rows).first { $0.isGroup })
    _ = try await session.media?.file(image("f"), in: group)
    XCTAssertEqual(
      server.bodies["artifacts/get"]?.last as? [String: String],
      ["groupId": "g", "artifactId": "f"])

    // The system may drop them, no backup holds them, and they are locked with the phone.
    XCTAssertTrue(session.cabinet.path.hasPrefix(URL.cachesDirectory.path))
    #if !targetEnvironment(simulator)
      XCTAssertEqual(
        try FileManager.default.attributesOfItem(atPath: place.path)[.protectionKey]
          as? FileProtectionType, .complete)
    #endif
  }

  func testAccounts() async throws {
    server.artifacts = ["a": Data("mine".utf8)]
    let mine = try await session.media!.file(image("a"), in: bot)
    server.answers["me"] = { #"{"json":{"name":"Noor","spaceId":"s","userId":"you"}}"# }
    try await enter()
    server.artifacts = ["a": Data("theirs".utf8)]
    let theirs = try await session.media!.file(image("a"), in: bot)
    XCTAssertNotEqual(mine, theirs)
    XCTAssertEqual(try Data(contentsOf: theirs), Data("theirs".utf8))
    XCTAssertFalse(FileManager.default.fileExists(atPath: mine.path), "The other's files stayed")
  }

  func testErased() async throws {
    server.artifacts = ["a": Self.striped(frame), "late": Self.striped(frame)]
    let media = try XCTUnwrap(session.media)
    _ = try await media.picture(image("a"), in: bot, filling: frame, .top)
    XCTAssertFalse(kept().isEmpty)
    server.held = true
    let late = Task { try await media.file(image("late"), in: bot) }
    while server.requests.count < 2 { await Task.yield() }
    await session.logout(revoke: false)
    XCTAssertEqual(kept(), [])
    XCTAssertNil(session.media)
    for _ in 0..<50 where server.dropped.isEmpty { await rest() }
    XCTAssertEqual(server.dropped, ["late"], "The download went on")
    server.held = false
    do {
      _ = try await late.value
      XCTFail("A download outlived its session")
    } catch {}
    XCTAssertEqual(kept(), [])
    do {
      _ = try await media.picture(image("a"), in: bot, filling: frame, .top)
      XCTFail("Still in memory")
    } catch {}
  }

  /// What the stalled answer repeats, and the files on this device that hold a piece of it.
  let piece = UUID().uuidString
  func pieces() -> [String] {
    [URL.temporaryDirectory, .cachesDirectory].flatMap { place -> [String] in
      let files = FileManager.default.enumerator(at: place, includingPropertiesForKeys: nil)
      return (files?.allObjects as? [URL] ?? []).filter {
        (try? Data(contentsOf: $0))?.starts(with: Data(piece.utf8)) == true
      }.map(\.lastPathComponent)
    }
  }
  func rest(_ milliseconds: Int = 20) async {
    try? await Task.sleep(for: .milliseconds(milliseconds))
  }

  func testStalled() async throws {
    let site = try await Site()
    defer { site.stop() }
    try store.clear()
    try store.save(Credential(origin: try origin(site.address), token: "session"))
    session = Session(store: store, transport: server.reply, stream: server.stream)
    await session.refresh()
    let media = try XCTUnwrap(session.media)
    let head = "200 OK\r\nContent-Type: application/json\r\nContent-Length: 90000\r\n\r\n"
    let part = String(repeating: piece, count: 200)

    // The connection breaks.
    site.pages["/rpc/artifacts/get"] = head + part + "xx"
    do {
      _ = try await media.file(image("a"), in: bot)
      XCTFail("Half an answer was taken")
    } catch {}
    XCTAssertEqual(pieces(), [])

    // The person leaves, then comes back, then signs out, all before the rest arrives.
    site.pages["/rpc/artifacts/get"] = head + part
    let left = Task { try await media.file(image("a"), in: bot) }
    for _ in 0..<100 where pieces().isEmpty { await rest() }
    XCTAssertFalse(pieces().isEmpty, "Nothing arrived")
    left.cancel()
    for _ in 0..<50 where !pieces().isEmpty { await rest() }
    XCTAssertEqual(pieces(), [], "Leaving kept a piece")
    let late = Task { try await media.file(image("a"), in: bot) }
    for _ in 0..<100 where pieces().isEmpty { await rest() }
    XCTAssertFalse(pieces().isEmpty, "Nothing arrived")
    await session.logout(revoke: false)
    XCTAssertEqual(pieces(), [], "Signing out kept a piece")
    XCTAssertEqual(kept(), [])
    late.cancel()
  }

  func testLeaving() async throws {
    let media = try XCTUnwrap(session.media)
    server.artifacts = ["a": Self.striped(frame)]
    server.held = true
    func ask() -> Task<UIImage, Error> {
      Task { try await media.picture(image("a"), in: bot, filling: frame, .top) }
    }
    // One of two leaves: the other still gets it.
    let (one, two) = (ask(), ask())
    await rest(200)
    XCTAssertEqual(server.requests.count, 1)
    one.cancel()
    await rest(100)
    XCTAssertEqual(server.dropped, [])
    // Both left: the download stops.
    two.cancel()
    await rest(100)
    XCTAssertEqual(server.dropped, ["a"], "The download went on")
    // Leaving and coming back at once still brings it.
    ask().cancel()
    let three = ask()
    await rest(100)
    server.held = false
    _ = try await three.value
  }

  func testExpiredFile() async throws {
    let site = try await Site()
    defer { site.stop() }
    try store.replace(Credential(origin: try origin(site.address), token: UUID().uuidString))
    session = Session(store: store, transport: server.reply)
    await session.refresh()
    let path = "/rpc/artifacts/get"
    site.pages[path] = "401 Unauthorized\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\nproxy"
    await fails("proxy", "A proxy error was served")
    XCTAssertTrue(session.signedIn)
    let expired = #"{"json":{"defined":false,"code":"UNAUTHORIZED","status":401,"message":"Unauthorized"}}"#
    site.pages[path] = "401 Unauthorized\r\nContent-Length: \(expired.utf8.count)\r\n\r\n" + expired
    await fails("a", "A refused session was served")
    XCTAssertFalse(session.signedIn)
  }

  func testUnreadableFiles() async throws {
    server.artifacts = [
      "empty": Data(), "page": Data("<html>".utf8),
      "pdf": UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 9, height: 9)).pdfData {
        $0.beginPage()
      },
    ]
    await fails("missing", "Nothing to draw")
    await fails("empty", "Nothing to draw")
    await fails("page", "Not a picture")
    await fails("pdf", "Not a picture")
    XCTAssertEqual(kept(), [], "What cannot be drawn is not kept")
    // Trying again asks the server again.
    server.artifacts["page"] = Self.striped(frame)
    let drawn = try await session.media?.picture(image("page"), in: bot, filling: frame, .top)
    XCTAssertNotNil(drawn)
    // A huge picture is refused before it is unpacked.
    let huge = CGContext(
      data: nil, width: 8000, height: 6300, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    server.artifacts["huge"] = UIImage(cgImage: huge!.makeImage()!).pngData()
    await fails("huge", "50.4 million points were unpacked")
  }

  func testDrawn() async throws {
    let media = try XCTUnwrap(session.media)
    server.artifacts = [
      "tall": Self.striped(CGSize(width: 400, height: 1200), top: 0.25),
      "wide": Self.striped(CGSize(width: 1200, height: 300)),
    ]
    func draw(_ id: String, _ fit: Media.Fit) async throws -> UIImage {
      try await media.picture(image(id), in: bot, filling: frame, fit)
    }
    // Its top edge on the frame's top: 300 of its 1200 points are red, and 300 show.
    let top = try await draw("tall", .top)
    XCTAssertEqual(top.cgImage?.width, 40)
    XCTAssertEqual(top.cgImage?.height, 30, "Only what shows is unpacked")
    XCTAssertEqual(Self.color(top, 0.5, 0.1), [1, 0, 0])
    XCTAssertEqual(Self.color(top, 0.5, 0.9), [1, 0, 0])
    let middle = try await draw("tall", .middle)
    XCTAssertEqual(Self.color(middle, 0.5, 0.1), [0, 0, 1])
    let whole = try await draw("wide", .whole)
    XCTAssertEqual(whole.size.width / whole.size.height, 4, accuracy: 0.1)
    XCTAssertEqual(Self.color(whole, 0.5, 0.1), [1, 0, 0])
    XCTAssertLessThanOrEqual(whole.cgImage!.width, 40)
  }

  func testDownload() async throws {
    let site = try await Site()
    defer { site.stop() }
    func get(_ path: String) async throws -> Data {
      let place = URL.temporaryDirectory.appending(path: UUID().uuidString)
      defer { try? FileManager.default.removeItem(at: place) }
      try await HTTP.download(
        post(try origin(site.address), path, body: Data("{}".utf8), token: "t"), to: place)
      return try Data(contentsOf: place)
    }
    func refusal(_ path: String) async -> Error? {
      do {
        _ = try await get(path)
        return nil
      } catch { return error }
    }
    let short = "Content-Length: 5\r\n\r\nwords"
    site.pages["/expired"] = "401 Unauthorized\r\n" + short
    guard case Failure.server? = await refusal("expired") else { return XCTFail("Proxy 401 expired the session") }
    site.pages["/broken"] = "404 Not Found\r\n" + short
    guard case Failure.server? = await refusal("broken") else { return XCTFail("Not a failure") }
    site.pages["/moved"] = "307 Temporary Redirect\r\nLocation: /live\r\n" + short
    guard case Failure.server? = await refusal("moved") else { return XCTFail("Not a failure") }
    XCTAssertEqual(site.asked.count, 3, "A redirect was followed")
    // The server did not say how much was coming.
    site.pages["/endless"] = "200 OK\r\n\r\n" + String(repeating: "x", count: 40_000_000)
    guard case Failure.invalid? = await refusal("endless") else { return XCTFail("Took it all") }

    // A large file on a slow network takes the time it needs; any other call still ends after 8 s,
    // even one that keeps sending.
    site.pages["/slow"] = "200 OK\r\nContent-Length: 10\r\n\r\nmore words"
    site.slow = ["/slow"]
    async let file = get("slow")
    async let call: Data? = try? HTTP.send(
      post(try origin(site.address), "slow", body: Data("{}".utf8)))
    let (words, answer) = try await (file, call)
    XCTAssertEqual(words, Data("more words".utf8))
    XCTAssertNil(answer)
  }
}
