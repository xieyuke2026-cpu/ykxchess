import Foundation
import CryptoKit

// MARK: - 设置（对应原 localStorage: chess_toolkit.settings）

struct AppSettings: Codable {
    var theme: String = "wood"       // 棋盘主题（wood / marble / leather / midnight / classic）
    var sound: Bool = true
    var dragEnabled: Bool = false
    var difficulty: Int = 2          // OPPONENT_CONFIG 下标，默认「普通」
    var darkMode: Bool = false
    var openingHeatEnabled: Bool = true
    var devMode: Bool = false
    var pieceSet: String = "chessnut"    // 棋子套装（矢量 SVG 素材）
    var panelOpacity: Double = 0.94      // 面板不透明度（毛玻璃通透度）
    var animationsEnabled: Bool = true   // 界面动效开关

    init() {}

    enum CodingKeys: String, CodingKey {
        case theme, sound, dragEnabled, difficulty, darkMode, openingHeatEnabled, devMode
        case pieceSet, panelOpacity, animationsEnabled
    }

    /// 宽容解码：旧版本存档缺少新字段时沿用默认值，不会丢档
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        theme = (try? c.decode(String.self, forKey: .theme)) ?? "wood"
        sound = (try? c.decode(Bool.self, forKey: .sound)) ?? true
        dragEnabled = (try? c.decode(Bool.self, forKey: .dragEnabled)) ?? false
        difficulty = (try? c.decode(Int.self, forKey: .difficulty)) ?? 2
        darkMode = (try? c.decode(Bool.self, forKey: .darkMode)) ?? false
        openingHeatEnabled = (try? c.decode(Bool.self, forKey: .openingHeatEnabled)) ?? true
        devMode = (try? c.decode(Bool.self, forKey: .devMode)) ?? false
        pieceSet = (try? c.decode(String.self, forKey: .pieceSet)) ?? "chessnut"
        panelOpacity = (try? c.decode(Double.self, forKey: .panelOpacity)) ?? 0.94
        animationsEnabled = (try? c.decode(Bool.self, forKey: .animationsEnabled)) ?? true
    }
}

struct HistoryEntry: Codable, Identifiable {
    var id: UUID = UUID()
    var date: String
    var result: String               // win / loss / draw
    var opponent: String
    var detail: String
}

struct UserRecord: Codable, Identifiable {
    var id: UUID = UUID()
    var username: String
    var passHash: String
    var createdAt: String
    var elo: Int = 1200
    var wins: Int = 0
    var losses: Int = 0
    var draws: Int = 0
    var history: [HistoryEntry] = []
}

struct ToolkitData: Codable {
    var settings: AppSettings = AppSettings()
    var users: [UserRecord] = []
    var currentUser: String? = nil
}

// MARK: - 开局热迁移（对应原 localStorage: chess.openingHeat.v1）

struct HeatSlot: Codable {
    var count: Int = 0
    var winCount: Int = 0
    var lossCount: Int = 0
    var drawCount: Int = 0
    var scoreSum: Double = 0
    var scoreCount: Int = 0
}

struct HeatDoc: Codable {
    var v: Int = 1
    var data: [String: [String: HeatSlot]] = [:]
}

// MARK: - AI 对局库（对应原 localStorage: chess_ai_gamelib_v1）

struct GameLibEntry: Codable, Identifiable {
    var id: UUID = UUID()
    var date: String
    var white: String
    var black: String
    var result: String
    var plies: Int
    var pgn: String
    var finalEval: Double = 0
}

// MARK: - 本地持久化仓库

final class Store: ObservableObject {
    static let shared = Store()

    @Published var toolkit = ToolkitData()
    @Published var heat: [String: [String: HeatSlot]] = [:]
    @Published var gameLib: [GameLibEntry] = []

    private let dir: URL
    private let toolkitURL: URL
    private let heatURL: URL
    private let libURL: URL
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    private init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        dir = base.appendingPathComponent("ChessMarvisNative", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        toolkitURL = dir.appendingPathComponent("chess_toolkit.json")
        heatURL = dir.appendingPathComponent("chess_openingHeat_v1.json")
        libURL = dir.appendingPathComponent("chess_ai_gamelib_v1.json")
        loadAll()
    }

    var directory: URL { dir }

    private func loadAll() {
        if let d = try? Data(contentsOf: toolkitURL), let t = try? decoder.decode(ToolkitData.self, from: d) {
            toolkit = t
        }
        if let d = try? Data(contentsOf: heatURL), let h = try? decoder.decode(HeatDoc.self, from: d) {
            heat = h.data
        }
        if let d = try? Data(contentsOf: libURL), let l = try? decoder.decode([GameLibEntry].self, from: d) {
            gameLib = l
        }
    }

    // MARK: 设置

    var settings: AppSettings {
        get { toolkit.settings }
        set {
            toolkit.settings = newValue
            saveToolkit()
            objectWillChange.send()
        }
    }

    func updateSettings(_ mutate: (inout AppSettings) -> Void) {
        var s = toolkit.settings
        mutate(&s)
        toolkit.settings = s
        saveToolkit()
        objectWillChange.send()
    }

    func saveToolkit() {
        if let d = try? encoder.encode(toolkit) { try? d.write(to: toolkitURL) }
    }

    func saveHeat() {
        if let d = try? encoder.encode(HeatDoc(v: 1, data: heat)) { try? d.write(to: heatURL) }
    }

    func saveGameLib() {
        if let d = try? encoder.encode(gameLib) { try? d.write(to: libURL) }
    }

    // MARK: 账号（本地模拟，不联网）

    static func hash(_ text: String) -> String {
        let digest = SHA256.hash(data: Data(text.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    var currentUser: UserRecord? {
        guard let name = toolkit.currentUser else { return nil }
        return toolkit.users.first { $0.username == name }
    }

    enum AuthError: LocalizedError {
        case exists, notFound, badPassword, empty

        var errorDescription: String? {
            switch self {
            case .exists: return "用户名已存在"
            case .notFound: return "用户不存在"
            case .badPassword: return "密码不正确"
            case .empty: return "用户名和密码不能为空"
            }
        }
    }

    @discardableResult
    func register(username: String, password: String) throws -> UserRecord {
        let name = username.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, !password.isEmpty else { throw AuthError.empty }
        guard !toolkit.users.contains(where: { $0.username == name }) else { throw AuthError.exists }
        let user = UserRecord(username: name, passHash: Store.hash(password), createdAt: Store.nowText())
        toolkit.users.append(user)
        toolkit.currentUser = name
        saveToolkit()
        objectWillChange.send()
        return user
    }

    @discardableResult
    func login(username: String, password: String) throws -> UserRecord {
        let name = username.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, !password.isEmpty else { throw AuthError.empty }
        guard let idx = toolkit.users.firstIndex(where: { $0.username == name }) else { throw AuthError.notFound }
        guard toolkit.users[idx].passHash == Store.hash(password) else { throw AuthError.badPassword }
        toolkit.currentUser = name
        saveToolkit()
        objectWillChange.send()
        return toolkit.users[idx]
    }

    func logout() {
        toolkit.currentUser = nil
        saveToolkit()
        objectWillChange.send()
    }

    /// 记录一局结果：更新 ELO、战绩与历史
    func recordResult(result: String, opponent: String, detail: String, eloDelta: Int) {
        guard let name = toolkit.currentUser, let idx = toolkit.users.firstIndex(where: { $0.username == name }) else { return }
        var u = toolkit.users[idx]
        switch result {
        case "win": u.wins += 1
        case "loss": u.losses += 1
        default: u.draws += 1
        }
        u.elo = max(400, min(2800, u.elo + eloDelta))
        u.history.insert(HistoryEntry(date: Store.nowText(), result: result, opponent: opponent, detail: detail), at: 0)
        if u.history.count > 50 { u.history = Array(u.history.prefix(50)) }
        toolkit.users[idx] = u
        saveToolkit()
        objectWillChange.send()
    }

    static func nowText() -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm"
        return f.string(from: Date())
    }

    // MARK: 开局热迁移 API

    func heatBias(bookKey: String, moveCoord: String, side: String) -> Double {
        guard let node = heat[bookKey]?[moveCoord], node.count > 0 else { return 0 }
        let n = Double(node.count)
        let win = Double(node.winCount), draw = Double(node.drawCount)
        let scoreAvg = node.scoreCount > 0 ? node.scoreSum / Double(node.scoreCount) : 0
        let sign = side == "white" ? 1.0 : -1.0
        let winRate = (win + 0.5 * draw + 1) / (n + 2)
        let scoreTerm = tanh((scoreAvg * sign) / 200)
        let conf = 1 - exp(-n / 8)
        return conf * (0.8 + winRate * 2.2 + scoreTerm * 0.8)
    }

    /// 用一局完整走子序列写入热迁移（原 recordGameResult 等价实现）
    func recordGameResult(ucis: [String], finalResult: String, finalEval: Double) {
        guard finalResult == "1-0" || finalResult == "0-1" || finalResult == "1/2-1/2" else { return }
        for i in 0..<ucis.count {
            let bookKey = ucis[0..<i].joined(separator: " ")
            let moveCoord = ucis[i]
            let side = (i % 2 == 0) ? "white" : "black"
            let outcome: String
            if finalResult == "1-0" { outcome = side == "white" ? "win" : "loss" }
            else if finalResult == "0-1" { outcome = side == "black" ? "win" : "loss" }
            else { outcome = "draw" }
            var bucket = heat[bookKey] ?? [:]
            var slot = bucket[moveCoord] ?? HeatSlot()
            slot.count += 1
            switch outcome {
            case "win": slot.winCount += 1
            case "loss": slot.lossCount += 1
            default: slot.drawCount += 1
            }
            slot.scoreSum += finalEval
            slot.scoreCount += 1
            bucket[moveCoord] = slot
            heat[bookKey] = bucket
        }
        prune(minCount: 1, maxKeys: 800)
        saveHeat()
    }

    func heatSnapshot() -> [String: [String: HeatSlot]] { heat }

    func resetHeat() {
        heat = [:]
        saveHeat()
    }

    func prune(minCount: Int = 1, maxKeys: Int = 800) {
        for (key, moves) in heat {
            var kept: [String: HeatSlot] = [:]
            for (coord, slot) in moves where slot.count >= minCount { kept[coord] = slot }
            if kept.isEmpty { heat.removeValue(forKey: key) } else { heat[key] = kept }
        }
        while heat.count > maxKeys {
            let sorted = heat.keys.sorted { $0.split(separator: " ").count > $1.split(separator: " ").count }
            if let first = sorted.first { heat.removeValue(forKey: first) }
        }
    }

    // MARK: 对局库

    func addGameLib(_ entry: GameLibEntry) {
        gameLib.append(entry)
        saveGameLib()
    }

    func clearGameLib() {
        gameLib = []
        saveGameLib()
    }

    func importGameLib(json: String) -> Int {
        guard let data = json.data(using: .utf8) else { return 0 }
        if let arr = try? decoder.decode([GameLibEntry].self, from: data) {
            let existing = Set(gameLib.map { "\($0.date)|\($0.pgn)" })
            let fresh = arr.filter { !existing.contains("\($0.date)|\($0.pgn)") }
            gameLib.append(contentsOf: fresh)
            saveGameLib()
            return fresh.count
        }
        // 兼容仅含 pgn/moves 的简化 JSON
        if let arr = try? decoder.decode([LegacyGame].self, from: data) {
            for g in arr {
                gameLib.append(GameLibEntry(date: g.date ?? Store.nowText(), white: g.white ?? "-", black: g.black ?? "-", result: g.result ?? "*", plies: g.plies ?? 0, pgn: g.pgn ?? (g.moves ?? "")))
            }
            saveGameLib()
            return arr.count
        }
        return 0
    }

    private struct LegacyGame: Codable {
        var date: String?
        var white: String?
        var black: String?
        var result: String?
        var plies: Int?
        var pgn: String?
        var moves: String?
    }

    func exportGameLibJSON() -> String {
        if let d = try? encoder.encode(gameLib), let s = String(data: d, encoding: .utf8) { return s }
        return "[]"
    }
}
