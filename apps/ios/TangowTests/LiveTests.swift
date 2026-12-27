import WebKit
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
    XCTAssertNil(tick.deadline)
    _ = try await engine.screenEvent("silent", "start", 0, source: source)
    let loaded = try await engine.screenEvent("silent", "loaded", 1)
    let silent = try await engine.screenEvent("silent", "tick", XCTUnwrap(loaded.deadline))
    XCTAssertEqual(silent.view, "none")
    XCTAssertNil(silent.deadline)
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

extension ScreenTests {
  @MainActor func testPrivateViewer() async throws {
    let url = try XCTUnwrap(URL(string: "https://example.invalid" + path))
    let endpoint = Endpoint(
      origin: try origin("https://EXAMPLE.invalid:443"),
      access: Access(clientId: "sample", clientSecret: "sample"))
    XCTAssertNotNil(endpoint.screenRequest(url).value(forHTTPHeaderField: "CF-Access-Client-Id"))
    let page = ScreenPage(
      engine: engine, endpoint: endpoint, url: url, interactive: false, background: false,
      update: { _ in }, refresh: { _ in })
    let bridge = page.makeCoordinator()
    let web = page.page(bridge)
    defer { ScreenPage.dismantleUIView(web, coordinator: bridge) }
    let store = web.configuration.websiteDataStore
    XCTAssertFalse(store.isPersistent)
    let response = try XCTUnwrap(
      HTTPURLResponse(
        url: url, statusCode: 200, httpVersion: nil,
        headerFields: [
          "Set-Cookie": "unrelated=test; Path=/, CF_Authorization=fixture; Secure; HttpOnly; Path=/"
        ]))
    await bridge.installAccessCookie(response, in: store.httpCookieStore)
    let cookies = await store.httpCookieStore.allCookies()
    XCTAssertEqual(cookies.map(\.name), ["CF_Authorization"])
    XCTAssertTrue(cookies.first?.isHTTPOnly == true)
    let other = page.page(page.makeCoordinator())
    let isolated = await other.configuration.websiteDataStore.httpCookieStore.allCookies()
    XCTAssertTrue(isolated.isEmpty)
    web.navigationDelegate = nil
    web.loadHTMLString("<body>Fixture</body>", baseURL: nil)
    let loaded = XCTNSPredicateExpectation(
      predicate: NSPredicate(format: "loading == false AND URL != nil"), object: web)
    await fulfillment(of: [loaded], timeout: 6)
    let events = try await web.evaluateJavaScript(
      "['keydown','paste'].map(type=>window.dispatchEvent(new Event(type,{cancelable:true})))")
    XCTAssertEqual(events as? [Bool], [false, false])
  }
}

extension Talk {
  private func runningComputer() async -> LiveComputer {
    server.answers["computer/status"] = {
      #"{"json":{"botId":"b","state":"running","mode":"team","controlHolder":"bot","takeoverRequested":false}}"#
    }
    server.answers["computer/screenUrl"] = {
      #"{"json":{"url":"https://example.invalid/novnc/session/view/1.fixture/embed.html"}}"#
    }
    let model = LiveComputer(session, talk.chat)
    model.show(true)
    await until(
      "running",
      {
        model.screen != nil && model.busy == nil && self.server.asked.contains("computer/heartbeat")
      })
    return model
  }

  func testComputerLifetime() async throws {
    server.answers["spaces/list"] = {
      #"{"json":{"current":{"id":"s","bots":[],"groups":[]},"spaces":[{"id":"s","name":"First","botSections":[]},{"id":"t","name":"Second","botSections":[],"bots":[],"groups":[]}]}}"#
    }
    await session.refresh()
    let model = await runningComputer()
    model.show(false)
    let before = self.server.bodies["computer/status"]?.count ?? 0
    model.show(true)
    await until(
      "heartbeat and status restarted",
      {
        self.server.bodies["computer/heartbeat"]?.count == 2
          && (self.server.bodies["computer/status"]?.count ?? 0) > before
      })
    XCTAssertEqual(server.bodies["computer/boot"]?.count, 1)
    XCTAssertEqual(server.bodies["computer/screenUrl"]?.count, 1)
    server.answers["computer/takeover"] = { throw Failure.rejected("Computer is busy") }
    model.act(.take)
    await until("refusal", { model.busy == nil })
    XCTAssertEqual(model.error, "Computer is busy")
    XCTAssertEqual(server.bodies["computer/boot"]?.count, 1)
    XCTAssertEqual(server.bodies["computer/screenUrl"]?.count, 2)
    session.select("t")
    await until("space cleared", { model.screen == nil })
  }

  func testComputerPollRecovery() async throws {
    let model = await runningComputer()
    defer { model.leave() }
    let controlled =
      #"{"json":{"botId":"b","state":"running","mode":"dedicated","controlHolder":"user","controlBotId":"b","takeoverRequested":false}}"#
    server.answers["computer/status"] = { controlled }
    model.poll()
    await until("holding control", { model.screen != nil && model.status?.control == true })
    let attempt = model.attempt
    var failures = 0
    server.answers["computer/status"] = {
      failures += 1
      if failures == 1 { throw URLError(.timedOut) }
      return controlled
    }
    model.poll()
    await until("failure delivered", { failures == 1 })
    model.poll()
    await until("recovered", { failures == 2 })
    XCTAssertEqual(model.attempt, attempt)
    server.answers["computer/status"] = { throw Failure.rejected("Unavailable") }
    model.poll()
    await until("access revoked", { model.screen == nil })
  }

  func testComputerLogout() async throws {
    let model = await runningComputer()
    model.show(false)
    await session.logout(revoke: false)
    await until("logout cleared", { model.screen == nil })
  }
}
