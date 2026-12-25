import SwiftUI
import WebKit

#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Where the single-page app is loaded from.
enum WebSource: Equatable {
    /// Preferred: `http://127.0.0.1:<port>/chess-marvis.html`
    case http(URL)
    /// Fallback when the embedded server could not start.
    case file(URL)
}

#if os(macOS)
struct ChessWebView: NSViewRepresentable {
    let source: WebSource

    func makeCoordinator() -> WebViewCoordinator { WebViewCoordinator() }
    func makeNSView(context: Context) -> WKWebView { WebViewFactory.make(coordinator: context.coordinator) }
    func updateNSView(_ nsView: WKWebView, context: Context) {
        context.coordinator.load(source, in: nsView)
    }
}
#else
struct ChessWebView: UIViewRepresentable {
    let source: WebSource

    func makeCoordinator() -> WebViewCoordinator { WebViewCoordinator() }
    func makeUIView(context: Context) -> WKWebView { WebViewFactory.make(coordinator: context.coordinator) }
    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.load(source, in: uiView)
    }
}
#endif

// MARK: - Web view construction

enum WebViewFactory {

    /// Only suppresses browser-level zoom gestures. The page's own mouse-drag and
    /// touch handlers are deliberately left untouched.
    static let gestureGuardScript = """
    (function () {
      function applyStyles() {
        var style = document.createElement('style');
        style.setAttribute('data-chess-marvis-shell', '1');
        style.textContent =
          'html, body { overscroll-behavior: none !important; -webkit-text-size-adjust: 100% !important; }';
        (document.head || document.documentElement).appendChild(style);
      }

      function lockViewport() {
        var meta = document.querySelector('meta[name="viewport"]');
        if (meta) {
          meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
        }
      }

      function bootstrap() {
        applyStyles();
        lockViewport();
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
      } else {
        bootstrap();
      }

      // Browser-level zoom gestures only; the page keeps its own drag/touch handling.
      ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (name) {
        document.addEventListener(name, function (event) { event.preventDefault(); }, { passive: false });
      });
      document.addEventListener('dblclick', function (event) { event.preventDefault(); }, { passive: false });
    })();
    """

    static func make(coordinator: WebViewCoordinator) -> WKWebView {
        let configuration = WKWebViewConfiguration()

        // Default (persistent) data store: keeps localStorage across launches.
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        #if os(iOS)
        configuration.allowsInlineMediaPlayback = true
        #endif

        let controller = WKUserContentController()
        controller.addUserScript(WKUserScript(source: gestureGuardScript,
                                             injectionTime: .atDocumentStart,
                                             forMainFrameOnly: true))
        configuration.userContentController = controller

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = coordinator
        webView.uiDelegate = coordinator
        webView.isInspectable = true          // Web Inspector for debugging
        coordinator.webView = webView

        #if os(macOS)
        // WKWebView has no public `scrollView` on macOS, so elastic scrolling is
        // disabled via the injected CSS (`overscroll-behavior: none`) and
        // pinch-zooming via `allowsMagnification`.
        webView.allowsMagnification = false
        #else
        webView.allowsLinkPreview = false
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        #endif

        return webView
    }
}

// MARK: - Coordinator

final class WebViewCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {

    weak var webView: WKWebView?

    private var didLoad = false

    // MARK: Loading

    func load(_ source: WebSource, in webView: WKWebView) {
        guard !didLoad else { return }
        didLoad = true

        switch source {
        case .http(let url):
            var request = URLRequest(url: url)
            request.cachePolicy = .reloadIgnoringLocalCacheData
            webView.load(request)
        case .file(let url):
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        }
    }

    // MARK: Navigation policy

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        let host = url.host?.lowercased() ?? ""

        // Anything pointing outside the embedded local origin opens in the system browser.
        if navigationAction.navigationType == .linkActivated,
           scheme == "http" || scheme == "https",
           host != "127.0.0.1", host != "localhost" {
            openExternally(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        // e.g. the JSON game-library export produced by `<a download>`.
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    private func openExternally(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }

    // MARK: Downloads

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        completionHandler(uniqueDestination(for: suggestedFilename))
    }

    func downloadDidFinish(_ download: WKDownload) {
        // The file is already on disk at the destination chosen above.
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        // Nothing else to clean up: the destination is only chosen, never created.
    }

    private func uniqueDestination(for suggestedFilename: String) -> URL {
        #if os(macOS)
        let directory = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        #else
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        #endif

        let sanitized = suggestedFilename.isEmpty ? "download" : suggestedFilename
        var target = directory.appendingPathComponent(sanitized)

        let base = target.deletingPathExtension().lastPathComponent
        let ext = target.pathExtension
        var counter = 1
        while FileManager.default.fileExists(atPath: target.path) {
            let name = ext.isEmpty ? "\(base)-\(counter)" : "\(base)-\(counter).\(ext)"
            target = directory.appendingPathComponent(name)
            counter += 1
        }
        return target
    }

    // MARK: macOS open panel (needed by `<input type="file">`)

    #if os(macOS)
    func webView(_ webView: WKWebView,
                 runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canCreateDirectories = false
        panel.allowedContentTypes = [.json]
        panel.allowsOtherFileTypes = true

        let handler: (NSApplication.ModalResponse) -> Void = { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }

        if let window = webView.window {
            panel.beginSheetModal(for: window, completionHandler: handler)
        } else {
            handler(panel.runModal())
        }
    }
    #endif

    // MARK: JavaScript dialogs (always implemented: the page uses alert/confirm/prompt)

    func webView(_ webView: WKWebView,
                 runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        #if os(macOS)
        let alert = NSAlert()
        alert.messageText = "Chess Marvis"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        present(alert, on: webView) { _ in completionHandler() }
        #else
        let alert = UIAlertController(title: "Chess Marvis", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        present(alert, on: webView, fallback: completionHandler)
        #endif
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        #if os(macOS)
        let alert = NSAlert()
        alert.messageText = "Chess Marvis"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        present(alert, on: webView) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
        #else
        let alert = UIAlertController(title: "Chess Marvis", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(alert, on: webView) { completionHandler(false) }
        #endif
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        #if os(macOS)
        let alert = NSAlert()
        alert.messageText = "Chess Marvis"
        alert.informativeText = prompt
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        present(alert, on: webView) { response in
            completionHandler(response == .alertFirstButtonReturn ? field.stringValue : nil)
        }
        #else
        let alert = UIAlertController(title: "Chess Marvis", message: prompt, preferredStyle: .alert)
        alert.addTextField { field in field.text = defaultText }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in
            completionHandler(alert.textFields?.first?.text)
        })
        present(alert, on: webView) { completionHandler(nil) }
        #endif
    }

    // MARK: Presentation helpers

    #if os(macOS)
    private func present(_ alert: NSAlert, on webView: WKWebView, then handler: @escaping (NSApplication.ModalResponse) -> Void) {
        if let window = webView.window {
            alert.beginSheetModal(for: window, completionHandler: handler)
        } else {
            handler(alert.runModal())
        }
    }
    #else
    private func present(_ alert: UIAlertController, on webView: WKWebView, fallback: @escaping () -> Void) {
        guard let root = webView.window?.rootViewController,
              let target = topViewController(from: root) else {
            fallback()
            return
        }
        target.present(alert, animated: true)
    }

    private func topViewController(from controller: UIViewController) -> UIViewController? {
        var top: UIViewController = controller
        while let presented = top.presentedViewController { top = presented }
        if let navigation = top as? UINavigationController {
            return navigation.visibleViewController.flatMap { topViewController(from: $0) } ?? navigation
        }
        if let tab = top as? UITabBarController {
            return tab.selectedViewController.flatMap { topViewController(from: $0) } ?? tab
        }
        return top
    }
    #endif
}
