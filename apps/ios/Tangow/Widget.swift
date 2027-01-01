import SwiftUI
import WebKit

struct WidgetCard: View {
  let file: Artifact
  @Environment(\.shelf) private var shelf

  var body: some View {
    if let shelf, let media = shelf.media {
      VStack {
        HStack {
          Text(file.name).font(.headline).lineLimit(1)
          Spacer()
          Button {
            shelf.expand(file)
          } label: {
            Image(systemName: "arrow.up.left.and.arrow.down.right").frame(width: 44, height: 44)
          }.accessibilityLabel(t("Open in full screen")).tint(Tokens.primary)
        }.padding(.horizontal)
        Widget(file: file, chat: shelf.chat, media: media, mode: .inline).id(file.id)
      }
      .background(Tokens.chatBot, in: .rect(cornerRadius: Tokens.bubble))
      .clipShape(.rect(cornerRadius: Tokens.bubble))

    }
  }
}

@MainActor @Observable final class WidgetSlots {
  static let shared = WidgetSlots()
  private var queue = [UUID]()
  func request(_ id: UUID, full: Bool) {
    guard !queue.contains(id) else { return }
    if full { queue.insert(id, at: 0) } else { queue.append(id) }
  }
  func held(_ id: UUID) -> Bool { queue.prefix(8).contains(id) }
  func release(_ id: UUID) { queue.removeAll { $0 == id } }
}

struct Widget: View {
  enum Mode { case inline, full, preview }
  let file: Artifact
  let chat: Chat
  let media: Media
  let mode: Mode
  // A UIKit-hosted chat cell can inherit .background even in an active window.
  @State private var foreground = UIApplication.shared.applicationState != .background
  @Environment(\.colorScheme) private var scheme
  @State private var id = UUID()
  @State private var html: String?
  @State private var failed = false
  @State private var height: CGFloat = 192
  @State private var ready = false
  @State private var visible = false
  private let slots = WidgetSlots.shared
  private var active: Bool { visible && foreground }

  var body: some View {
    ZStack {
      if failed {
        if mode == .preview {
          Image(systemName: "rectangle.on.rectangle")
        } else {
          VStack {
            Text(t("Could not load this file."))
            Button(t("Retry")) {
              failed = false
              ready = false
              id = UUID()
            }.tint(Tokens.primary)
          }
        }
      } else {
        if !ready { ProgressView() }
        if active, slots.held(id), let html {
          WebPage(html: html, mode: mode, dark: scheme == .dark) { size in
            if let size {
              height = size
              ready = true
            } else {
              failed = true
            }
          }.opacity(ready ? 1 : 0)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .frame(height: mode == .inline ? height : nil)
    .onAppear {
      foreground = UIApplication.shared.applicationState != .background
      visible = true
    }
    .onReceive(
      NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
    ) { _ in
      foreground = false
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification))
    { _ in
      foreground = true
    }
    .onDisappear {
      visible = false
      slots.release(id)
      html = nil
    }
    .onChange(of: active) {
      if !active {
        slots.release(id)
        ready = false
      }
    }
    .onChange(of: failed) { if failed { slots.release(id) } }
    .task(id: active && !failed) {
      guard active, !failed else { return }
      do {
        let url = try await media.file(file, in: chat)
        let text = try await Self.source(url, preview: mode == .preview)
        try Task.checkCancellation()
        html = text
        slots.request(id, full: mode == .full)
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  nonisolated private static func source(_ url: URL, preview: Bool) async throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    let bytes = try preview ? handle.read(upToCount: 256 * 1024) : handle.readToEnd()
    guard let bytes else { throw Failure.invalid }
    return String(decoding: bytes, as: UTF8.self)
  }
}

struct WebPage: UIViewRepresentable {
  let html: String
  let mode: Widget.Mode
  let dark: Bool
  let update: (CGFloat?) -> Void

  private static let shells = try! JSONDecoder().decode(
    [[String]].self,
    from: Data(contentsOf: Bundle.main.url(forResource: "widget-shells", withExtension: "json")!))

  private static let previewRules = Task { @MainActor in
    try await WKContentRuleListStore.default()!.compileContentRuleList(
      forIdentifier: "preview",
      encodedContentRuleList: #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#)!
  }

  func makeCoordinator() -> Guard { Guard(update: update) }
  func makeUIView(context: Context) -> WKWebView { page(context.coordinator) }
  func page(_ coordinator: Guard) -> WKWebView {
    let preview = mode == .preview
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.defaultWebpagePreferences.allowsContentJavaScript = !preview
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    config.mediaTypesRequiringUserActionForPlayback = .all
    config.allowsInlineMediaPlayback = true
    config.allowsAirPlayForMediaPlayback = false
    config.allowsPictureInPictureMediaPlayback = false
    // Scripts cannot reach the isolated world. Only a genuine click can follow an anchor.
    if !preview {
      config.userContentController.addUserScript(
        WKUserScript(
          source: """
            for (const key of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
              Object.defineProperty(window, key, { value: undefined, configurable: false });
            }
            """, injectionTime: .atDocumentStart, forMainFrameOnly: false))
      let script = WKUserScript(
        source: """
          let tapped;
          window.addEventListener("click", event => {
            tapped = undefined;
            if (!event.isTrusted) return;
            const a = event.composedPath().find(node => node instanceof HTMLAnchorElement);
            if (a && !a.hasAttribute("download")) tapped = a.href;
          }, true);
          // WebKit escapes these characters when it builds the navigation request.
          const normalized = value => value.replace(/[\\[\\]|{}^]|%(?![0-9a-f]{2})/gi, encodeURIComponent);
          window.consumeTap = href => {
            const matches = !!tapped && normalized(tapped) === normalized(href);
            tapped = undefined;
            return matches;
          };
          """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient)
      config.userContentController.addUserScript(script)
    }
    let web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = coordinator
    web.uiDelegate = coordinator
    web.allowsLinkPreview = false
    web.isUserInteractionEnabled = !preview
    web.scrollView.isScrollEnabled = mode == .full
    web.scrollView.bounces = false
    web.isOpaque = false
    let shell = Self.shells[(preview ? 2 : 0) + (dark ? 1 : 0)]
    if preview {
      // Resource hints can bypass CSP. Neutralize the tag opener even in broken markup.
      let safe = html.replacingOccurrences(of: "<link", with: "<x-link", options: .caseInsensitive)
      Task { @MainActor [weak web, weak coordinator] in
        do {
          let rules = try await Self.previewRules.value
          guard let web, web.navigationDelegate != nil else { return }
          web.configuration.userContentController.add(rules)
          web.loadHTMLString(shell[0] + safe + shell[1], baseURL: nil)
        } catch { coordinator?.fail() }
      }
    } else {
      web.loadHTMLString(shell[0] + html + shell[1], baseURL: nil)
    }
    coordinator.watch(web, preview: preview)
    return web
  }

  func updateUIView(_ web: WKWebView, context: Context) {
    context.coordinator.theme(web, dark)
  }
  static func dismantleUIView(_ web: WKWebView, coordinator: Guard) {
    coordinator.stop()
    web.navigationDelegate = nil
    web.uiDelegate = nil
    web.stopLoading()
  }

  @MainActor final class Guard: NSObject, WKNavigationDelegate, WKUIDelegate {
    private var update: ((CGFloat?) -> Void)?
    private var first = true
    private var committed = false
    private var watchdog: Task<Void, Never>?
    private var last = ContinuousClock.now
    private var dark: Bool?
    func theme(_ web: WKWebView, _ value: Bool) {
      guard dark != value else { return }
      dark = value
      if committed { applyTheme(web) }
    }
    private func applyTheme(_ web: WKWebView) {
      guard let dark, web.configuration.defaultWebpagePreferences.allowsContentJavaScript else {
        return
      }
      web.callAsyncJavaScript(
        "document.documentElement.dataset.theme=theme",
        arguments: ["theme": dark ? "dark" : "light"], in: nil, in: .defaultClient,
        completionHandler: nil)
    }
    private var previous: CGFloat = 0

    private let open: @MainActor (URL) -> Void
    init(
      update: @escaping (CGFloat?) -> Void,
      open: @escaping @MainActor (URL) -> Void = { UIApplication.shared.open($0) }
    ) {
      self.update = update
      self.open = open
    }
    func stop() {
      watchdog?.cancel()
      update = nil
    }
    fileprivate func fail() {
      update?(nil)
      stop()
    }

    // Sample at a fixed rate in a separate world instead of exposing a message channel.
    // A blocked web process cannot flood the host, or hold the main thread waiting for it.
    func watch(_ web: WKWebView, preview: Bool) {
      watchdog = Task { [weak self, weak web] in
        while !Task.isCancelled {
          do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
          guard let self, let web else { return }
          if last.duration(to: .now) > .seconds(6) {
            fail()
            return
          }
          if preview || !committed { continue }
          web.evaluateJavaScript(
            "document.body?.getBoundingClientRect().height", in: nil,
            in: .defaultClient
          ) { [weak self] result in
            guard let self, case .success(let value) = result,
              let size = value as? Double, size.isFinite
            else { return }
            self.last = .now
            let bounded = size > 0 ? min(ceil(size), 20000) : 192
            guard self.previous != bounded else { return }
            self.previous = bounded
            self.update?(bounded)
          }
        }
      }
    }

    func webView(_ web: WKWebView, didCommit navigation: WKNavigation!) {
      committed = true
    }

    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
      applyTheme(web)
      if !web.configuration.defaultWebpagePreferences.allowsContentJavaScript {
        watchdog?.cancel()
        web.evaluateJavaScript(
          """
          Boolean(document.body.innerText.trim() || document.querySelector("svg, img, table"))
          """, in: nil, in: .defaultClient
        ) { [weak self] result in
          guard case .success(let value) = result, value as? Bool == true else {
            self?.fail()
            return
          }
          self?.update?(192)
        }
      }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
      fail()
    }
    func webView(
      _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) { fail() }

    func webView(
      _ web: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      if first, action.navigationType == .other, action.targetFrame?.isMainFrame == true,
        action.request.url?.absoluteString == "about:blank"
      {
        first = false
        decisionHandler(.allow)
        return
      }
      decisionHandler(.cancel)
      guard web.isUserInteractionEnabled, action.sourceFrame.isMainFrame,
        action.navigationType == .linkActivated, !action.shouldPerformDownload,
        let url = action.request.url, url.scheme == "https", url.host != nil,
        url.user == nil, url.password == nil
      else { return }
      // WebKit can label an anchor clicked by a script as linkActivated too.
      web.callAsyncJavaScript(
        "return(window.consumeTap(href))", arguments: ["href": url.absoluteString],
        in: nil, in: .defaultClient
      ) { [weak self] result in
        guard let self, self.update != nil, case .success(let value) = result,
          value as? Bool == true
        else { return }
        self.open(url)
      }
    }

    func webView(
      _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
      initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
      decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) { decisionHandler(.deny) }

    func webView(
      _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
      initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
    ) {
      completionHandler(nil)
    }
  }
}
