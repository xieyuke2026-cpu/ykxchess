import SwiftUI

/// Owns the embedded HTTP origin and decides what the web view should load.
@MainActor
final class AppModel: ObservableObject {

    enum State: Equatable {
        case preparing
        case ready(URL)
        case file(URL, String)
        case failed(String)
    }

    @Published private(set) var state: State = .preparing
    @Published private(set) var notice: String?

    private var server: LocalHTTPServer?

    init() {
        start()
    }

    private func start() {
        guard let fileURL = HTMLResource.url(), let payload = HTMLResource.data() else {
            let message = "App 包内未找到 \(HTMLResource.fileName)"
            state = .failed(message)
            notice = message
            return
        }

        let server = LocalHTTPServer(payload: payload)
        self.server = server

        server.start { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let port):
                if let url = URL(string: "http://127.0.0.1:\(port)\(serverPath)") {
                    self.state = .ready(url)
                    self.notice = nil
                } else {
                    self.fallbackToFile(fileURL, reason: "本地服务地址构造失败")
                }
            case .failure(let error):
                self.fallbackToFile(fileURL, reason: error.localizedDescription)
            }
        }
    }

    private var serverPath: String { "/\(HTMLResource.fileName)" }

    private func fallbackToFile(_ url: URL, reason: String) {
        state = .file(url, reason)
        notice = "内置本地服务启动失败，已降级为 file:// 模式：Web Worker / localStorage 可能受限。原因：\(reason)"
    }
}

/// Full-bleed SwiftUI shell around the WKWebView — no extra chrome, so the app
/// looks exactly like the original single-page web app.
struct ContentView: View {

    @StateObject private var model = AppModel()

    var body: some View {
        ZStack(alignment: .top) {
            content
            if let notice = model.notice {
                Text(notice)
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
                    .allowsHitTesting(false)
            }
        }
        #if os(macOS)
        .frame(minWidth: 960, minHeight: 660)
        .navigationTitle("Chess Marvis")
        #endif
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .preparing:
            VStack(spacing: 10) {
                ProgressView()
                Text("正在启动内置本地服务…")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .ready(let url):
            ChessWebView(source: .http(url))
                .ignoresSafeArea(edges: .bottom)
        case .file(let url, _):
            ChessWebView(source: .file(url))
                .ignoresSafeArea(edges: .bottom)
        case .failed(let message):
            VStack(spacing: 10) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.largeTitle)
                Text(message)
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
            }
            .padding()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

#Preview {
    ContentView()
}
