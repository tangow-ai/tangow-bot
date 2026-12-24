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
    Artifact(id: id, name: "photo.png", mimeType: "image/png", file: id + ".png", size: nil, ts: nil)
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
  func color(_ image: UIImage, _ x: CGFloat, _ y: CGFloat) -> [Int] {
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
    (FileManager.default.enumerator(atPath: session.cabinet.path)?.allObjects as? [String] ?? [])
      .filter { $0.contains(".") }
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
    XCTAssertEqual(server.bodies["artifacts/get"]?.first as? [String: String], ["botId": "b", "artifactId": "a"])

    let group = try XCTUnwrap(session.sections?.flatMap(\.rows).first { $0.isGroup })
    _ = try await session.media?.file(image("f"), in: group)
    XCTAssertEqual(server.bodies["artifacts/get"]?.last as? [String: String], ["groupId": "g", "artifactId": "f"])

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
  }

  func testErased() async throws {
    server.artifacts = ["a": Self.striped(frame), "late": Self.striped(frame)]
    let media = try XCTUnwrap(session.media)
    _ = try await media.picture(image("a"), in: bot, filling: frame, .top)
    XCTAssertFalse(kept().isEmpty)
    let (held, release) = AsyncStream.makeStream(of: Void.self)
    server.gate = { for await _ in held {} }
    let late = Task { try await media.file(image("late"), in: bot) }
    while server.requests.count < 2 { await Task.yield() }
    await session.logout(revoke: false)
    XCTAssertFalse(FileManager.default.fileExists(atPath: session.cabinet.path))
    XCTAssertNil(session.media)
    release.finish()
    do {
      _ = try await late.value
      XCTFail("A download outlived its session")
    } catch {}
    XCTAssertFalse(FileManager.default.fileExists(atPath: session.cabinet.path))
    do {
      _ = try await media.picture(image("a"), in: bot, filling: frame, .top)
      XCTFail("Still in memory")
    } catch {}
  }

  func testExpiredFile() async throws {
    server.artifacts = ["a": Data([1])]
    server.refusal = Failure.unauthorized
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
    server.artifacts["huge"] = Self.blank(20_000, 20_000)
    await fails("huge", "400 million points were unpacked")
  }
  /// The header of a picture this large, and nothing behind it.
  static func blank(_ width: UInt32, _ height: UInt32) -> Data {
    var data = striped(CGSize(width: 1, height: 1))
    for (offset, value) in [(16, width), (20, height)] {
      withUnsafeBytes(of: value.bigEndian) { data.replaceSubrange(offset..<offset + 4, with: $0) }
    }
    return data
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
    XCTAssertEqual(color(top, 0.5, 0.1), [1, 0, 0])
    XCTAssertEqual(color(top, 0.5, 0.9), [1, 0, 0])
    let middle = try await draw("tall", .middle)
    XCTAssertEqual(color(middle, 0.5, 0.1), [0, 0, 1])
    let whole = try await draw("wide", .whole)
    XCTAssertEqual(whole.size.width / whole.size.height, 4, accuracy: 0.1)
    XCTAssertEqual(color(whole, 0.5, 0.1), [1, 0, 0])
    XCTAssertLessThanOrEqual(whole.cgImage!.width, 40)
  }

  func testDownload() async throws {
    let site = try await Site()
    defer { site.stop() }
    func get(_ path: String) async throws -> URL {
      try await HTTP.download(post(try origin(site.address), path, body: Data("{}".utf8), token: "t"))
    }
    func refusal(_ path: String) async -> Error? {
      do {
        _ = try await get(path)
        return nil
      } catch { return error }
    }
    let short = "Content-Length: 5\r\n\r\nwords"
    site.pages["/expired"] = "401 Unauthorized\r\n" + short
    guard case Failure.unauthorized? = await refusal("expired") else { return XCTFail("Not a 401") }
    site.pages["/broken"] = "404 Not Found\r\n" + short
    guard case Failure.server? = await refusal("broken") else { return XCTFail("Not a failure") }
    site.pages["/moved"] = "307 Temporary Redirect\r\nLocation: /live\r\n" + short
    guard case Failure.server? = await refusal("moved") else { return XCTFail("Not a failure") }
    XCTAssertEqual(site.asked.count, 3, "A redirect was followed")
    // Too much stops, whether the server says so first or not.
    site.pages["/said"] = "200 OK\r\nContent-Length: 90000000\r\n\r\nwords"
    let said = await refusal("said")
    XCTAssertNotNil(said)
    site.pages["/unsaid"] = "200 OK\r\n\r\n" + String(repeating: "x", count: 40_000_000)
    let unsaid = await refusal("unsaid")
    XCTAssertNotNil(unsaid)

    // A large file on a slow network takes the time it needs; any other call still ends after 8 s.
    site.pages["/slow"] = "200 OK\r\n" + short
    site.delay = 9
    async let file = get("slow")
    async let call: Data? = try? HTTP.send(
      post(try origin(site.address), "slow", body: Data("{}".utf8)))
    let (place, answer) = try await (file, call)
    XCTAssertEqual(try String(contentsOf: place, encoding: .utf8), "words")
    XCTAssertNil(answer)
  }
}
