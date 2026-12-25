import Foundation

// =====================================================================
// ChessAI — 原生 Swift 国际象棋 AI 引擎
// 迭代加深 / negamax / alpha-beta(PVS) / 静态搜索 / 置换表 /
// killer + history 启发 / MVV-LVA / SEE / 双套 MG-EG 评估 / 开局库 / 残局知识
// =====================================================================

public struct OpponentConfig {
    public let depth: Int
    public let timeMs: Int
    public let label: String
    public let blunderRate: Double
    public let evalNoise: Int
    public let pickTopN: Int
    public let bookWidth: Int
}

public let OPPONENT_CONFIG: [OpponentConfig] = [
    OpponentConfig(depth: 2,  timeMs: 300,   label: "入门", blunderRate: 0.28, evalNoise: 120, pickTopN: 3, bookWidth: 1),
    OpponentConfig(depth: 3,  timeMs: 500,   label: "简单", blunderRate: 0.14, evalNoise: 60,  pickTopN: 3, bookWidth: 2),
    OpponentConfig(depth: 5,  timeMs: 3000,  label: "普通", blunderRate: 0.04, evalNoise: 20,  pickTopN: 2, bookWidth: 0),
    OpponentConfig(depth: 8,  timeMs: 8000,  label: "困难", blunderRate: 0,    evalNoise: 0,   pickTopN: 1, bookWidth: 0),
    OpponentConfig(depth: 10, timeMs: 12000, label: "大师", blunderRate: 0,    evalNoise: 0,   pickTopN: 1, bookWidth: 0)
]

public let MATE_SCORE = 30000
public let INF = 1000000

public struct RootCandidate {
    public let uci: String
    public let san: String
    public let score: Int
}

public struct SearchResult {
    public var bestMove: Move?
    public var bestUCI: String = ""
    public var bestSAN: String = ""
    public var score: Int = 0
    public var depth: Int = 0
    public var nodes: UInt64 = 0
    public var timeMs: Int = 0
    public var nps: Int = 0
    public var pv: [String] = []
    public var pvSAN: [String] = []
    public var candidates: [RootCandidate] = []
    public var cutoffs: Int = 0
    public var ttHits: Int = 0
    public var log: [String] = []
    public var fromBook: Bool = false
}

// MARK: - 评估
public enum Eval {

    public static func phase(_ b: Board) -> Double {
        var ph = 0.0
        for pc in b.squares where pc != 0 {
            switch Board.type(of: pc) {
            case PieceType.knight, PieceType.bishop: ph += 1
            case PieceType.rook: ph += 2
            case PieceType.queen: ph += 4
            default: break
            }
        }
        return min(1.0, ph / 24.0)
    }

    public static func isEndgame(_ b: Board) -> Bool {
        var w = 0, bl = 0
        for pc in b.squares where pc != 0 {
            let t = Board.type(of: pc)
            if t == PieceType.king { continue }
            let v = PIECE_VAL[PieceType.names[t]] ?? 0
            if Board.color(of: pc) == 0 { w += v } else { bl += v }
        }
        return min(w, bl) < 1800
    }

    public static func pieceValueAtPhase(_ t: Int, _ ph: Double) -> Int {
        let key = PieceType.names[t]
        let mg = PIECE_VAL_MG[key] ?? 0
        let eg = PIECE_VAL_EG[key] ?? 0
        return Int((Double(mg) * ph + Double(eg) * (1 - ph)).rounded())
    }

    /// 与原 posValue 完全一致：白用 table[r][c]，黑用 table[7-r][c]（r 为 FEN 行序，0 = 第8横线）
    public static func posValue(_ pc: Int, _ sq: Int, _ endgame: Bool, _ ph: Double) -> Int {
        let t = Board.type(of: pc)
        let key = PieceType.names[t]
        guard let mgTable = POS_TABLE[key] else { return 0 }
        let egTable = POS_END_TABLE[key]
        let rank = Board.rankOf(sq), file = Board.fileOf(sq)
        let white = Board.color(of: pc) == 0
        let r = white ? 7 - rank : rank
        let mgV = mgTable[r][file]
        guard let eg = egTable else { return mgV }
        let egV = eg[r][file]
        return Int((Double(mgV) * ph + Double(egV) * (1 - ph)).rounded())
    }

    public static func pieceCentralization(_ b: Board, _ endgame: Bool) -> Int {
        var score = 0
        for sq in 0..<64 {
            let pc = b.squares[sq]
            if pc == 0 { continue }
            let t = Board.type(of: pc)
            if t != PieceType.knight && t != PieceType.bishop && t != PieceType.queen { continue }
            let r = Double(Board.rankOf(sq)), c = Double(Board.fileOf(sq))
            let dist = abs(3.5 - r) + abs(3.5 - c)
            let w: Int
            if dist <= 1.5 { w = 4 } else if dist <= 3 { w = 2 } else { w = 0 }
            if w > 0 {
                let bonus = endgame ? w * 4 : w * 2
                score += Board.color(of: pc) == 0 ? bonus : -bonus
            }
        }
        return score
    }

    public static func kingEndgameActivity(_ sq: Int) -> Int {
        let dist = abs(3.5 - Double(Board.rankOf(sq))) + abs(3.5 - Double(Board.fileOf(sq)))
        return max(0, Int(14 - dist * 2))
    }

    public static func pawnStructure(_ b: Board, _ endgame: Bool) -> Int {
        var score = 0
        for color in 0..<2 {
            let pawnCode = color == 0 ? 1 : 7
            var files = [Int](repeating: 0, count: 8)
            var squares: [Int] = []
            for sq in 0..<64 where b.squares[sq] == pawnCode {
                files[Board.fileOf(sq)] += 1
                squares.append(sq)
            }
            var s = 0
            for f in 0..<8 {
                if files[f] > 1 { s -= 14 * (files[f] - 1) }
                if files[f] > 0 {
                    let left = f > 0 ? files[f - 1] : 0
                    let right = f < 7 ? files[f + 1] : 0
                    if left == 0 && right == 0 { s -= 16 }
                }
            }
            for sq in squares {
                let f = Board.fileOf(sq), r = Board.rankOf(sq)
                let dir = color == 0 ? 1 : -1
                var blocked = false
                var rr = r + dir
                while rr >= 0, rr < 8 {
                    for df in [-1, 0, 1] {
                        let nf = f + df
                        if nf < 0 || nf > 7 { continue }
                        let other = color == 0 ? 7 : 1
                        if b.squares[rr * 8 + nf] == other { blocked = true }
                    }
                    rr += dir
                }
                if !blocked {
                    let advance = color == 0 ? r : 7 - r
                    s += 8 + advance * (endgame ? 6 : 3)
                }
            }
            score += color == 0 ? s : -s
        }
        return score
    }

    public static func kingSafety(_ b: Board, _ color: Int) -> Int {
        let k = b.kingSquare(color)
        if k < 0 { return 0 }
        let kr = Board.rankOf(k), kf = Board.fileOf(k)
        var shield = 0
        let dir = color == 0 ? 1 : -1
        let pawnCode = color == 0 ? 1 : 7
        for df in -1...1 {
            let f = kf + df
            if f < 0 || f > 7 { continue }
            for step in 1...2 {
                let r = kr + dir * step
                if r < 0 || r > 7 { continue }
                if b.squares[r * 8 + f] == pawnCode { shield += (step == 1 ? 12 : 6); break }
            }
        }
        var penalty = 0
        if b.squares[k] != 0 {
            let dr = abs(3.5 - Double(kr)), dc = abs(3.5 - Double(kf))
            if dr + dc <= 1.5 { shield += 8 }
            _ = dc
            penalty = dr < 1.5 ? 0 : 0
        }
        return shield - penalty
    }

    public static func mobility(_ b: Board, _ color: Int) -> Int {
        var count = 0
        for sq in 0..<64 {
            let pc = b.squares[sq]
            if pc == 0 || Board.color(of: pc) != color { continue }
            let t = Board.type(of: pc)
            if t == PieceType.pawn || t == PieceType.king { continue }
            count += attacksCount(b, sq, pc)
        }
        return min(EvalWeights.mobilityCap, count) * EvalWeights.mobilityPerMove
    }

    /// 该子的攻击目标数（不区分是否被占据，仅用于机动性统计，开销低）
    public static func attacksCount(_ b: Board, _ sq: Int, _ pc: Int) -> Int {
        let t = Board.type(of: pc)
        let color = Board.color(of: pc)
        let r = Board.rankOf(sq), f = Board.fileOf(sq)
        var n = 0
        if t == PieceType.knight || t == PieceType.king {
            let offsets: [(Int, Int)] = t == PieceType.knight
                ? [(1,2),(2,1),(2,-1),(1,-2),(-1,-2),(-2,-1),(-2,1),(-1,2)]
                : [(1,0),(1,1),(0,1),(-1,1),(-1,0),(-1,-1),(0,-1),(1,-1)]
            for (dr, df) in offsets {
                let nr = r + dr, nf = f + df
                if nr < 0 || nr > 7 || nf < 0 || nf > 7 { continue }
                n += 1
            }
            return n
        }
        var dirs: [(Int, Int)] = []
        if t == PieceType.bishop || t == PieceType.queen { dirs += [(1,1),(1,-1),(-1,1),(-1,-1)] }
        if t == PieceType.rook || t == PieceType.queen { dirs += [(1,0),(-1,0),(0,1),(0,-1)] }
        for (dr, df) in dirs {
            var nr = r + dr, nf = f + df
            while nr >= 0, nr < 8, nf >= 0, nf < 8 {
                let t2 = b.squares[nr * 8 + nf]
                if t2 != 0 {
                    if Board.color(of: t2) != color { n += 1 }
                    break
                }
                n += 1
                nr += dr; nf += df
            }
        }
        return n
    }

    public static func pawnPushBonus(_ b: Board) -> Int {
        var score = 0
        for sq in 0..<64 {
            let p = b.squares[sq]
            if p == 0 || Board.type(of: p) != PieceType.pawn { continue }
            let r = Board.rankOf(sq), c = Board.fileOf(sq)
            let centerCol = (c == 3 || c == 4)
            let flank = (c == 0 || c == 7)
            if p == 1 {
                let depth = 6 - r
                if depth == 0 { continue }
                var s = 0
                s += depth * (centerCol ? EvalWeights.pawnPushCenter : (flank ? EvalWeights.pawnPushFlank : 15))
                if r <= 4 { s += EvalWeights.pawnPassedExtra * (5 - r) }
                if depth >= 2 && !flank { s += EvalWeights.pawnOpenLine * (depth - 1) }
                score += s
            } else {
                let depth = r - 1
                if depth == 0 { continue }
                var s = 0
                s += depth * (centerCol ? EvalWeights.pawnPushCenter : (flank ? EvalWeights.pawnPushFlank : 15))
                if r >= 3 { s += EvalWeights.pawnPassedExtra * (r - 2) }
                if depth >= 2 && !flank { s += EvalWeights.pawnOpenLine * (depth - 1) }
                score -= s
            }
        }
        return score
    }

    public static func spaceControl(_ b: Board) -> Int {
        var score = 0
        for sq in 0..<64 {
            let p = b.squares[sq]
            if p == 0 || Board.type(of: p) != PieceType.pawn { continue }
            let r = Board.rankOf(sq), c = Board.fileOf(sq)
            let w = SPACE_W[7 - r][c]
            if w == 0 { continue }
            if p == 1 { score += w * w * EvalWeights.spaceCore9 }
            else { score -= w * w * EvalWeights.spaceCore9 }
        }
        return score
    }

    /// 主评估：正值 = 白方优势（与 HTML 版语义一致，再按行棋方取号）
    public static func evaluateWhite(_ b: Board) -> Int {
        let ph = phase(b)
        let endgame = isEndgame(b)
        var whiteMat = 0, blackMat = 0, whitePos = 0, blackPos = 0
        var wKing = -1, bKing = -1
        for sq in 0..<64 {
            let pc = b.squares[sq]
            if pc == 0 { continue }
            let t = Board.type(of: pc)
            let pVal = pieceValueAtPhase(t, ph)
            let posV = posValue(pc, sq, endgame, ph)
            if Board.color(of: pc) == 0 {
                whiteMat += pVal; whitePos += posV
                if t == PieceType.king { wKing = sq }
            } else {
                blackMat += pVal; blackPos += posV
                if t == PieceType.king { bKing = sq }
            }
        }
        let material = whiteMat - blackMat
        var position = whitePos - blackPos + pieceCentralization(b, endgame)   // posValue 返回白视角正向值，黑方需取负
        if endgame {
            if wKing >= 0 { position += kingEndgameActivity(wKing) }
            if bKing >= 0 { position -= kingEndgameActivity(bKing) }
        }
        let pawns = pawnStructure(b, endgame)
        var kingSafe = 0
        if wKing >= 0 { kingSafe += kingSafety(b, wKing) }
        if bKing >= 0 { kingSafe -= kingSafety(b, bKing) }
        kingSafe = Int(Double(kingSafe) * EvalWeights.kingSafety)
        let mob = mobility(b, 0) - mobility(b, 1)
        let push = pawnPushBonus(b)
        let space = spaceControl(b)
        let tempo = 10
        let raw = material + position + pawns + kingSafe + mob + push + space
        return raw + (b.turn == 0 ? tempo : -tempo)
    }

    public static func evaluate(_ b: Board) -> Int {
        let w = evaluateWhite(b)
        return b.turn == 0 ? w : -w
    }

    // MARK: 残局专用（加圧：逼王入角 + 王靠近 + 兵推进）
    public static func mopUp(_ b: Board, winner: Int) -> Int {
        let loser = 1 - winner
        let wk = b.kingSquare(winner)
        let lk = b.kingSquare(loser)
        if wk < 0 || lk < 0 { return 0 }
        let lr = Board.rankOf(lk), lf = Board.fileOf(lk)
        // 逼到边角
        let centerDist = abs(3.5 - Double(lr)) + abs(3.5 - Double(lf))
        let edge = Int((3.5 - centerDist) * 30)
        // 双王靠近
        let kingDist = max(abs(Board.rankOf(wk) - lr), abs(Board.fileOf(wk) - lf))
        let close = (14 - kingDist) * 12
        // 兵推进
        var pawnBonus = 0
        let pawnCode = winner == 0 ? 1 : 7
        for sq in 0..<64 where b.squares[sq] == pawnCode {
            let adv = winner == 0 ? Board.rankOf(sq) : 7 - Board.rankOf(sq)
            pawnBonus += adv * adv * 2
        }
        return edge + close + pawnBonus
    }
}

// MARK: - SEE
public enum SEE {
    static let value: [Int] = [0, 100, 320, 330, 500, 900, 20000, 100, 320, 330, 500, 900, 20000]

    /// 用最简静态交换评估（不递归，仅用于排序剪枝的近似判断）
    public static func gain(_ b: Board, _ m: Move) -> Int {
        let attacker = b.squares[m.from]
        if attacker == 0 { return 0 }
        var targetValue = 0
        if m.isEP { targetValue = 100 }
        else if b.squares[m.to] != 0 { targetValue = value[b.squares[m.to]] }
        let attackerValue = m.promo != 0 ? value[m.promo + (Board.color(of: attacker) == 0 ? 0 : 6)] : value[attacker]
        // 目标格被对方保护则视为亏损交换
        var copy = b
        copy.make(m)
        let to = m.to
        let defended = copy.isSquareAttacked(to, by: 1 - Board.color(of: attacker))
        if targetValue - attackerValue < 0 && defended { return targetValue - attackerValue }
        return targetValue
    }
}

// MARK: - 置换表
private struct TTEntry {
    var key: UInt64 = 0
    var depth: Int8 = -1
    var flag: Int8 = 0     // 0 精确, 1 下界(alpha), 2 上界(beta)
    var score: Int32 = 0
    var move: Move? = nil
    var valid: Bool = false
}

// MARK: - ChessAI
public final class ChessAI {
    public static let shared = ChessAI()

    private var tt: [TTEntry]
    private let ttMask: UInt64
    private var killers: [[Move?]]
    private var historyTable: [Int]
    private(set) var nodes: UInt64 = 0
    private var cutoffs = 0
    private var ttHits = 0
    public var stopped = false
    public var stopCheck: (() -> Bool)? = nil
    private var deadline: Date? = nil
    private var checkCounter = 0
    private var rootCollector: [(mv: String, score: Int, san: String)] = []
    private var collectRoot = false
    private var pvTable: [[Move?]]
    private var loggedDepth = 0
    private var searchLog: [String] = []
    public var verbose = false
    /// 迭代加深进度回调：深度 / 累计节点 / 当前 PV(UCI) / 本层分数
    public var progressHandler: ((Int, UInt64, [String], Int) -> Void)? = nil

    public init(ttSizePower: Int = 18) {
        let size = 1 << ttSizePower
        tt = Array(repeating: TTEntry(), count: size)
        ttMask = UInt64(size - 1)
        killers = Array(repeating: [nil, nil], count: 128)
        historyTable = Array(repeating: 0, count: 64 * 64 * 2)
        pvTable = Array(repeating: Array(repeating: nil, count: 128), count: 128)
    }

    public func reset() {
        for i in 0..<tt.count { tt[i].valid = false }
        killers = Array(repeating: [nil, nil], count: 128)
        historyTable = Array(repeating: 0, count: 64 * 64 * 2)
        nodes = 0; cutoffs = 0; ttHits = 0; stopped = false; deadline = nil
        searchLog = []
    }

    // MARK: 时间控制
    private func timeUp() -> Bool {
        if stopped { return true }
        if let sc = stopCheck, sc() { stopped = true; return true }
        checkCounter += 1
        if checkCounter & 1023 == 0, let d = deadline, Date() > d { stopped = true; return true }
        return stopped
    }

    // MARK: 走法排序
    private func scoreMove(_ b: Board, _ m: Move, _ ttm: Move?, _ ply: Int) -> Int {
        if let t = ttm, t == m { return 1_000_000 }
        let victim = m.isEP ? 1 : b.squares[m.to]
        if victim != 0 || m.promo != 0 {
            let victimVal = victim == 0 ? 0 : SEE.value[victim]
            let attackerVal = SEE.value[b.squares[m.from]]
            var s = 100_000 + victimVal * 10 - attackerVal + SEE.gain(b, m) / 2
            if m.promo != 0 { s += 8000 }
            return s
        }
        if let k = killers[ply][0], k == m { return 90_000 }
        if let k = killers[ply][1], k == m { return 80_000 }
        let color = Board.color(of: b.squares[m.from])
        return historyTable[((m.from << 6) | m.to) * 2 + color] / 16
    }

    // MARK: 静态搜索
    private func quiescence(_ b: inout Board, _ alphaIn: Int, _ beta: Int, _ ply: Int) -> Int {
        nodes += 1
        if timeUp() { return 0 }
        let standPat = Eval.evaluate(b)
        if standPat >= beta { return beta }
        var alpha = max(alphaIn, standPat)
        let moves = b.generateLegalMoves()
        let us = b.turn
        var scored: [(Move, Int)] = []
        for m in moves {
            let victim = m.isEP ? 1 : b.squares[m.to]
            if victim == 0 && m.promo == 0 { continue }
            scored.append((m, scoreMove(b, m, nil, ply)))
        }
        scored.sort { $0.1 > $1.1 }
        for (m, _) in scored {
            // 明显亏损的吃子剪枝（delta 剪枝）
            let victimVal = m.isEP ? 100 : (b.squares[m.to] == 0 ? 0 : SEE.value[b.squares[m.to]])
            if standPat + victimVal + 200 < alpha && m.promo == 0 { continue }
            b.make(m)
            if b.inCheck(us) { b.unmake(); continue }
            let score = -quiescence(&b, -beta, -alpha, ply + 1)
            b.unmake()
            if stopped { return 0 }
            if score >= beta { return beta }
            if score > alpha { alpha = score }
        }
        return alpha
    }

    // MARK: negamax
    private func negamax(_ b: inout Board, _ depth: Int, _ alphaIn: Int, _ beta: Int, _ ply: Int) -> Int {
        nodes += 1
        if timeUp() { return 0 }
        if ply > 0 {
            if b.repetitionCount >= 2 || b.halfmove >= 100 { return 0 }
            // 无子可动 / 和棋材质
            var alphaM = alphaIn
            alphaM = max(alphaM, -MATE_SCORE + ply)
            _ = alphaM
            if b.isInsufficientMaterial() { return 0 }
        }
        let alpha0 = alphaIn
        // TT 探测
        let key = b.hash
        let idx = Int(key & ttMask)
        var ttMove: Move? = nil
        if tt[idx].valid && tt[idx].key == key {
            ttHits += 1
            ttMove = tt[idx].move
            if tt[idx].depth >= Int8(depth) && ply > 0 {
                let s = Int(tt[idx].score)
                if tt[idx].flag == 0 { return s }
                if tt[idx].flag == 1 && s >= beta { return s }
                if tt[idx].flag == 2 && s <= alphaIn { return s }
            }
        }
        if depth <= 0 { return quiescence(&b, alphaIn, beta, ply) }

        let us = b.turn
        let inCheck = b.inCheck(us)
        var depth = depth
        if inCheck && ply < 40 { depth += 1 }
        // 空着裁剪
        if !inCheck && depth >= 3 && ply > 0 && Eval.isEndgame(b) == false && !b.sideToMoveInCheck && hasNonPawnMaterial(b, us) {
            b.makeNull()
            let r = 2 + depth / 4
            let score = -negamax(&b, depth - 1 - r, -beta, -beta + 1, ply + 1)
            b.unmake()
            if stopped { return 0 }
            if score >= beta { return beta }
        }

        let moves = b.generateLegalMoves()
        if moves.isEmpty { return inCheck ? -MATE_SCORE + ply : 0 }

        var scored: [(Move, Int)] = moves.map { ($0, scoreMove(b, $0, ttMove, ply)) }
        scored.sort { $0.1 > $1.1 }

        var alpha = alphaIn
        var best = -INF
        var bestMove: Move? = nil
        var moveIndex = 0
        for (m, _) in scored {
            b.make(m)
            var score: Int
            if moveIndex == 0 {
                score = -negamax(&b, depth - 1, -beta, -alpha, ply + 1)
            } else {
                // LMR
                var reduction = 0
                if depth >= 3 && moveIndex >= 3 && !inCheck && b.squares[m.to] == 0 && m.promo == 0 {
                    reduction = 1 + (moveIndex > 6 ? 1 : 0)
                }
                score = -negamax(&b, depth - 1 - reduction, -alpha - 1, -alpha, ply + 1)
                if score > alpha && score < beta {
                    score = -negamax(&b, depth - 1, -beta, -alpha, ply + 1)
                }
            }
            b.unmake()
            if stopped { return 0 }
            moveIndex += 1
            if score > best { best = score; bestMove = m }
            if score > alpha { alpha = score }
            if alpha >= beta {
                cutoffs += 1
                if b.squares[m.to] == 0 && m.promo == 0 {
                    if killers[ply][0] == nil || killers[ply][0] != m {
                        killers[ply][1] = killers[ply][0]
                        killers[ply][0] = m
                    }
                    let hIdx = ((m.from << 6) | m.to) * 2 + Board.color(of: b.squares[m.from])
                    if hIdx >= 0 && hIdx < historyTable.count { historyTable[hIdx] += depth * depth }
                }
                break
            }
        }

        // 存 TT
        var flag: Int8 = 0
        if best <= alpha0 { flag = 2 } else if best >= beta { flag = 1 }
        tt[idx].valid = true
        tt[idx].key = key
        tt[idx].depth = Int8(min(127, depth))
        tt[idx].flag = flag
        tt[idx].score = Int32(best)
        tt[idx].move = bestMove
        return best
    }

    private func hasNonPawnMaterial(_ b: Board, _ color: Int) -> Bool {
        for sq in 0..<64 {
            let pc = b.squares[sq]
            if pc == 0 || Board.color(of: pc) != color { continue }
            let t = Board.type(of: pc)
            if t == PieceType.knight || t == PieceType.bishop || t == PieceType.rook || t == PieceType.queen { return true }
        }
        return false
    }

    // MARK: 根节点搜索（迭代加深）
    public func search(_ board: Board,
                       maxDepth: Int,
                       timeMs: Int,
                       useBook: Bool = false,
                       bookKey: String? = nil,
                       collectCandidates: Bool = true,
                       applyNoise: Bool = true,
                       config: OpponentConfig? = nil) -> SearchResult {
        var b = board
        reset()
        nodes = 0
        collectRoot = collectCandidates
        rootCollector = []
        searchLog = []
        var result = SearchResult()
        let start = Date()
        deadline = Date().addingTimeInterval(Double(timeMs) / 1000.0)

        // 开局库
        if useBook, let key = bookKey, let bookMove = bookMove(board: board, key: key, width: config?.bookWidth ?? 0) {
            var res = SearchResult()
            let sans = board.san(for: bookMove)
            res.bestMove = bookMove
            res.bestUCI = bookMove.uci
            res.bestSAN = sans
            res.fromBook = true
            res.score = 0
            res.depth = 0
            res.pv = [bookMove.uci]
            res.pvSAN = [sans]
            res.log = ["开局库命中: \(bookMove.uci) (\(sans))"]
            return res
        }

        // 残局知识
        if let probe = endgameProbeMove(b) {
            var res = SearchResult()
            res.bestMove = probe
            res.bestUCI = probe.uci
            res.bestSAN = b.san(for: probe)
            res.score = Int(Eval.mopUp(b, winner: b.turn))
            res.depth = 0
            res.pv = [probe.uci]
            res.pvSAN = [res.bestSAN]
            res.log = ["残局专项探针命中: \(probe.uci)"]
            return res
        }

        let legal = b.generateLegalMoves()
        if legal.isEmpty {
            result.log = ["无合法走法"]
            return result
        }
        var bestMove = legal[0]
        var bestScore = 0
        var completedDepth = 0
        var lastPV: [String] = []
        let maxD = max(1, maxDepth)

        for d in 1...maxD {
            var alpha = -INF
            var beta = INF
            var localBest: Move? = nil
            var localScore = -INF
            var scored: [(Move, Int, Int)] = []
            let orderedRoot = legal.sorted { scoreMove(b, $0, bestMove, 0) > scoreMove(b, $1, bestMove, 0) }
            for m in orderedRoot {
                b.make(m)
                let score = -negamax(&b, d - 1, -beta, -alpha, 1)
                b.unmake()
                if stopped { break }
                scored.append((m, score, 0))
                if score > localScore { localScore = score; localBest = m }
                if score > alpha { alpha = score }
            }
            if stopped && localBest == nil { break }
            if let lm = localBest {
                bestMove = lm
                bestScore = localScore
                completedDepth = d
                lastPV = extractPV(b, first: lm)
                let elapsed = Int(Date().timeIntervalSince(start) * 1000)
                let nps = elapsed > 0 ? Int(nodes) * 1000 / max(1, elapsed) : Int(nodes)
                var line = "深度 \(d)/\(maxD)  评分 \(fmtScore(localScore))  节点 \(nodes)  nps \(nps)  PV: \(lastPV.joined(separator: " "))"
                if abs(localScore) > MATE_SCORE - 200 { line += "  (杀棋)" }
                searchLog.append(line)
                if scored.count > 0 {
                    var collected: [(mv: String, score: Int, san: String)] = []
                    for item in scored {
                        let mvSan = b.san(for: item.0, legalMoves: legal)
                        collected.append((mv: item.0.uci, score: item.1, san: mvSan))
                    }
                    rootCollector = collected
                }
                // 进度回调（供原生界面实时展示思考深度/节点/PV）
                progressHandler?(d, nodes, lastPV, localScore)
            }
            if abs(localScore) > MATE_SCORE - 200 && d >= 2 { break }
            if Date() > deadline! { break }
            if stopped { break }
        }

        result.bestMove = bestMove
        result.bestUCI = bestMove.uci
        result.bestSAN = b.san(for: bestMove, legalMoves: legal)
        result.score = bestScore
        result.depth = completedDepth
        result.nodes = nodes
        result.timeMs = Int(Date().timeIntervalSince(start) * 1000)
        result.nps = result.timeMs > 0 ? Int(nodes) * 1000 / result.timeMs : Int(nodes)
        result.pv = lastPV
        result.cutoffs = cutoffs
        result.ttHits = ttHits
        result.log = searchLog

        // 难度：噪声 + 失误
        if applyNoise, let cfg = config, (cfg.blunderRate > 0 || cfg.evalNoise > 0), rootCollector.count >= 2 {
            let noise = cfg.evalNoise
            let topN = cfg.pickTopN > 1 ? cfg.pickTopN : 2
            let blunder = cfg.blunderRate
            var ranked = rootCollector.map { c -> (mv: String, base: Int, pick: Int, san: String) in
                var pick = c.score
                if noise > 0 { pick += Int.random(in: -noise...noise) }
                return (c.mv, c.score, pick, c.san)
            }
            ranked.sort { $0.pick > $1.pick }
            var chosen = ranked[0]
            if blunder > 0 && Double.random(in: 0..<1) < blunder {
                let upper = min(ranked.count, max(2, topN + 1))
                let window = max(120, noise * 2)
                let pool = ranked[1..<upper].filter { abs($0.base - ranked[0].base) <= window }
                if let p = pool.randomElement() { chosen = p }
            }
            if let m = legal.first(where: { $0.uci == chosen.mv }) {
                result.bestMove = m
                result.bestUCI = m.uci
                result.bestSAN = b.san(for: m, legalMoves: legal)
                if !result.pv.isEmpty { result.pv[0] = m.uci }
            }
            result.candidates = ranked.sorted { $0.base > $1.base }.map { RootCandidate(uci: $0.mv, san: $0.san, score: $0.base) }
        } else if collectCandidates {
            var scored = rootCollector
            if scored.isEmpty {
                scored = [(bestMove.uci, bestScore, result.bestSAN)]
            }
            result.candidates = scored.sorted { $0.score > $1.score }.map { RootCandidate(uci: $0.mv, san: $0.san, score: $0.score) }
        }
        return result
    }

    private func fmtScore(_ s: Int) -> String {
        if abs(s) > MATE_SCORE - 200 {
            let plies = MATE_SCORE - abs(s)
            let moves = (plies + 1) / 2
            return (s > 0 ? "+M" : "-M") + "\(moves)"
        }
        return String(format: "%.2f", Double(s) / 100.0)
    }

    private func extractPV(_ b: Board, first: Move) -> [String] {
        var pv: [String] = [first.uci]
        var copy = b
        copy.make(first)
        var depth = 1
        while depth < 12 {
            let key = copy.hash
            let idx = Int(key & ttMask)
            guard tt[idx].valid, tt[idx].key == key, let m = tt[idx].move else { break }
            let legalHere = copy.generateLegalMoves()
            guard legalHere.contains(m) else { break }
            pv.append(m.uci)
            copy.make(m)
            depth += 1
        }
        return pv
    }

    // MARK: 开局库
    public func bookMove(board: Board, key: String, width: Int) -> Move? {
        let plies = key.isEmpty ? 0 : key.split(separator: " ").count
        if plies >= 30 { return nil }
        guard let bookMoves = OPENING_BOOK[key], !bookMoves.isEmpty else { return nil }
        var probe = board
        let legal = probe.generateLegalMoves()
        let ordered = weightedBookOrder(bookMoves)
        let pickList = width > 0 ? Array(ordered.prefix(width)) : ordered
        for coord in pickList {
            if let m = legal.first(where: { $0.uci == coord }) { return m }
        }
        return nil
    }

    public func weightedBookOrder(_ moves: [String]) -> [String] {
        var items: [(mv: String, w: Int, r: Double)] = []
        for mv in moves {
            items.append((mv: mv, w: OPENING_WEIGHTS[mv] ?? 1, r: Double.random(in: 0..<1)))
        }
        items.sort { (a, b) -> Bool in
            if a.w == b.w { return a.r < b.r }
            return a.w > b.w
        }
        return items.map { $0.mv }
    }

    // MARK: 残局探针
    /// 识别局面是否落入已知残局知识表（强方子力 ≤3，弱方 ≤1）
    public static func endgameKey(_ b: Board) -> String? {
        var white: [String] = []
        var black: [String] = []
        for sq in 0..<64 {
            let pc = b.squares[sq]
            if pc == 0 { continue }
            let t = Board.type(of: pc)
            if t == PieceType.king { continue }
            let name = PieceType.names[t]
            if Board.color(of: pc) == 0 { white.append(name) } else { black.append(name) }
        }
        if white.count > 3 || black.count > 3 { return nil }
        if white.isEmpty && black.isEmpty { return nil }
        func build(_ pieces: [String]) -> String {
            var s = "K"
            for n in ["Q", "R", "B", "N", "P"] {
                s += String(repeating: n, count: pieces.filter { $0 == n }.count)
            }
            return s
        }
        let wIsStrong = black.isEmpty
        let bIsStrong = white.isEmpty
        if !wIsStrong && !bIsStrong { return nil }
        let key = wIsStrong ? build(white) + "v" + build(black) : build(black) + "v" + build(white)
        return ENDGAME_KNOWLEDGE[key] != nil ? key : nil
    }

    /// 残局专项走法：若当前处于已知必胜残局，用加圧评估选一步最优
    public func endgameProbeMove(_ b: Board) -> Move? {
        guard let key = ChessAI.endgameKey(b), let info = ENDGAME_KNOWLEDGE[key] else { return nil }
        guard info["winFor"] == "extra" else { return nil }
        var probe = b
        let legal = probe.generateLegalMoves()
        if legal.isEmpty { return nil }
        var best: Move? = legal[0]
        var bestScore = -INF
        let mover = b.turn
        for m in legal {
            var copy = b
            copy.make(m)
            var score = -Eval.evaluate(copy)
            score += Eval.mopUp(copy, winner: mover)
            if score > bestScore { bestScore = score; best = m }
        }
        return best
    }
}
