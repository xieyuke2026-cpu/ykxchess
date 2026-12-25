import Foundation

// =====================================================================
// Verifier — 引擎自检（perft 精确比对 + AI 自我对弈健壮性）
// 供 AI 测试台与命令行自检共用，全部为纯计算，无 UI 依赖
// =====================================================================

public struct PerftExpectation {
    public let depth: Int
    public let nodes: UInt64
    public init(_ depth: Int, _ nodes: UInt64) { self.depth = depth; self.nodes = nodes }
}

public struct PerftCase {
    public let name: String
    public let fen: String
    public let expectations: [PerftExpectation]
    public init(name: String, fen: String, expectations: [PerftExpectation]) {
        self.name = name; self.fen = fen; self.expectations = expectations
    }
}

public struct PerftLine {
    public let caseName: String
    public let depth: Int
    public let expected: UInt64
    public let actual: UInt64
    public let seconds: Double
    public var pass: Bool { expected == actual }
    public var line: String {
        let nps = seconds > 0 ? Double(actual) / seconds : 0
        return "\(pass ? "PASS" : "FAIL")  \(caseName)  depth=\(depth)  期望=\(expected)  实测=\(actual)  \(String(format: "%.2fs", seconds))  \(String(format: "%.0f", nps))nps"
    }
}

public struct SelfPlayReport {
    public var plies: Int = 0
    public var illegal: Int = 0
    public var result: String = "*"
    public var statusText: String = ""
    public var finalFEN: String = ""
    public var pgnRoundTripOK: Bool = false
    public var sanSequence: String = ""
    public var log: [String] = []
}

public enum Verifier {

    // MARK: 标准 perft 用例（与验收基准一致）

    public static func standardPerftCases() -> [PerftCase] {
        [
            PerftCase(name: "初始局面", fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
                      expectations: [PerftExpectation(1, 20), PerftExpectation(2, 400),
                                     PerftExpectation(3, 8902), PerftExpectation(4, 197281),
                                     PerftExpectation(5, 4865609)]),
            PerftCase(name: "Kiwipete", fen: "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
                      expectations: [PerftExpectation(1, 48), PerftExpectation(2, 2039),
                                     PerftExpectation(3, 97862), PerftExpectation(4, 4085603)]),
            PerftCase(name: "局面3", fen: "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
                      expectations: [PerftExpectation(1, 14), PerftExpectation(2, 191),
                                     PerftExpectation(3, 2812), PerftExpectation(4, 43238)]),
            PerftCase(name: "局面4", fen: "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
                      expectations: [PerftExpectation(1, 6), PerftExpectation(2, 264),
                                     PerftExpectation(3, 9467), PerftExpectation(4, 422333)]),
            PerftCase(name: "局面5", fen: "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
                      expectations: [PerftExpectation(1, 44), PerftExpectation(2, 1486),
                                     PerftExpectation(3, 62379), PerftExpectation(4, 2103487)])
        ]
    }

    /// 跑完整 perft 表；progress 回调用于 UI 实时显示
    public static func runStandardPerft(progress: ((PerftLine) -> Void)? = nil) -> [PerftLine] {
        var out: [PerftLine] = []
        for c in standardPerftCases() {
            guard let base = Board(fen: c.fen) else {
                out.append(PerftLine(caseName: c.name, depth: 0, expected: 1, actual: 0, seconds: 0))
                continue
            }
            for e in c.expectations {
                var b = base
                let t0 = Date()
                let got = b.perft(e.depth)
                let dt = Date().timeIntervalSince(t0)
                let line = PerftLine(caseName: c.name, depth: e.depth, expected: e.nodes, actual: got, seconds: dt)
                out.append(line)
                progress?(line)
            }
        }
        return out
    }

    // MARK: AI 自我对弈健壮性

    /// 指定难度自我对弈（双方同难度），检测非法走法与崩溃，并做 PGN 往返校验
    public static func selfPlay(difficulty: Int = 2,
                                maxPlies: Int = 120,
                                progress: ((Int, String) -> Void)? = nil) -> SelfPlayReport {
        var report = SelfPlayReport()
        let idx = max(0, min(difficulty, OPPONENT_CONFIG.count - 1))
        let cfg = OPPONENT_CONFIG[idx]
        report.log.append("自我对弈：难度「\(cfg.label)」 depth=\(cfg.depth) timeMs=\(cfg.timeMs) 上限 \(maxPlies) 半步")

        guard var game = Board(fen: Board.initialFEN) else {
            report.log.append("初始局面构造失败")
            return report
        }
        var uciHistory: [String] = []
        var sanHistory: [String] = []

        while report.plies < maxPlies {
            var probe = game
            let legal = probe.generateLegalMoves()
            if legal.isEmpty { break }
            let legalUCI = Set(legal.map { $0.uci })

            let ai = ChessAI(ttSizePower: 15)
            let res = ai.search(game, maxDepth: cfg.depth, timeMs: cfg.timeMs,
                                useBook: false, collectCandidates: false,
                                applyNoise: true, config: cfg)
            guard let mv = res.bestMove else {
                report.log.append("第 \(report.plies + 1) 半步引擎未返回走法，终止")
                break
            }
            if !legalUCI.contains(mv.uci) {
                report.illegal += 1
                report.log.append("非法走法：\(mv.uci)（合法数 \(legal.count)）")
                break
            }
            let san = game.san(for: mv)
            game.make(mv)
            uciHistory.append(mv.uci)
            sanHistory.append(san)
            report.plies += 1
            if report.plies % 10 == 0 {
                progress?(report.plies, "\(san) · \(uciHistory.count) 半步")
            }
            let st = game.status()
            if st != .playing {
                report.statusText = describe(st, game: game)
                break
            }
        }

        if report.statusText.isEmpty {
            let st = game.status()
            report.statusText = describe(st, game: game)
        }
        report.result = "\(uciHistory.count) 半步 · 非法 \(report.illegal)"
        report.finalFEN = game.fen
        report.sanSequence = sanHistory.joined(separator: " ")

        // PGN 往返：生成 → 解析 → 重放，比对终局 FEN
        let pgn = Board.buildPGN(startFEN: nil, sanMoves: sanHistory, result: "*",
                                 white: "AI-W", black: "AI-B", event: "SelfPlay",
                                 date: "2026.10.01")
        let parsed = Board.parsePGN(pgn)
        if let rp = Board.replay(startFEN: nil, sanMoves: parsed.san) {
            report.pgnRoundTripOK = (rp.board.fen == game.fen) && (parsed.san.count == sanHistory.count)
            report.log.append("PGN 往返：解析 \(parsed.san.count) 步，重放终局\(report.pgnRoundTripOK ? "一致" : "不一致")")
        } else {
            report.log.append("PGN 往返：重放失败")
        }
        report.log.append("将杀/终局状态：\(report.statusText)")
        report.log.append("终局 FEN：\(game.fen)")
        return report
    }

    /// 双难度左右互搏（左侧执白，右侧执黑），返回胜负统计
    public static func match(leftDifficulty: Int, rightDifficulty: Int,
                             maxPlies: Int = 120,
                             progress: ((Int, String) -> Void)? = nil) -> SelfPlayReport {
        var report = SelfPlayReport()
        let li = max(0, min(leftDifficulty, OPPONENT_CONFIG.count - 1))
        let ri = max(0, min(rightDifficulty, OPPONENT_CONFIG.count - 1))
        let lcfg = OPPONENT_CONFIG[li]
        let rcfg = OPPONENT_CONFIG[ri]
        report.log.append("双难度对战：白=\(lcfg.label) vs 黑=\(rcfg.label)，上限 \(maxPlies) 半步")

        guard var game = Board(fen: Board.initialFEN) else { return report }
        var sanHistory: [String] = []

        while report.plies < maxPlies {
            var probe = game
            let legal = probe.generateLegalMoves()
            if legal.isEmpty { break }
            let legalUCI = Set(legal.map { $0.uci })
            let cfg = game.turn == 0 ? lcfg : rcfg
            let ai = ChessAI(ttSizePower: 15)
            let res = ai.search(game, maxDepth: cfg.depth, timeMs: cfg.timeMs,
                                useBook: false, collectCandidates: false,
                                applyNoise: true, config: cfg)
            guard let mv = res.bestMove else { break }
            if !legalUCI.contains(mv.uci) {
                report.illegal += 1
                report.log.append("非法走法：\(mv.uci)")
                break
            }
            sanHistory.append(game.san(for: mv))
            game.make(mv)
            report.plies += 1
            if report.plies % 10 == 0 { progress?(report.plies, sanHistory.last ?? "") }
            if game.status() != .playing { break }
        }
        let st = game.status()
        report.statusText = describe(st, game: game)
        if case .checkmate(let w) = st { report.result = w == 0 ? "白方胜（\(lcfg.label)）" : "黑方胜（\(rcfg.label)）" }
        else { report.result = "和棋 / 未分胜负" }
        report.finalFEN = game.fen
        report.sanSequence = sanHistory.joined(separator: " ")
        report.log.append("结果：\(report.result)")
        return report
    }

    /// 简易 ELO 自测：以「普通」为基准，用低难度对手的期望胜率粗估
    public static func estimateELO(wins: Int, draws: Int, losses: Int, opponentELO: Int = 1200) -> Int {
        let n = wins + draws + losses
        guard n > 0 else { return 0 }
        let score = (Double(wins) + Double(draws) * 0.5) / Double(n)
        let clamped = min(0.99, max(0.01, score))
        let delta = -400.0 * log10(1.0 / clamped - 1.0)
        return Int((Double(opponentELO) + delta).rounded())
    }

    public static func describe(_ st: GameStatus, game: Board) -> String {
        switch st {
        case .playing: return game.inCheck(game.turn) ? "进行中（\(game.turn == 0 ? "白" : "黑")方被将军）" : "进行中"
        case .checkmate(let w): return "将杀：\(w == 0 ? "白方" : "黑方")获胜"
        case .stalemate: return "逼和（僵局）"
        case .fiftyMove: return "五十步和棋"
        case .threefold: return "三次重复局面和棋"
        case .insufficientMaterial: return "子力不足和棋"
        }
    }
}
