import SwiftUI
import XCTest

@testable import Tangow

/// What Home draws, measured on its pixels.
@MainActor final class HomeLook: XCTestCase {
  private var window: UIWindow!

  override func tearDown() async throws {
    window?.isHidden = true
    window = nil
  }

  private func show(_ view: some View) async {
    let scene = UIApplication.shared.connectedScenes.first as! UIWindowScene
    window = UIWindow(windowScene: scene)
    window.overrideUserInterfaceStyle = .light
    window.rootViewController = UIHostingController(rootView: view)
    window.makeKeyAndVisible()
    await rest()
  }
  private func rest() async {
    window.layoutIfNeeded()
    try? await Task.sleep(for: .milliseconds(400))
  }

  /// How light each pixel of `area` is, in points, at one pixel per point.
  private func lights(_ area: CGRect) -> [Double] {
    let (width, height) = (Int(area.width), Int(area.height))
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.translateBy(x: -area.minX, y: area.maxY)
    context.scaleBy(x: 1, y: -1)
    UIGraphicsPushContext(context)
    UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
      window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
    }.draw(at: .zero)
    UIGraphicsPopContext()
    return stride(from: 0, to: bytes.count, by: 4).map { at in
      zip([0.2126, 0.7152, 0.0722], bytes[at..<at + 3]).reduce(0) { $0 + $1.0 * Double($1.1) / 255 }
    }
  }
  /// How much ink is in `area`: a square point of solid black counts for one.
  private func ink(_ area: CGRect) -> Double { lights(area).reduce(0) { $0 + 1 - $1 } }

  /// Stacks views from the top of the page, 56 points each, on white.
  private func stack(_ views: some View) async {
    await show(
      VStack(spacing: 0) { views.frame(width: 390, height: 56) }
        .dynamicTypeSize(.large)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(.white).ignoresSafeArea())
  }

  func testRowStates() async {
    let states = [(false, false), (true, false), (false, true), (true, true)]
    await stack(
      ForEach(states.indices, id: \.self) { index in
        ChatRow(
          chat: Chat(
            id: "a", name: "Atlas the reader", preview: "", unread: states[index].0,
            muted: states[index].1, avatar: "scout", updatedAt: Sample.at(0), status: "",
            working: false), today: Sample.start)
      })
    // The portrait, the name and the time.
    let inks = states.indices.map { row in
      [(16, 40), (68, 200), (290, 84)].map { x, width in
        ink(CGRect(x: x, y: row * 56, width: width, height: 56))
      }
    }
    let (plain, unread, muted) = (inks[0], inks[1], inks[2])
    XCTAssertGreaterThan(plain.min()!, 10, "Each part draws something")
    XCTAssertEqual(unread[0], plain[0], accuracy: 1)
    XCTAssertGreaterThan(unread[1], plain[1] * 1.1, "Bold")
    XCTAssertGreaterThan(unread[2], plain[2] * 1.1, "In ink")
    XCTAssertLessThan(muted[0], plain[0] * 0.7)
    XCTAssertLessThan(muted[1], plain[1] * 0.7)
    XCTAssertLessThan(muted[2], plain[2] * 0.9)
    for (quiet, silenced) in zip(inks[3], muted) {
      XCTAssertEqual(quiet, silenced, accuracy: 1, "Silenced, unread stays quiet")
    }
  }

  func testGroupMark() async {
    let states = [(false, false), (true, false), (true, true)]
    await stack(
      ForEach(states.indices, id: \.self) { index in
        ChatRow(
          chat: Chat(
            id: "g", name: "Launch crew", preview: "", unread: states[index].0,
            muted: states[index].1, avatar: "", updatedAt: nil, status: "", working: false,
            members: []), today: Sample.start)
      })
    let marks = states.indices.map { ink(CGRect(x: 16, y: $0 * 56, width: 40, height: 56)) }
    XCTAssertGreaterThan(marks[0], 10)
    XCTAssertLessThan(marks[0], 200, "A sign, not a portrait")
    XCTAssertGreaterThan(marks[1], marks[0] * 1.1, "In ink")
    XCTAssertLessThan(marks[2], marks[0] * 0.7, "Faded")
  }

  func testSides() async {
    func row(_ kind: Row.Kind, _ speaker: Speaker?) -> some View {
      RowView(
        row: Row(
          id: "a", kind: kind, text: "", gap: 0, marker: nil, title: nil, quote: nil, count: nil,
          reactions: [], speaker: speaker, named: false, faced: speaker != nil,
          blocks: [.text(.init(text: "Hi"))]), author: "Atlas")
    }
    let person = Speaker(id: "you", name: "Noor Haddad", avatar: nil, initials: "NH")
    let bot = Speaker(id: "b", name: "Atlas", avatar: "atlas", initials: nil)
    await stack(
      Group {
        row(.user, nil)
        row(.person, person)
        row(.bot, bot)
      })
    let inks = (0..<3).map { row in
      [(0, 32), (40, 100), (290, 100)].map { x, width in
        ink(CGRect(x: x, y: row * 56, width: width, height: 56))
      }
    }
    let (mine, theirs, bots) = (inks[0], inks[1], inks[2])
    XCTAssertEqual(mine[0] + mine[1], 0, accuracy: 1)
    XCTAssertGreaterThan(mine[2], 1000)
    XCTAssertGreaterThan(theirs[0], 500, "Initials on the user color")
    XCTAssertGreaterThan(theirs[1], 1000, "Their words wear it too")
    XCTAssertGreaterThan(bots[0], 100)
    XCTAssertLessThan(bots[1], theirs[1] / 2, "A bot’s words stay on paper")
    XCTAssertEqual(theirs[2] + bots[2], 0, accuracy: 1)
  }

  func testDot() async {
    await stack(
      ForEach([false, true], id: \.self) { news in
        SectionHeader(
          section: ChatSection(
            id: "s", title: "Work", icon: nil, folded: true, news: news, rows: []),
          title: "Work")
      })
    XCTAssertEqual(ink(CGRect(x: 300, y: 0, width: 46, height: 56)), 0, accuracy: 1)
    XCTAssertGreaterThan(ink(CGRect(x: 300, y: 56, width: 46, height: 56)), 50)
  }

  func testInitials() async {
    await show(
      NavigationStack {
        Color.clear.toolbar {
          ToolbarItem(placement: .topBarLeading) { AccountButton(photo: nil, initials: "MM") {} }
        }
      })
    let button = CGRect(x: 26, y: window.safeAreaInsets.top + 9, width: 24, height: 26)
    XCTAssertLessThan(lights(button).min()!, 0.4, "Dark ink on light glass")
    window.overrideUserInterfaceStyle = .dark
    await rest()
    XCTAssertGreaterThan(lights(button).max()!, 0.7, "Light ink on dark glass")
  }

  func testRetryLeavesRoom() async throws {
    let server = Server()
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    defer { try? store.clear() }
    server.answers["me"] = { #"{"json":{"name":"Sam Lee","spaceId":"s"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","groups":[],"bots":[{"id":"a","name":"Atlas","preview":""}]},"spaces":[{"id":"s","name":"Studio","botSections":[]}]}}"#
    }
    let session = Session(store: store, transport: server.reply, stream: server.stream)
    func room(at size: DynamicTypeSize) async throws -> CGFloat {
      await show(
        Home(session: session, taps: 0, settings: .constant(false)) {
          Bar(primary: nil, place: .constant(.home)) {}
        }.dynamicTypeSize(size))
      func list(in view: UIView) -> UIScrollView? {
        view as? UIScrollView ?? view.subviews.lazy.compactMap(list).first
      }
      return try XCTUnwrap(list(in: window)).adjustedContentInset.bottom
    }
    await session.refresh()
    let sizes = [DynamicTypeSize.large, .accessibility5]
    var before = [CGFloat]()
    for size in sizes { before.append(try await room(at: size)) }
    server.answers["me"] = { throw Failure.server }
    await session.refresh()
    XCTAssertNotNil(session.error)
    XCTAssertEqual(session.sections?.last?.rows.map(\.id), ["a"])
    let normal = try await room(at: sizes[0]) - before[0]
    let large = try await room(at: sizes[1]) - before[1]
    XCTAssertGreaterThan(normal, 44, "The last chat can be scrolled clear of the button")
    XCTAssertGreaterThan(large, normal * 1.5)
  }
}

extension HomeLook {
  func testTrayOnlyAfterLoading() async throws {
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    defer { try? store.clear() }
    let server = Server()
    server.answers["me"] = { Sample.me }
    server.answers["spaces/list"] = { Sample.list(groups: []) }
    let session = Session(store: store, transport: server.reply, stream: server.stream)
    await show(TurnFeed(session: session, taps: 0))
    let center = window.bounds.insetBy(dx: 30, dy: window.bounds.height / 3)
    func marks() -> Int { lights(center).filter { $0 < 0.75 }.count }
    XCTAssertEqual(marks(), 0)
    await session.refresh()
    await rest()
    XCTAssertGreaterThan(marks(), 100)
  }

  func testPager() async throws {
    let server = Server()
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: "session"))
    defer { try? store.clear() }
    server.answers["me"] = { #"{"json":{"userId":"me","spaceId":"0"}}"# }
    let places = (0..<8).map { i -> [String: Any] in
      let bots = (0..<60).map { j in
        ["id": "\(i)-\(j)", "name": "Note \(j)", "preview": ""]
      }
      return [
        "id": String(i), "name": i == 0 ? "A" : "Long studio name \(i)", "botSections": [],
        "bots": bots, "groups": [],
      ]
    }
    server.answers["spaces/list"] = {
      Sample.json(["json": ["current": places[0], "spaces": places]])
    }
    let device = UserDefaults(suiteName: "HomeLook")!
    defer { device.removePersistentDomain(forName: "HomeLook") }
    let session = Session(
      store: store, device: device, transport: server.reply, stream: server.stream)
    await session.refresh()
    await show(
      Home(session: session, taps: 0, settings: .constant(false)) {
        Bar(primary: nil, place: .constant(.home)) {}
      })
    func scrolls(_ v: UIView) -> [UIScrollView] {
      ([v as? UIScrollView].compactMap { $0 }) + v.subviews.flatMap(scrolls)
    }
    let scroll = try XCTUnwrap(
      scrolls(window).first { $0.contentSize.width > $0.bounds.width * 1.5 })
    let width = scroll.bounds.width
    session.select("2")
    await rest()
    XCTAssertEqual(scroll.contentOffset.x, 2 * width, accuracy: 1)
    session.select("0")
    await rest()
    let title = CGRect(x: width / 2 - 100, y: window.safeAreaInsets.top + 4, width: 200, height: 24)
    let before = lights(title).filter { $0 < 0.5 }.count
    scroll.contentOffset.x = width * 0.65
    await rest()
    XCTAssertGreaterThan(lights(title).filter { $0 < 0.5 }.count, before + 50)
    scroll.contentOffset.x = 0
    await rest()
    func vertical() throws -> UIScrollView {
      try XCTUnwrap(
        scrolls(window).first {
          $0.contentSize.height > $0.bounds.height * 2
            && abs($0.convert($0.bounds, to: window).minX) < 2
        })
    }
    try vertical().contentOffset.y = 500
    await rest()
    func move(to page: Int) async {
      let x = CGFloat(page) * width
      scroll.setContentOffset(CGPoint(x:x,y:0),animated:true)
      let deadline = ContinuousClock.now.advanced(by:.seconds(4))
      var settled = 0
      while ContinuousClock.now < deadline {
        window.layoutIfNeeded()
        if abs(scroll.contentOffset.x-x) < 1 && !scroll.isScrollAnimating && session.selected == String(page) {
          settled += 1
          if settled == 5 { return }
        } else { settled = 0 }
        try? await Task.sleep(for:.milliseconds(16))
      }
      XCTFail("Page \(page) did not settle, offset \(scroll.contentOffset.x / width), selected \(session.selected ?? "none")")
    }
    await move(to:1)
    XCTAssertEqual(session.selected, "1")
    for page in Array(2...7) + (0...6).reversed() { await move(to:page) }
    XCTAssertEqual(try vertical().contentOffset.y, 500, accuracy: 2, "However far the person went")
    await move(to:2)
    XCTAssertEqual(session.selected, "2")
    server.answers["me"] = { #"{"json":{"userId":"me","spaceId":"2"}}"# }
    let raw = Sample.json(["json": ["current": places[2], "spaces": Array(places.dropFirst())]])
    server.answers["spaces/list"] = { raw }
    await session.refresh()
    await rest()
    XCTAssertEqual(scroll.contentOffset.x, width, accuracy: 2)

    // The one on screen goes too: the server's choice takes its place.
    server.answers["me"] = { #"{"json":{"userId":"me","spaceId":"6"}}"# }
    let fewer = Sample.json(["json": ["current": places[6], "spaces": [1, 3, 4, 5, 6].map { places[$0] }]])
    server.answers["spaces/list"] = { fewer }
    await session.refresh()
    await rest()
    XCTAssertEqual(session.selected, "6")
    XCTAssertEqual(scroll.contentOffset.x, 4 * width, accuracy: 2)

    // Opened anew, the app starts on the space last chosen, once the list is there.
    session.select("5")
    let later = Session(
      store: store, device: device, transport: server.reply, stream: server.stream)
    await show(
      Home(session: later, taps: 0, settings: .constant(false)) {
        Bar(primary: nil, place: .constant(.home)) {}
      })
    await later.refresh()
    await rest()
    let reopened = try XCTUnwrap(
      scrolls(window).first { $0.contentSize.width > $0.bounds.width * 1.5 })
    XCTAssertEqual(later.selected, "5")
    XCTAssertEqual(reopened.contentOffset.x, 3 * width, accuracy: 2)
  }

  func testSettingsFallback() async throws {
    let server = Server()
    let store = Vault(service: UUID().uuidString)
    try store.save(Credential(origin: try origin("localhost"), token: "fixture"))
    defer { try? store.clear() }
    server.answers["me"] = { #"{"json":{"spaceId":"s"}}"# }
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"Studio","botSections":[]},{"id":"t","name":"Team","bots":[],"groups":[],"botSections":[]}]}}"#
    }
    let session = Session(store: store, transport: server.reply)
    await session.refresh()
    session.select("t")
    await show(
      Home(session: session, taps: 0, settings: .constant(true)) {
        Bar(primary: nil, place: .constant(.home)) {}
      })
    XCTAssertTrue(server.asked.contains("bots/listArchived"))
    XCTAssertEqual(session.selected, "t")
    await rest()
    server.asked = []
    server.answers["spaces/list"] = { Sample.list(groups: []) }
    await session.refresh()
    XCTAssertEqual(session.selected, "s")
    await rest()
    XCTAssertTrue(server.asked.contains("bots/listArchived"))
  }
}
