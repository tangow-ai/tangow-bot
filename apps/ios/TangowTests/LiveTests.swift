import XCTest

@testable import Tangow

final class ScreenTests: XCTestCase {
  let engine = Engine()
  let path = "/novnc/session/view/1.fixture/embed.html"

  func testBoundary() async throws {
    let base = try origin("https://example.invalid")
    let endpoint = Endpoint(
      origin: base, access: Access(clientId: "sample", clientSecret: "sample"), token: "sample")
    let url = base.absoluteString + path
    for (candidate, allowed) in [
      (url, true), ("https://elsewhere.invalid" + path, false),
      ("https://example.invalid:444" + path, false), (base.absoluteString + "/other", false),
    ] {
      let accepted = try await engine.screenAllowed(candidate, url)
      XCTAssertEqual(accepted, allowed)
      let request = endpoint.screenRequest(try XCTUnwrap(URL(string: candidate)))
      XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
      XCTAssertEqual(
        request.value(forHTTPHeaderField: "CF-Access-Client-Secret") != nil,
        candidate == url || candidate.hasSuffix("/other"))
    }
    let insecure = "http://example.invalid" + path
    let allowed = try await engine.screenAllowed(insecure, insecure)
    XCTAssertFalse(allowed)
  }

  func testDocumentClockAndFlood() async throws {
    let source = "https://example.invalid" + path
    let message = #"{"type":"tangow-screen-state","version":1,"state":"connected"}"#
    _ = try await engine.screenEvent("a", "start", 0, source: source)
    let spoof = try await engine.screenEvent(
      "a", "message", 1, source: "https://other.invalid" + path, data: message)
    XCTAssertEqual(spoof.view, "connecting")
    let connected = try await engine.screenEvent("a", "message", 2, source: source, data: message)
    XCTAssertEqual(connected.view, "none")
    _ = try await engine.screenEvent("a", "hidden", 3)
    let short = try await engine.screenEvent("a", "returned", 5003, away: 5000)
    XCTAssertNil(short.deadline)
    _ = try await engine.screenEvent("a", "hidden", 5004)
    let back = try await engine.screenEvent("a", "returned", 65004, away: 60000)
    let tick = try await engine.screenEvent("a", "tick", XCTUnwrap(back.deadline))
    XCTAssertEqual(tick.effect, "reload")
    var last = tick
    for _ in 0...100 {
      last = try await engine.screenEvent("a", "message", 80000, source: source, data: "noise")
    }
    XCTAssertEqual(last.view, "failed")
  }
}

extension Talk {
  func testLostControlReplies() async throws {
    var held = false
    server.answers["computer/status"] = {
      Sample.json([
        "json": [
          "botId": "b", "state": "running", "mode": "team", "controlHolder": held ? "user" : "bot",
          "controlBotId": "b", "takeoverRequested": true,
        ]
      ])
    }
    server.answers["computer/boot"] = { "{}" }
    server.answers["computer/screenUrl"] = {
      #"{"json":{"url":"https://example.invalid/novnc/session/view/1.fixture/embed.html"}}"#
    }
    server.answers["computer/takeover"] = {
      held = true
      throw URLError(.networkConnectionLost)
    }
    server.answers["computer/release"] = {
      held = false
      throw URLError(.timedOut)
    }
    let model = LiveComputer(session, talk.chat)
    model.show(true)
    await until("boot", { model.screen != nil && model.busy == nil })
    model.act(.take)
    model.act(.take)
    await until("control", { model.full && model.status?.control == true })
    XCTAssertEqual(server.bodies["computer/takeover"]?.count, 1)
    model.act(.release("done"))
    await until("return", { !model.full && model.status?.control == false })
    XCTAssertEqual(server.bodies["computer/release"]?.count, 1)
    XCTAssertEqual(server.bodies["computer/release"]?.first?["reason"] as? String, "done")
    XCTAssertNil(model.error)
    model.leave()
    XCTAssertNil(model.screen)
  }
}

extension GroupRows {
  func testComputerRequests() async throws {
    let blocks = [["kind": "computer", "text": "Please sign in", "state": "Needs you"]]
    let entries = [
      Sample.entry(1, "assistant.text", ["blocks": blocks], run: "other", from: "b"),
      Sample.entry(2, "assistant.text", ["blocks": blocks], run: "mine", from: "c"),
      by("me", 3, "Please check again"),
      Sample.entry(4, "assistant.text", ["blocks": blocks], run: "mine", from: "c"),
    ]
    let change = try await open(
      entries,
      runs: [
        Sample.run("waiting_takeover", id: "other", for: "you"),
        Sample.run("waiting_takeover", id: "mine", from: "c", for: "me"),
      ])
    let cards = change.rows.compactMap(\.computer)
    XCTAssertEqual(cards.map(\.open), [nil, nil, "c"])
    XCTAssertTrue(cards.first?.state.contains(Sample.people[1]["name"]!) == true)
  }
}

extension Talk {
  func testLateBootAndOwnershipChange() async throws {
    let gate = AsyncStream<Void>.makeStream()
    var boot: CheckedContinuation<String, Never>?
    var state = "stopped"
    var requested = false
    server.answers["computer/status"] = {
      Sample.json([
        "json": [
          "botId": "b", "mode": "team", "state": state,
          "controlHolder": "bot", "takeoverRequested": requested, "updateAvailable": true,
        ]
      ])
    }
    server.answers["computer/boot"] = {
      let result = await withCheckedContinuation { boot = $0 }
      gate.continuation.finish()
      return result
    }
    var shared = talk.chat
    shared.shared = true
    let model = LiveComputer(session, shared)
    model.show(true)
    await until("boot began", { boot != nil })
    XCTAssertEqual(model.status?.takeControl, false)
    XCTAssertEqual(model.status?.modePicker, false)
    XCTAssertEqual(model.status?.update, false)
    model.leave()
    state = "suspended"
    requested = true
    model.show(true)
    await until("now asleep", { model.status?.state == "suspended" })
    try XCTUnwrap(boot).resume(returning: "{}")
    for await _ in gate.stream {}
    XCTAssertEqual(model.status?.takeControl, true)
    XCTAssertFalse(server.asked.contains("computer/screenUrl"))
    XCTAssertEqual(server.bodies["computer/boot"]?.count, 1)
    model.leave()
  }
}

extension Talk {
  func testSwitchWhileHoldingRequestedControl() async throws {
    var held = true
    var mode = "team"
    var state = "running"
    server.answers["computer/status"] = {
      Sample.json([
        "json": [
          "botId": "b", "state": state, "mode": mode,
          "controlHolder": held ? "user" : "bot", "controlBotId": "b", "takeoverRequested": held,
        ]
      ])
    }
    server.answers["computer/screenUrl"] = {
      #"{"json":{"url":"https://example.invalid/novnc/session/view/1.fixture/embed.html"}}"#
    }
    server.answers["computer/release"] = {
      held = false
      return "{}"
    }
    server.answers["bots/setComputer"] = {
      guard !held else { throw Failure.server }
      mode = "dedicated"
      state = "suspended"
      throw URLError(.networkConnectionLost)
    }
    let model = LiveComputer(session, talk.chat)
    model.show(true)
    await until("running", { model.screen != nil && model.busy == nil })
    model.act(.mode("dedicated"))
    await until("private computer", { model.status?.mode == "dedicated" && model.busy == nil })
    XCTAssertEqual(server.bodies["computer/release"]?.first?["reason"] as? String, "skipped")
    XCTAssertEqual(server.bodies["bots/setComputer"]?.count, 1)
    XCTAssertNil(model.screen)
    XCTAssertNil(model.error)
    model.leave()
  }
}
