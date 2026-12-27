import SwiftUI
import WebKit

struct ScreenStep: Decodable {
  let view: String
  let deadline: Double?
  let effect: String?
}

private func sameScreenOrigin(_ a: URL, _ b: URL) -> Bool {
  func port(_ url: URL) -> Int { url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80) }
  return a.scheme?.lowercased() == b.scheme?.lowercased()
    && a.host()?.lowercased() == b.host()?.lowercased() && port(a) == port(b)
}

extension Endpoint {
  func screenRequest(_ url: URL) -> URLRequest {
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
    if let access, sameScreenOrigin(origin, url) {
      request.setValue(access.clientId, forHTTPHeaderField: "CF-Access-Client-Id")
      request.setValue(access.clientSecret, forHTTPHeaderField: "CF-Access-Client-Secret")
    }
    return request
  }
}

struct ScreenPage: UIViewRepresentable {
  let engine: Engine
  let endpoint: Endpoint
  let url: URL
  let interactive: Bool
  let background: Bool
  let update: (String) -> Void
  let refresh: (Bool) -> Void

  func makeCoordinator() -> Bridge { Bridge(engine, url, update, refresh) }

  func makeUIView(context: Context) -> WKWebView {
    let web = page(context.coordinator)
    context.coordinator.start(web, endpoint.screenRequest(url))
    return web
  }

  func page(_ bridge: Bridge) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    config.allowsAirPlayForMediaPlayback = false
    config.allowsPictureInPictureMediaPlayback = false
    config.mediaTypesRequiringUserActionForPlayback = .all
    let scripts = config.userContentController
    scripts.addUserScript(
      WKUserScript(
        source: """
          for (const key of ["RTCPeerConnection","webkitRTCPeerConnection","open","alert","confirm","prompt"]) {
            Object.defineProperty(window, key, {value:undefined, configurable:false});
          }
          Object.defineProperty(navigator, "geolocation", {value:undefined, configurable:false});
          if (window === window.top) {
            window.ReactNativeWebView = {postMessage(data) {
              window.postMessage(data, location.origin);
            }};
          }
          """, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    // Only the isolated main frame can call native code. Bound each message before IPC.
    scripts.add(bridge, contentWorld: .defaultClient, name: "screen")
    scripts.addUserScript(
      WKUserScript(
        source: """
          window.addEventListener("message", event => {
            if (event.source === window && event.origin === location.origin) {
              const s = event.data;
              webkit.messageHandlers.screen.postMessage(typeof s === "string" && s.length <= 256 ? s : "");
            }
          });
          document.addEventListener('readystatechange', () => {
            document.documentElement.inert = !window.canType;
          });
          for (const type of ["keydown","keypress","keyup","beforeinput","paste","copy","cut","dragstart"]) {
            window.addEventListener(type, event => {
              if (!window.canType || ["copy","cut","dragstart"].includes(type)) {
                event.stopImmediatePropagation();
                event.preventDefault();
              }
            }, true);
          }
          """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
    let web = WKWebView(frame: .zero, configuration: config)
    web.isUserInteractionEnabled = false
    web.allowsLinkPreview = false
    web.scrollView.isScrollEnabled = false
    web.uiDelegate = bridge
    web.navigationDelegate = bridge
    return web
  }

  func updateUIView(_ web: WKWebView, context: Context) {
    context.coordinator.visibility(background)
    let enabled = interactive && !background
    web.accessibilityElementsHidden = !enabled
    guard web.isUserInteractionEnabled != enabled else { return }
    web.isUserInteractionEnabled = enabled
    if !enabled { web.endEditing(true) }
    web.callAsyncJavaScript(
      "window.canType = enabled; document.documentElement.inert = !enabled",
      arguments: ["enabled": enabled],
      in: nil, in: .defaultClient, completionHandler: nil)
  }

  static func dismantleUIView(_ web: WKWebView, coordinator: Bridge) {
    coordinator.stop()
    web.stopLoading()
    web.configuration.userContentController.removeAllScriptMessageHandlers()
    web.navigationDelegate = nil
    web.uiDelegate = nil
  }

  @MainActor
  final class Bridge: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    let engine: Engine
    let url: URL
    let id = UUID().uuidString
    let update: (String) -> Void
    let refresh: (Bool) -> Void
    private var hidden: Double?
    private var stopped = false
    private var first = true
    private var timer: Task<Void, Never>?
    private var load: Task<Void, Never>?
    private let events = AsyncStream<Event>.makeStream(bufferingPolicy: .bufferingOldest(128))
    private struct Event {
      let type: String
      let time: Double
      var source = ""
      var data = ""
      var away = 0.0
    }
    private var now: Double { Date.timeIntervalSinceReferenceDate * 1000 }

    init(
      _ engine: Engine, _ url: URL, _ update: @escaping (String) -> Void,
      _ refresh: @escaping (Bool) -> Void
    ) {
      self.engine = engine
      self.url = url
      self.update = update
      self.refresh = refresh
    }

    func start(_ web: WKWebView, _ request: URLRequest) {
      send("start", source: url.absoluteString)
      Task {
        for await event in events.stream {
          if stopped { break }
          do {
            let step = try await engine.screenEvent(
              id, event.type, event.time, source: event.source, data: event.data, away: event.away)
            guard !stopped else { break }
            if step.view == "failed" {
              fail()
              break
            }
            update(step.view)
            if let effect = step.effect { refresh(effect == "reload") }
            timer?.cancel()
            if let deadline = step.deadline {
              timer = Task {
                do { try await Task.sleep(for: .milliseconds(max(0, deadline - now))) } catch {
                  return
                }
                send("tick")
              }
            }
          } catch {
            fail()
            break
          }
        }
        _ = try? await engine.screenEvent(id, "dispose", now)
      }
      load = Task { [weak web] in
        do {
          guard try await engine.screenAllowed(url.absoluteString, url.absoluteString) else {
            throw Failure.invalid
          }
          try Task.checkCancellation()
          if request.allHTTPHeaderFields?.isEmpty != false {
            web?.load(request)
          } else {
            // WebKit can forward custom headers across a redirect. Keep them out of WebKit.
            let client = HTTP.client(resourceTimeout: 15)
            defer { client.finishTasksAndInvalidate() }
            let (data, response) = try await client.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200,
              response.mimeType == "text/html"
            else { throw Failure.server }
            if let web, let http = response as? HTTPURLResponse {
              await installAccessCookie(
                http, in: web.configuration.websiteDataStore.httpCookieStore)
            }
            try Task.checkCancellation()
            web?.load(data, mimeType: "text/html", characterEncodingName: "utf-8", baseURL: url)
          }
        } catch { fail() }
      }
    }

    func installAccessCookie(_ response: HTTPURLResponse, in store: WKHTTPCookieStore) async {
      guard let source = response.url, sameScreenOrigin(source, url),
        let header = response.value(forHTTPHeaderField: "Set-Cookie"),
        let cookie = HTTPCookie.cookies(
          withResponseHeaderFields: ["Set-Cookie": header], for: source
        )
        .first(where: { $0.name == "CF_Authorization" }),
        let host = url.host()?.lowercased(), var properties = cookie.properties
      else { return }
      // Narrow a domain-wide Access session to this viewer's host.
      properties[.domain] = host
      if let scoped = HTTPCookie(properties: properties) { await store.setCookie(scoped) }
    }

    func stop() {
      stopped = true
      load?.cancel()
      timer?.cancel()
      events.continuation.finish()
    }

    private func fail() {
      guard !stopped else { return }
      stop()
      update("failed")
    }

    private func send(_ type: String, source: String = "", data: String = "", away: Double = 0) {
      if case .dropped = events.continuation.yield(
        Event(type: type, time: now, source: source, data: data, away: away))
      {
        fail()
      }
    }

    func visibility(_ background: Bool) {
      if background, hidden == nil {
        hidden = now
        send("hidden")
      } else if !background, let hidden {
        self.hidden = nil
        send("returned", away: max(0, now - hidden))
      }
    }

    func userContentController(
      _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) {
      guard !stopped, message.frameInfo.isMainFrame, let source = message.frameInfo.request.url,
        let data = message.body as? String
      else { return }
      send("message", source: source.absoluteString, data: data)
    }

    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async
      -> WKNavigationActionPolicy
    {
      guard !stopped, action.targetFrame?.isMainFrame == true, !action.shouldPerformDownload,
        let candidate = action.request.url,
        (try? await engine.screenAllowed(candidate.absoluteString, url.absoluteString)) == true,
        first, candidate == url
      else { return .cancel }
      first = false
      return .allow
    }

    func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse) async
      -> WKNavigationResponsePolicy
    {
      guard response.isForMainFrame, response.canShowMIMEType, response.response.url == url,
        response.response.mimeType == "text/html",
        ((response.response as? HTTPURLResponse)?.statusCode ?? 200) == 200,
        (try? await engine.screenAllowed(url.absoluteString, url.absoluteString)) == true
      else {
        fail()
        return .cancel
      }
      return .allow
    }
    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) { send("loaded") }
    func webView(_ web: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
      fail()
    }
    func webView(
      _ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) { fail() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }
    func webView(
      _ web: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
      initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
      decisionHandler(.deny)
    }
    func webView(
      _ web: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
      initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
    ) async -> WKPermissionDecision { .deny }
    func webView(
      _ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
      initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? { nil }
    func webView(
      _ web: WKWebView, contextMenuConfigurationForElement elementInfo: WKContextMenuElementInfo,
      completionHandler: @escaping (UIContextMenuConfiguration?) -> Void
    ) { completionHandler(nil) }
  }
}
