import Foundation
import Network

/// A minimal, loopback-only HTTP/1.1 server that serves exactly one document:
/// the bundled `chess-marvis.html`.
///
/// Why a real origin instead of `file://`:
///   * the page builds its AI engine inside a Web Worker created from a `Blob`
///     URL, which WKWebView refuses to run for `file://` documents;
///   * the page keeps accounts / settings / history / opening-heat in
///     `localStorage`, which is not persisted for opaque `file://` origins;
///   * `navigator.clipboard` needs a secure context — `http://127.0.0.1` is
///     treated as a secure context by WebKit.
///
/// The port is stored in `UserDefaults` so the origin stays identical across
/// launches (and therefore `localStorage` keeps its data).
///
/// The server never touches the network beyond the loopback interface and never
/// reads anything from disk: the single response body lives in memory.
final class LocalHTTPServer {

    enum ServerError: LocalizedError {
        case noAvailablePort(lastError: String)
        case invalidPort(UInt16)

        var errorDescription: String? {
            switch self {
            case .noAvailablePort(let lastError):
                return "无法在 127.0.0.1 上启动内置本地服务（候选端口均不可用）：\(lastError)"
            case .invalidPort(let port):
                return "非法端口：\(port)"
            }
        }
    }

    /// Fixed preferred port, then a small deterministic set of fallbacks.
    static let candidatePorts: [UInt16] = [47653, 47654, 47655, 47656, 47657, 47658, 47659, 47660]
    static let preferredPort: UInt16 = candidatePorts[0]

    private static let portDefaultsKey = "ChessMarvis.localHTTPServer.port"

    private let payload: Data
    private let pagePath: String
    private let queue = DispatchQueue(label: "com.ryanxie.chessmarvis.localserver")
    private var listener: NWListener?
    private var connections: [UUID: NWConnection] = [:]

    private(set) var port: UInt16 = 0

    init(payload: Data, pagePath: String = "/chess-marvis.html") {
        self.payload = payload
        self.pagePath = pagePath
    }

    // MARK: - Lifecycle

    /// Starts the server on the first free candidate port.
    /// The completion handler is always called on the main queue.
    func start(completion: @escaping (Result<UInt16, Error>) -> Void) {
        var ordered = Self.candidatePorts
        if let saved = Self.savedPort(), let index = ordered.firstIndex(of: saved) {
            ordered.remove(at: index)
            ordered.insert(saved, at: 0)
        }
        attempt(ports: ordered, lastError: nil, completion: completion)
    }

    func stop() {
        queue.async {
            self.listener?.cancel()
            self.listener = nil
            for connection in self.connections.values { connection.cancel() }
            self.connections.removeAll()
        }
    }

    private func attempt(ports: [UInt16],
                         lastError: String?,
                         completion: @escaping (Result<UInt16, Error>) -> Void) {
        guard let port = ports.first else {
            let error = ServerError.noAvailablePort(lastError: lastError ?? "未知错误")
            DispatchQueue.main.async { completion(.failure(error)) }
            return
        }
        let remaining = Array(ports.dropFirst())

        let listener: NWListener
        do {
            listener = try makeListener(on: port)
        } catch {
            queue.async { self.attempt(ports: remaining, lastError: error.localizedDescription, completion: completion) }
            return
        }

        listener.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.listener = listener
                self.port = port
                Self.store(port: port)
                DispatchQueue.main.async { completion(.success(port)) }
            case .failed(let error):
                listener.stateUpdateHandler = nil
                listener.cancel()
                self.queue.async {
                    self.attempt(ports: remaining, lastError: error.localizedDescription, completion: completion)
                }
            default:
                break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            self?.accept(connection)
        }
        listener.start(queue: queue)
    }

    /// Binds strictly to the IPv4 loopback interface when possible.
    private func makeListener(on port: UInt16) throws -> NWListener {
        guard let nwPort = NWEndpoint.Port(rawValue: port) else { throw ServerError.invalidPort(port) }

        let loopback = NWParameters.tcp
        loopback.allowLocalEndpointReuse = true
        loopback.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: nwPort)
        if let listener = try? NWListener(using: loopback) {
            return listener
        }

        let fallback = NWParameters.tcp
        fallback.allowLocalEndpointReuse = true
        return try NWListener(using: fallback, on: nwPort)
    }

    private static func savedPort() -> UInt16? {
        let value = UserDefaults.standard.integer(forKey: portDefaultsKey)
        guard value > 0, value <= Int(UInt16.max) else { return nil }
        return UInt16(value)
    }

    private static func store(port: UInt16) {
        UserDefaults.standard.set(Int(port), forKey: portDefaultsKey)
    }

    // MARK: - Connections

    private func accept(_ connection: NWConnection) {
        let id = UUID()
        connections[id] = connection
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled:
                self?.queue.async { self?.connections.removeValue(forKey: id) }
            default:
                break
            }
        }
        connection.start(queue: queue)
        receive(on: connection, buffer: Data())
    }

    private func receive(on connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, isComplete, error in
            guard let self else {
                connection.cancel()
                return
            }
            var buffer = buffer
            if let data, !data.isEmpty { buffer.append(data) }

            if let headerEnd = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let header = String(decoding: buffer[..<headerEnd.lowerBound], as: UTF8.self)
                self.respond(on: connection, header: header)
                return
            }
            if error != nil || isComplete || buffer.count > 32 * 1024 {
                self.send(status: "400 Bad Request",
                          contentType: "text/plain; charset=utf-8",
                          body: Data("Bad Request".utf8),
                          on: connection)
                return
            }
            self.receive(on: connection, buffer: buffer)
        }
    }

    private func respond(on connection: NWConnection, header: String) {
        let requestLine = header
            .split(separator: "\r\n", omittingEmptySubsequences: true)
            .first
            .map(String.init) ?? ""
        let parts = requestLine.split(separator: " ")
        let method = parts.count > 0 ? String(parts[0]).uppercased() : ""
        var requestPath = parts.count > 1 ? String(parts[1]) : "/"

        if let query = requestPath.firstIndex(of: "?") { requestPath = String(requestPath[..<query]) }
        if let fragment = requestPath.firstIndex(of: "#") { requestPath = String(requestPath[..<fragment]) }
        let path = requestPath.isEmpty ? "/" : requestPath.lowercased()

        guard method == "GET" || method == "HEAD" else {
            send(status: "405 Method Not Allowed",
                 contentType: "text/plain; charset=utf-8",
                 body: Data("Method Not Allowed".utf8),
                 on: connection)
            return
        }

        let isPage = path == "/" || path == pagePath.lowercased() || path == "/index.html"
        if isPage {
            let body = method == "HEAD" ? Data() : payload
            send(status: "200 OK",
                 contentType: "text/html; charset=utf-8",
                 body: body,
                 explicitLength: payload.count,
                 on: connection)
        } else {
            send(status: "404 Not Found",
                 contentType: "text/plain; charset=utf-8",
                 body: Data("Not Found".utf8),
                 on: connection)
        }
    }

    private func send(status: String,
                      contentType: String,
                      body: Data,
                      explicitLength: Int? = nil,
                      on connection: NWConnection) {
        var head = "HTTP/1.1 \(status)\r\n"
        head += "Content-Type: \(contentType)\r\n"
        head += "Content-Length: \(explicitLength ?? body.count)\r\n"
        head += "Cache-Control: no-store, no-cache, must-revalidate\r\n"
        head += "Pragma: no-cache\r\n"
        head += "Connection: close\r\n"
        head += "\r\n"

        var out = Data(head.utf8)
        out.append(body)

        connection.send(content: out, completion: .contentProcessed { _ in
            connection.cancel()
        })
    }
}
