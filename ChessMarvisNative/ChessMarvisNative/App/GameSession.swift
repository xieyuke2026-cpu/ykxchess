import Foundation
import SwiftUI
import Combine

// MARK: - 数据模型

struct MoveRecord: Identifiable, Equatable {
    let id = UUID()
    let ply: Int
    let san: String
    let uci: String
    let from: Int
    let to: Int
    let pieceCode: Int
    let capturedCode: Int
    let fenAfter: String

    static func == (a: MoveRecord, b: MoveRecord) -> Bool { a.id == b.id }
}

struct TutorInfo {
    var bestSAN: String
    var reason: String
    var depth: Int
    var nodes: UInt64
    var breakdown: [(String, Double)]
}

/// 引擎提示面板的一条结果（内容全部来自本地棋力引擎的真实计算，非对话式生成文案）
struct EngineNote: Identifiable {
    let id = UUID()
    let query: String
    let lines: [String]
}

/// 引擎提示面板的快捷查询项
enum EngineQuery: String, CaseIterable {
    case evaluate = "评估局面"
    case recommend = "推荐着法"
    case candidates = "候选排序"
    case threats = "对方威胁"
}

struct AnalysisMove: Identifiable {
    let id = UUID()
    let ply: Int
    let moveNumber: Int
    let san: String
    let bestSAN: String
    let evalBefore: Double
    let evalAfter: Double
    let bestEval: Double
    let classification: String
    let comment: String
}

struct AnalysisSummary {
    var totalMoves: Int = 0
    var whiteWinRate: Double = 50
    var opening: String = "—"
    var blunders: Int = 0
    var items: [AnalysisMove] = []
}

struct ClockState {
    var enabled = true
    var baseMinutes: Int = 3
    var increment: Int = 2
    var white: Double = 180
    var black: Double = 180

    func time(_ color: Int) -> Double { color == 0 ? white : black }
}

final class StopBox: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var isStopped: Bool { lock.lock(); defer { lock.unlock() }; return value }
    func stop() { lock.lock(); value = true; lock.unlock() }
    func reset() { lock.lock(); value = false; lock.unlock() }
}

struct AIThinkingState {
    var active = false
    var depth = 0
    var nodes: UInt64 = 0
    var nps = 0
    var score = 0
    var elapsed: Double = 0
    var pvSAN: [String] = []
    var fromBook = false
    var log: [String] = []
    var cutoffs = 0
    var ttHits = 0
    var candidates: [RootCandidate] = []
    var title = "AI 正在思考"
}

// MARK: - 对局会话

@MainActor
final class GameSession: ObservableObject {

    enum Mode: String {
        case pve, pvp, endgame

        var title: String {
            switch self {
            case .pve: return "人机对战"
            case .pvp: return "双人对战"
            case .endgame: return "残局训练"
            }
        }
    }

    // 棋盘与状态
    @Published private(set) var board = Board()
    @Published private(set) var status: GameStatus = .playing
    @Published private(set) var records: [MoveRecord] = []
    @Published private(set) var uciHistory: [String] = []
    @Published private(set) var fenHistory: [String] = [Board.initialFEN]
    @Published var mode: Mode = .pve
    @Published var flipped = false
    @Published var difficulty: Int = 2
    @Published var selected: Int? = nil
    @Published var legalTargets: Set<Int> = []
    @Published var lastMove: Move? = nil
    @Published var promotionPending: (from: Int, to: Int)? = nil
    @Published var thinking = AIThinkingState()
    @Published var devMode = false
    @Published var showHeatmap = false
    @Published var tutor: TutorInfo? = nil
    @Published var tutorbusy = false
    @Published var evalHistory: [Double] = []
    @Published var engineNotes: [EngineNote] = []
    @Published var engineBusy = false
    @Published var clock = ClockState()
    @Published var replayMode = false
    @Published var replayIndex = 0
    @Published var analysisRunning = false
    @Published var analysisProgress: Double = 0
    @Published var analysis: AnalysisSummary? = nil
    @Published var analysisIndex: Int = 0
    @Published var toast: String? = nil
    @Published var endgameType: String = "KQK"
    @Published var timeLimitMin: Int = 3
    @Published var timeInc: Int = 2

    let aiColor = 1            // 人类执白，AI 执黑（残局训练同）
    private var searchTask: Task<Void, Never>?
    private var tickTask: Task<Void, Never>?
    private var clockTask: Task<Void, Never>?
    private var currentAI: ChessAI?
    private let stopBox = StopBox()
    private var didRecordHeat = false

    // MARK: - 初始化

    init() {
        difficulty = Store.shared.settings.difficulty
        newGame(mode: .pve)
    }

    var settings: AppSettings { Store.shared.settings }
    var theme: BoardTheme { BoardTheme(rawValue: settings.theme) ?? .classic }
    var isHumanTurn: Bool { mode == .pvp || board.turn != aiColor }
    var sideToMoveName: String { board.turn == 0 ? "白方" : "黑方" }

    // MARK: - 生命周期

    func newGame(mode: Mode, fen: String? = nil, endgame: String? = nil) {
        cancelSearch()
        self.mode = mode
        if let endgame {
            endgameType = endgame
        }
        var start = fen ?? Board.initialFEN
        if mode == .endgame {
            start = GameSession.endgamePreset(endgame ?? endgameType)
        }
        var b = Board()
        _ = b.load(fen: start)
        b.hashHistory = [b.hash]
        board = b
        status = board.status()
        records = []
        uciHistory = []
        fenHistory = [board.fen]
        evalHistory = [Double(Eval.evaluateWhite(board)) / 100.0]
        selected = nil
        legalTargets = []
        lastMove = nil
        promotionPending = nil
        thinking = AIThinkingState()
        tutor = nil
        analysis = nil
        analysisProgress = 0
        replayMode = false
        replayIndex = 0
        didRecordHeat = false
        engineNotes = []
        flipped = (mode == .pvp) ? false : false
        resetClocks()
        startClockTicker()
        showToast(mode == .endgame ? "残局训练开始，把黑王将杀即可获胜！" : "对局开始，祝你好运！", seconds: 4)
        if board.turn == aiColor { startAI() }
    }

    static func endgamePreset(_ type: String) -> String {
        switch type {
        case "KRK": return "8/8/8/4k3/8/8/8/R3K3 w - - 0 1"
        case "KBBK": return "8/8/4k3/8/8/8/4K3/2B2B2 w - - 0 1"
        default: return "8/8/8/4k3/8/8/4Q3/4K3 w - - 0 1"
        }
    }

    static func endgameName(_ type: String) -> String {
        switch type {
        case "KRK": return "单车对单王"
        case "KBBK": return "双象对单王"
        default: return "单后对单王"
        }
    }

    // MARK: - 计时

    func configureClock(minutes: Int, increment: Int) {
        timeLimitMin = minutes
        timeInc = increment
        clock.enabled = minutes > 0
        clock.baseMinutes = minutes
        clock.increment = increment
        resetClocks()
    }

    func resetClocks() {
        let total = Double(max(0, clock.baseMinutes)) * 60
        clock.white = total
        clock.black = total
    }

    private func startClockTicker() {
        clockTask?.cancel()
        clockTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 200_000_000)
                guard let self else { return }
                guard self.clock.enabled, self.status == .playing, !self.replayMode else { continue }
                if self.board.turn == 0 { self.clock.white = max(0, self.clock.white - 0.2) }
                else { self.clock.black = max(0, self.clock.black - 0.2) }
                if self.clock.time(self.board.turn) <= 0 {
                    let winner = 1 - self.board.turn
                    self.status = .checkmate(winner: winner)
                    self.playerLostOnTime(winner: winner)
                }
            }
        }
    }

    private func playerLostOnTime(winner: Int) {
        endClock()
        SoundEngine.shared.play(.gameEnd)
        showToast("\(winner == 0 ? "白方" : "黑方")超时，\(winner == 0 ? "白方" : "黑方")获胜。", seconds: 6)
        finalizeGame()
    }

    private func endClock() { }

    // MARK: - 走子

    func tapSquare(_ sq: Int) {
        guard status == .playing, !replayMode, promotionPending == nil else { return }
        var probe = board
        let legal = probe.generateLegalMoves()
        if let sel = selected {
            if sq == sel { selected = nil; legalTargets = []; return }
            let matches = legal.filter { $0.from == sel && $0.to == sq }
            if !matches.isEmpty {
                if matches.count > 1 && matches.contains(where: { $0.promo != 0 }) {
                    promotionPending = (from: sel, to: sq)
                    selected = nil
                    legalTargets = []
                    return
                }
                if let m = matches.first { commit(m, isUser: true) }
                selected = nil
                legalTargets = []
                return
            }
        }
        if let piece = board.squares[sq] as Int?, piece != 0, Board.color(of: piece) == board.turn {
            selected = sq
            legalTargets = Set(legal.filter { $0.from == sq }.map { $0.to })
        } else {
            selected = nil
            legalTargets = []
        }
    }

    func dragMove(from: Int, to: Int) {
        guard status == .playing, !replayMode, promotionPending == nil else { return }
        var probe = board
        guard let piece = board.squares[from] as Int?, piece != 0, Board.color(of: piece) == board.turn else { return }
        let legal = probe.generateLegalMoves()
        let matches = legal.filter { $0.from == from && $0.to == to }
        guard !matches.isEmpty else {
            selected = nil
            legalTargets = []
            return
        }
        if matches.count > 1 && matches.contains(where: { $0.promo != 0 }) {
            promotionPending = (from: from, to: to)
        } else {
            commit(matches[0], isUser: true)
        }
        selected = nil
        legalTargets = []
    }

    func resolvePromotion(_ type: Int) {
        guard let pending = promotionPending else { return }
        promotionPending = nil
        var probe = board
        let legal = probe.generateLegalMoves()
        if let m = legal.first(where: { $0.from == pending.from && $0.to == pending.to && $0.promo == type }) {
            commit(m, isUser: true)
        }
    }

    func cancelPromotion() { promotionPending = nil }

    func commit(_ move: Move, isUser: Bool) {
        var b = board
        let san = b.san(for: move)
        let pieceCode = b.squares[move.from]
        var captured = 0
        if move.isEP {
            let capSq = move.to + (b.turn == 0 ? -8 : 8)
            captured = b.squares[capSq]
        } else {
            captured = b.squares[move.to]
        }
        b.make(move)
        board = b
        let ply = records.count
        records.append(MoveRecord(ply: ply, san: san, uci: move.uci, from: move.from, to: move.to,
                                  pieceCode: pieceCode, capturedCode: captured, fenAfter: b.fen))
        uciHistory.append(move.uci)
        fenHistory.append(b.fen)
        lastMove = move
        evalHistory.append(Double(Eval.evaluateWhite(b)) / 100.0)
        selected = nil
        legalTargets = []

        // 计时器加秒与切换
        if clock.enabled {
            if b.turn == 0 { clock.black += Double(clock.increment) } else { clock.white += Double(clock.increment) }
        }

        status = b.status()
        playSound(after: b, captured: captured)

        if status != .playing {
            finalizeGame()
            return
        }
        if (mode == .pve || mode == .endgame), board.turn == aiColor { startAI() }
    }

    private func playSound(after b: Board, captured: Int) {
        SoundEngine.shared.enabled = settings.sound
        if b.inCheck(b.turn) { SoundEngine.shared.play(.check); return }
        if captured != 0 { SoundEngine.shared.play(.capture); return }
        SoundEngine.shared.play(.move)
    }

    func undo() {
        cancelSearch()
        guard !records.isEmpty else { return }
        let drop = (mode == .pve || mode == .endgame) ? min(2, records.count) : 1
        if replayMode { exitReplay() }
        records.removeLast(drop)
        uciHistory.removeLast(drop)
        fenHistory.removeLast(drop)
        if evalHistory.count > drop { evalHistory.removeLast(drop) }
        var b = Board()
        _ = b.load(fen: fenHistory.last ?? Board.initialFEN)
        b.hashHistory = [b.hash]
        board = b
        status = board.status()
        lastMove = nil
        selected = nil
        legalTargets = []
        thinking = AIThinkingState()
        didRecordHeat = false
        showToast("已悔棋", seconds: 2)
    }

    // MARK: - 结束与记录

    private func finalizeGame() {
        cancelSearch()
        SoundEngine.shared.play(.gameEnd)
        let result = pgnResult()
        if !didRecordHeat {
            didRecordHeat = true
            if settings.openingHeatEnabled, records.count > 2 {
                Store.shared.recordGameResult(ucis: uciHistory, finalResult: result,
                                              finalEval: evalHistory.last ?? 0)
            }
        }
        if let user = Store.shared.currentUser {
            let outcome: String
            if case .checkmate(let winner) = status { outcome = winner == (aiColor ^ 1) ? "win" : "loss" }
            else if case .stalemate = status { outcome = "draw" }
            else if case .threefold = status { outcome = "draw" }
            else if case .fiftyMove = status { outcome = "draw" }
            else if case .insufficientMaterial = status { outcome = "draw" }
            else { outcome = "draw" }
            let delta = outcome == "win" ? 16 : (outcome == "loss" ? -16 : 0)
            Store.shared.recordResult(result: outcome,
                                      opponent: mode == .pvp ? "本地双人" : "AI·\(OPPONENT_CONFIG[difficulty].label)",
                                      detail: "\(records.count) 步 · \(statusText())",
                                      eloDelta: delta)
            _ = user
        }
        showToast(endMessage(), seconds: 8)
    }

    func pgnResult() -> String {
        if case .checkmate(let winner) = status { return winner == 0 ? "1-0" : "0-1" }
        return "1/2-1/2"
    }

    func statusText() -> String {
        switch status {
        case .playing:
            return board.inCheck(board.turn) ? "\(sideToMoveName)被将军" : "\(sideToMoveName)行棋"
        case .checkmate(let winner):
            return "将杀！\(winner == 0 ? "白方" : "黑方")获胜"
        case .stalemate: return "逼和（僵局）"
        case .fiftyMove: return "五十步和棋"
        case .threefold: return "三次重复局面和棋"
        case .insufficientMaterial: return "子力不足和棋"
        }
    }

    func endMessage() -> String {
        switch status {
        case .checkmate(let winner):
            let humanWon = winner == (aiColor ^ 1)
            if mode == .endgame { return humanWon ? "漂亮！残局训练完成。" : "残局训练结束，AI 守住了。" }
            if mode == .pvp { return "将杀！\(winner == 0 ? "白方" : "黑方")获胜。" }
            return humanWon ? "这局你赢了，下得不错！" : "这局我拿下了，再来一局？"
        case .stalemate: return "逼和，无子可动。"
        case .threefold: return "三次重复局面，判和。"
        case .fiftyMove: return "五十步内无吃子无兵动，判和。"
        case .insufficientMaterial: return "子力不足，判和。"
        case .playing: return ""
        }
    }

    // MARK: - AI 搜索

    func startAI() {
        guard status == .playing, board.turn == aiColor, !thinking.active else { return }
        let cfg = OPPONENT_CONFIG[max(0, min(difficulty, OPPONENT_CONFIG.count - 1))]
        let snapshot = board
        let bookKey = uciHistory.joined(separator: " ")
        let useBook = mode == .pve
        let shouldProbe = mode == .endgame

        let ai = ChessAI(ttSizePower: 15)
        currentAI = ai
        stopBox.reset()
        ai.stopCheck = { [stopBox] in stopBox.isStopped }
        ai.progressHandler = { [weak self] depth, nodes, pv, score in
            Task { @MainActor [weak self] in
                guard let self, self.thinking.active else { return }
                self.thinking.depth = depth
                self.thinking.nodes = nodes
                self.thinking.score = score
                self.thinking.pvSAN = GameSession.pvSAN(board: snapshot, uci: pv)
                self.thinking.nps = self.thinking.elapsed > 0 ? Int(Double(nodes) / self.thinking.elapsed) : Int(nodes)
                self.thinking.title = depth <= 1 ? "AI 正在思考" : "AI 计算中 · 深度 \(depth)"
            }
        }

        thinking = AIThinkingState(active: true, title: "AI 正在思考")
        let started = Date()
        tickTask?.cancel()
        tickTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 100_000_000)
                guard let self else { return }
                guard self.thinking.active else { return }
                self.thinking.elapsed = Date().timeIntervalSince(started)
                self.thinking.nps = self.thinking.elapsed > 0 ? Int(Double(self.thinking.nodes) / self.thinking.elapsed) : self.thinking.nps
            }
        }

        searchTask = Task.detached(priority: .userInitiated) {
            var res: SearchResult
            if shouldProbe, let probe = ai.endgameProbeMove(snapshot) {
                res = SearchResult()
                res.bestMove = probe
                res.bestUCI = probe.uci
                res.bestSAN = snapshot.san(for: probe)
                res.pv = [probe.uci]
                res.pvSAN = [res.bestSAN]
                res.depth = 0
                res.log = ["残局专项探针命中: \(probe.uci)"]
            } else {
                res = ai.search(snapshot, maxDepth: cfg.depth, timeMs: cfg.timeMs,
                                useBook: useBook, bookKey: bookKey,
                                collectCandidates: true, applyNoise: true, config: cfg)
            }
            await MainActor.run { [weak self] in self?.finishAISearch(res, snapshot: snapshot) }
        }
    }

    func cancelSearch() {
        stopBox.stop()
        searchTask?.cancel()
        searchTask = nil
        tickTask?.cancel()
        tickTask = nil
        currentAI?.stopped = true
        currentAI = nil
        if thinking.active { thinking.active = false }
    }

    private func finishAISearch(_ res: SearchResult, snapshot: Board) {
        thinking.active = false
        tickTask?.cancel()
        thinking.depth = res.depth
        thinking.nodes = res.nodes
        thinking.nps = res.nps
        thinking.score = res.score
        thinking.pvSAN = res.pvSAN
        thinking.elapsed = Double(res.timeMs) / 1000.0
        thinking.fromBook = res.fromBook
        thinking.log = res.log
        thinking.cutoffs = res.cutoffs
        thinking.ttHits = res.ttHits
        thinking.candidates = res.candidates.isEmpty ? (res.bestMove != nil ? [RootCandidate(uci: res.bestUCI, san: res.bestSAN, score: res.score)] : []) : res.candidates
        searchTask = nil
        currentAI = nil

        if devMode, let line = res.log.last {
            Bubbles.show(line)
        }
        guard status == .playing else { return }
        if let m = res.bestMove {
            commit(m, isUser: false)
        }
    }

    /// AI 思考期间输出到开发面板的日志
    @Published var devLog: [String] = []

    static func pvSAN(board: Board, uci: [String]) -> [String] {
        var b = board
        var out: [String] = []
        for u in uci.prefix(8) {
            var probe = b
            let legal = probe.generateLegalMoves()
            guard let m = legal.first(where: { $0.uci == u }) else { break }
            out.append(b.san(for: m))
            b.make(m)
        }
        return out
    }

    // MARK: - 提示（教学面板）

    func hint() {
        guard status == .playing, !tutorbusy else { return }
        let snapshot = board
        tutorbusy = true
        tutor = nil
        Task.detached(priority: .userInitiated) {
            let ai = ChessAI(ttSizePower: 13)
            let res = ai.search(snapshot, maxDepth: 6, timeMs: 1200, useBook: false,
                                collectCandidates: true, applyNoise: false, config: nil)
            let info = GameSession.buildTutor(snapshot: snapshot, res: res)
            await MainActor.run { [weak self] in
                self?.tutor = info
                self?.tutorbusy = false
            }
        }
    }

    nonisolated static func buildTutor(snapshot: Board, res: SearchResult) -> TutorInfo {
        var b = snapshot
        let legal = b.generateLegalMoves()
        var reason = "保持子力协调，逐步推进"
        var breakdown: [(String, Double)] = []
        if let m = res.bestMove {
            let isCapture = b.squares[m.to] != 0 || m.isEP
            var after = b
            after.make(m)
            if after.inCheck(after.turn) { reason = "将军施压，迫使对方应对" }
            else if isCapture { reason = "吃子取得子力优势" }
            else if m.castle == 1 { reason = "短易位，改善王的安全并连通车" }
            else if m.castle == 2 { reason = "长易位，王更安全且车活跃" }
            else if m.promo != 0 { reason = "兵升变，直接转化为子力优势" }
            else if abs(res.score) > 250 { reason = res.score > 0 ? "扩大领先优势的关键着手" : "顽强防守的最佳应对" }
            else if [27, 28, 35, 36].contains(m.to) { reason = "占据中心格子，控制关键线路" }
            breakdown = GameSession.breakdownFor(after)
        }
        _ = legal
        return TutorInfo(bestSAN: res.bestSAN.isEmpty ? "无可用走法" : "推荐：" + res.bestSAN,
                         reason: "\(reason)（深度 \(res.depth)，节点 \(res.nodes)）",
                         depth: res.depth, nodes: res.nodes, breakdown: breakdown)
    }

    nonisolated static func breakdownFor(_ b: Board) -> [(String, Double)] {
        let d = dims(b)
        return [
            ("子力", Double(d.material) / 100.0),
            ("位置", Double(d.position) / 100.0),
            ("兵结构", Double(d.pawns) / 100.0),
            ("王安全", Double(d.king) / 100.0),
            ("主动权", Double(d.initiative) / 100.0)
        ]
    }

    nonisolated static func dims(_ b: Board) -> (material: Int, position: Int, pawns: Int, king: Int, initiative: Int) {
        let ph = Eval.phase(b)
        let endgame = Eval.isEndgame(b)
        var whiteMat = 0, blackMat = 0, whitePos = 0, blackPos = 0
        for sq in 0..<64 {
            let pc = b.squares[sq]
            if pc == 0 { continue }
            let t = Board.type(of: pc)
            let v = Eval.pieceValueAtPhase(t, ph)
            let pv = Eval.posValue(pc, sq, endgame, ph)
            if Board.color(of: pc) == 0 { whiteMat += v; whitePos += pv } else { blackMat += v; blackPos += pv }
        }
        let position = whitePos - blackPos + Eval.pieceCentralization(b, endgame)
        let pawns = Eval.pawnStructure(b, endgame)
        var king = Eval.kingSafety(b, b.kingSquare(0)) - Eval.kingSafety(b, b.kingSquare(1))
        king = Int(Double(king) * EvalWeights.kingSafety)
        let initiative = Eval.mobility(b, 0) - Eval.mobility(b, 1) + Eval.spaceControl(b) + Eval.pawnPushBonus(b)
        return (whiteMat - blackMat, position, pawns, king, initiative)
    }

    // MARK: - 棋盘热力图

    func heatValues() -> [Double] {
        var values = [Double](repeating: 0, count: 64)
        for sq in 0..<64 {
            let pc = board.squares[sq]
            if pc == 0 { continue }
            let n = Double(Eval.attacksCount(board, sq, pc))
            let t = Board.type(of: pc)
            let weight: Double = (t == PieceType.pawn || t == PieceType.king) ? 0.6 : 1.0
            let sign: Double = Board.color(of: pc) == 0 ? 1 : -1
            values[sq] += sign * n * weight
        }
        for (i, sq) in pawnAttackSquares(board, 0).enumerated() { _ = i; values[sq] -= 0.5 }
        for sq in pawnAttackSquares(board, 1) { values[sq] += 0.5 }
        let maxAbs = max(1.0, values.map { abs($0) }.max() ?? 1.0)
        return values.map { $0 / maxAbs }
    }

    private func pawnAttackSquares(_ b: Board, _ color: Int) -> [Int] {
        let code = color == 0 ? 1 : 7
        var out: [Int] = []
        for sq in 0..<64 where b.squares[sq] == code {
            let r = Board.rankOf(sq), f = Board.fileOf(sq)
            let nr = r + (color == 0 ? 1 : -1)
            if nr < 0 || nr > 7 { continue }
            for df in [-1, 1] {
                let nf = f + df
                if nf < 0 || nf > 7 { continue }
                out.append(nr * 8 + nf)
            }
        }
        return out
    }

    // MARK: - 局势评估聚合

    var evalPawns: Double { evalHistory.last ?? 0 }

    var evalVerdict: String {
        let e = evalPawns
        if abs(e) < 0.4 { return "均势" }
        if e > 3.0 { return "白方胜势" }
        if e > 1.2 { return "白方优势" }
        if e > 0.4 { return "白方稍优" }
        if e < -3.0 { return "黑方胜势" }
        if e < -1.2 { return "黑方优势" }
        return "黑方稍优"
    }

    var capturedByWhite: [Int] { records.filter { $0.ply % 2 == 0 }.map { $0.capturedCode }.filter { $0 != 0 } }
    var capturedByBlack: [Int] { records.filter { $0.ply % 2 == 1 }.map { $0.capturedCode }.filter { $0 != 0 } }

    // MARK: - 回放

    func enterReplay() {
        replayMode = true
        replayIndex = 0
    }

    func exitReplay() {
        replayMode = false
        replayIndex = records.count
        var b = Board()
        _ = b.load(fen: fenHistory.last ?? Board.initialFEN)
        b.hashHistory = [b.hash]
        board = b
    }

    /// 回放期间棋盘展示用 FEN
    var displayFEN: String {
        if replayMode { return fenHistory[min(replayIndex, fenHistory.count - 1)] }
        return board.fen
    }

    func displayBoard() -> Board {
        var b = Board()
        _ = b.load(fen: displayFEN)
        return b
    }

    func replay(to index: Int) {
        guard replayMode else { return }
        replayIndex = max(0, min(index, records.count))
    }

    func replayStep(_ delta: Int) { replay(to: replayIndex + delta) }

    // MARK: - 导入导出

    func pgnText() -> String {
        let white = Store.shared.currentUser?.username ?? "Player"
        let black: String
        switch mode {
        case .pve: black = "ChessMarvis AI (\(OPPONENT_CONFIG[difficulty].label))"
        case .pvp: black = "Player 2"
        case .endgame: black = "ChessMarvis AI (残局)"
        }
        let start = fenHistory.first
        let base = (start == Board.initialFEN) ? nil : start
        return Board.buildPGN(startFEN: base, sanMoves: records.map { $0.san },
                              result: pgnResult(), white: white, black: black,
                              event: "ChessMarvisNative", date: GameSession.pgnDate())
    }

    static func pgnDate() -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d.%02d.%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1)
    }

    func fenText() -> String { displayFEN }

    @discardableResult
    func loadFEN(_ fen: String) -> Bool {
        var b = Board()
        guard b.load(fen: fen) else { return false }
        cancelSearch()
        b.hashHistory = [b.hash]
        board = b
        status = b.status()
        records = []
        uciHistory = []
        fenHistory = [b.fen]
        evalHistory = [Double(Eval.evaluateWhite(b)) / 100.0]
        replayMode = false
        analysis = nil
        didRecordHeat = false
        resetClocks()
        showToast("已加载 FEN 局面", seconds: 3)
        if board.turn == aiColor, mode != .pvp { startAI() }
        return true
    }

    func importPGN(_ text: String) {
        let parsed = Board.parsePGN(text)
        guard let replayed = Board.replay(startFEN: parsed.fen, sanMoves: parsed.san) else {
            showToast("PGN 解析失败", seconds: 4)
            return
        }
        cancelSearch()
        var b = Board()
        _ = b.load(fen: parsed.fen ?? Board.initialFEN)
        board = b
        records = []
        uciHistory = []
        fenHistory = [b.fen]
        var probe = b
        for san in parsed.san {
            guard let m = probe.move(fromSAN: san) else { break }
            let s = probe.san(for: m)
            let cap = m.isEP ? 0 : probe.squares[m.to]
            let pc = probe.squares[m.from]
            probe.make(m)
            records.append(MoveRecord(ply: records.count, san: s, uci: m.uci, from: m.from, to: m.to,
                                      pieceCode: pc, capturedCode: cap, fenAfter: probe.fen))
            uciHistory.append(m.uci)
            fenHistory.append(probe.fen)
        }
        board = probe
        status = board.status()
        evalHistory = fenHistory.map { f in
            var t = Board()
            _ = t.load(fen: f)
            return Double(Eval.evaluateWhite(t)) / 100.0
        }
        _ = replayed
        showToast("已导入 PGN，共 \(records.count) 步", seconds: 4)
    }

    // MARK: - 复盘分析

    func runAnalysis() {
        guard !analysisRunning, records.count > 0 else { return }
        analysisRunning = true
        analysisProgress = 0
        let fens = fenHistory
        let sans = records.map { $0.san }
        let outcome = pgnResult()
        Task.detached(priority: .userInitiated) {
            var items: [AnalysisMove] = []
            var blunders = 0
            var evals: [Double] = []
            let ai = ChessAI(ttSizePower: 13)
            for ply in 0..<sans.count {
                var b = Board()
                _ = b.load(fen: fens[ply])
                let before = Double(Eval.evaluateWhite(b)) / 100.0
                let res = ai.search(b, maxDepth: 8, timeMs: 280, useBook: false,
                                    collectCandidates: false, applyNoise: false, config: nil)
                let bestEval = Double(res.score) / 100.0 * (b.turn == 0 ? 1 : -1)
                var after = b
                if let m = after.move(fromSAN: sans[ply]) { after.make(m) }
                let afterEval = Double(Eval.evaluateWhite(after)) / 100.0
                let loss = (b.turn == 0 ? (bestEval - afterEval) : (afterEval - bestEval))
                let cls: String
                let comment: String
                if loss < 0.35 { cls = "最佳"; comment = "与引擎首选一致，保持着法。" }
                else if loss < 1.0 { cls = "良好"; comment = "稍有退让，但仍在可控范围。" }
                else if loss < 2.5 { cls = "失误"; comment = "错失更好着法，给对方留下机会。" }
                else {
                    cls = "严重失误"; comment = "明显漏着，局势因此逆转。"
                    blunders += 1
                }
                evals.append(afterEval)
                items.append(AnalysisMove(ply: ply, moveNumber: ply / 2 + 1, san: sans[ply],
                                          bestSAN: res.bestSAN.isEmpty ? "-" : res.bestSAN,
                                          evalBefore: before, evalAfter: afterEval, bestEval: bestEval,
                                          classification: cls, comment: comment))
                let prog = Double(ply + 1) / Double(sans.count)
                await MainActor.run { [weak self] in self?.analysisProgress = prog }
            }
            let avg = evals.isEmpty ? 0 : evals.reduce(0, +) / Double(evals.count)
            let winRate = 100.0 / (1.0 + exp(-avg / 2.2))
            let summary = AnalysisSummary(totalMoves: sans.count,
                                          whiteWinRate: winRate,
                                          opening: GameSession.openingName(fens.first == Board.initialFEN ? ([] as [String]) : []),
                                          blunders: blunders,
                                          items: items)
            _ = outcome
            await MainActor.run { [weak self] in
                guard let self else { return }
                self.analysis = summary
                self.analysisRunning = false
                self.analysisIndex = 0
            }
        }
    }

    nonisolated static func openingName(_ ucis: [String]) -> String {
        guard let first = ucis.first else { return "标准开局" }
        let map: [String: String] = [
            "e2e4": "王兵开局", "d2d4": "后兵开局", "g1f3": "列蒂开局", "c2c4": "英国式开局", "b2b3": "拉尔森开局"
        ]
        var name = map[first] ?? "非主流开局"
        if ucis.count >= 2 {
            let pair = "\(ucis[0]) \(ucis[1])"
            let sub: [String: String] = [
                "e2e4 e7e5": "开放性开局", "e2e4 c7c5": "西西里防御", "e2e4 e7e6": "法兰西防御",
                "e2e4 c7c6": "卡罗康防御", "e2e4 d7d5": "斯堪的纳维亚防御", "e2e4 g8f6": "阿廖欣防御",
                "d2d4 d7d5": "封闭性开局", "d2d4 g8f6": "印度防御体系", "c2c4 e7e5": "英国式·反向西西里"
            ]
            if let s = sub[pair] { name = s }
        }
        return name
    }

    // MARK: - AI 对话

    // MARK: - 引擎提示（全部为本地棋力引擎的真实计算结果，不含任何对话式伪装）

    /// 快捷查询入口
    func runEngineQuery(_ q: EngineQuery) {
        guard status == .playing else { return }
        switch q {
        case .evaluate:
            push(engineEvaluate())
        case .threats:
            push(engineThreats())
        case .recommend, .candidates:
            guard !engineBusy else { return }
            engineBusy = true
            let snapshot = board
            Task.detached(priority: .userInitiated) {
                let ai = ChessAI(ttSizePower: 13)
                let res = ai.search(snapshot, maxDepth: 6, timeMs: 1200, useBook: false,
                                    collectCandidates: true, applyNoise: false, config: nil)
                let note = GameSession.buildEngineNote(query: q, snapshot: snapshot, res: res)
                await MainActor.run { [weak self] in
                    self?.push(note)
                    self?.engineBusy = false
                }
            }
        }
    }

    private func push(_ note: EngineNote) {
        engineNotes.insert(note, at: 0)
        if engineNotes.count > 6 { engineNotes.removeLast(engineNotes.count - 6) }
    }

    /// 静态评估：直接读取引擎评分与结构化维度
    private func engineEvaluate() -> EngineNote {
        let d = GameSession.dims(board)
        let phase = Eval.phase(board)
        let phaseName: String = phase < 0.25 ? "残局" : (phase < 0.55 ? "中局" : "开局")
        let side = board.turn == 0 ? "白方" : "黑方"
        let legal = board.generateLegalMoves().count
        let inCheck = board.inCheck(board.turn) ? "是" : "否"
        return EngineNote(query: EngineQuery.evaluate.rawValue, lines: [
            String(format: "评估值：%+.2f 兵（%@）", evalPawns, evalVerdict),
            String(format: "子力：%+.2f", Double(d.material) / 100.0),
            String(format: "位置：%+.2f", Double(d.position) / 100.0),
            String(format: "兵结构：%+.2f", Double(d.pawns) / 100.0),
            String(format: "王安全：%+.2f", Double(d.king) / 100.0),
            String(format: "主动权：%+.2f", Double(d.initiative) / 100.0),
            "行棋方：\(side)　合法着法：\(legal) 个　被将军：\(inCheck)",
            String(format: "局面阶段：%@（phase %.2f）", phaseName, phase)
        ])
    }

    /// 威胁扫描：遍历对方全部合法着法的静态交换收益（阈值 0.80 兵）
    private func engineThreats() -> EngineNote {
        var b = board
        b.turn = 1 - b.turn
        let replies = b.generateLegalMoves()
        var scored: [(String, Int)] = []
        for m in replies {
            let g = SEE.gain(b, m)
            if g >= 80 { scored.append((b.san(for: m), g)) }
        }
        scored.sort { $0.1 > $1.1 }
        var lines = scored.prefix(5).map { String(format: "%@　可获利 %+.2f 兵", $0.0, Double($0.1) / 100.0) }
        if lines.isEmpty { lines = ["未发现对方有可直接获利的着法（阈值 0.80 兵）"] }
        lines.append("共扫描对方 \(replies.count) 个合法着法")
        return EngineNote(query: EngineQuery.threats.rawValue, lines: lines)
    }

    /// 搜索结果转面板文本（由后台引擎产出，此处只做格式化）
    nonisolated static func buildEngineNote(query: EngineQuery, snapshot: Board, res: SearchResult) -> EngineNote {
        switch query {
        case .recommend:
            var lines: [String] = []
            lines.append("推荐着法：\(res.bestSAN.isEmpty ? "无可用着法" : res.bestSAN)")
            lines.append(String(format: "评分：%+.2f 兵　搜索深度：%d　节点：%llu",
                                Double(res.score) / 100.0, res.depth, res.nodes))
            if !res.pvSAN.isEmpty { lines.append("主要变例：" + res.pvSAN.prefix(6).joined(separator: " ")) }
            let info = buildTutor(snapshot: snapshot, res: res)
            lines.append("判断依据：" + info.reason)
            if !info.breakdown.isEmpty {
                lines.append(info.breakdown.map { String(format: "%@ %+.2f", $0.0, $0.1) }.joined(separator: "　"))
            }
            return EngineNote(query: query.rawValue, lines: lines)
        case .candidates:
            var lines: [String] = []
            for (i, c) in res.candidates.prefix(6).enumerated() {
                lines.append(String(format: "%d. %@　评分 %+.2f 兵", i + 1, c.san, Double(c.score) / 100.0))
            }
            if lines.isEmpty { lines = ["引擎未返回候选着法"] }
            lines.append(String(format: "深度：%d　节点：%llu　置换表命中：%d", res.depth, res.nodes, res.ttHits))
            return EngineNote(query: query.rawValue, lines: lines)
        default:
            return EngineNote(query: query.rawValue, lines: [String(format: "%+.2f 兵", Double(res.score) / 100.0)])
        }
    }

    // MARK: - Toast

    func showToast(_ text: String, seconds: Double = 3) {
        toast = text
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if self?.toast == text { self?.toast = nil }
        }
    }
}

// MARK: - 全局气泡（开发者面板复用）

@MainActor
final class Bubbles: ObservableObject {
    static let shared = Bubbles()
    @Published var text: String? = nil
    private var task: Task<Void, Never>?

    func say(_ text: String, seconds: Double = 3) {
        self.text = text
        task?.cancel()
        task = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            self?.text = nil
        }
    }
}

extension Bubbles {
    static func show(_ text: String) { Bubbles.shared.say(text) }
}
