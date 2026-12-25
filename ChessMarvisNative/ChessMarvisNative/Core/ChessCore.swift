import Foundation

// =====================================================================
// ChessCore — 纯原生 Swift 国际象棋规则引擎
// 走子生成 / 合法性 / 易位 / 吃过路兵 / 升变 / 和棋判定 / FEN / SAN / PGN / Zobrist
// 代码 0 = 空; 1...6 = 白 P N B R Q K; 7...12 = 黑 p n b r q k
// 坐标: sq = rank * 8 + file, rank 0 = 第1横线(a1=0), file 0 = a 列
// =====================================================================

public enum PieceType {
    public static let pawn = 1, knight = 2, bishop = 3, rook = 4, queen = 5, king = 6
    public static let names = ["", "P", "N", "B", "R", "Q", "K"]
    public static let lower = ["", "p", "n", "b", "r", "q", "k"]
}

public struct Move: Hashable, CustomStringConvertible {
    public var from: Int
    public var to: Int
    public var promo: Int      // 0 = 不升变, 否则 2...5 (N B R Q)
    public var isEP: Bool
    public var castle: Int     // 0 无, 1 短易位, 2 长易位
    public var isDouble: Bool

    public init(from: Int, to: Int, promo: Int = 0, isEP: Bool = false, castle: Int = 0, isDouble: Bool = false) {
        self.from = from; self.to = to; self.promo = promo
        self.isEP = isEP; self.castle = castle; self.isDouble = isDouble
    }

    public var uci: String {
        var s = Board.squareName(from) + Board.squareName(to)
        if promo != 0 { s += String(PieceType.lower[promo]) }
        return s
    }
    public var description: String { uci }
}

public enum GameStatus: Equatable {
    case playing
    case checkmate(winner: Int)     // 0 白胜, 1 黑胜
    case stalemate
    case fiftyMove
    case threefold
    case insufficientMaterial
}

public struct UndoState {
    var move: Move
    var captured: Int
    var capturedSq: Int
    var castling: Int
    var ep: Int
    var halfmove: Int
    var hash: UInt64
    var movedPiece: Int
    var rookFrom: Int
    var rookTo: Int
    var rookPiece: Int
}

// MARK: - Zobrist
public enum Zobrist {
    static func splitmix(_ x0: UInt64) -> UInt64 {
        var z = x0 &+ 0x9E3779B97F4A7C15
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
    public static let piece: [[UInt64]] = {
        var t = [[UInt64]]()
        var seed: UInt64 = 0x123456789ABCDEF
        for _ in 0..<13 {
            var row = [UInt64]()
            for _ in 0..<64 { seed = splitmix(seed); row.append(seed) }
            t.append(row)
        }
        return t
    }()
    public static let castling: [UInt64] = { var s: UInt64 = 0xDEADBEEFCAFE; var r = [UInt64](); for _ in 0..<16 { s = splitmix(s); r.append(s) }; return r }()
    public static let epFile: [UInt64] = { var s: UInt64 = 0xF00DFACE1234; var r = [UInt64](); for _ in 0..<8 { s = splitmix(s); r.append(s) }; return r }()
    public static let side: UInt64 = 0xA5A5A5A5A5A5A5A5
}

// MARK: - Board
public struct Board {
    public var squares: [Int]
    public var turn: Int          // 0 白, 1 黑
    public var castling: Int      // bit0 K(白短) bit1 Q(白长) bit2 k(黑短) bit3 q(黑长)
    public var ep: Int            // 过路兵目标格, -1 无
    public var halfmove: Int
    public var fullmove: Int
    public var hash: UInt64
    public var hashHistory: [UInt64]
    public private(set) var moveHistory: [Move]

    private var undoStack: [UndoState]

    public static let initialFEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

    // MARK: 构造
    public init() {
        squares = Array(repeating: 0, count: 64)
        turn = 0; castling = 0; ep = -1; halfmove = 0; fullmove = 1
        hash = 0; hashHistory = []; moveHistory = []; undoStack = []
        loadInitial()
    }

    public init?(fen: String) {
        squares = Array(repeating: 0, count: 64)
        turn = 0; castling = 0; ep = -1; halfmove = 0; fullmove = 1
        hash = 0; hashHistory = []; moveHistory = []; undoStack = []
        guard load(fen: fen) else { return nil }
    }

    public mutating func loadInitial() { _ = load(fen: Board.initialFEN) }

    public mutating func load(fen: String) -> Bool {
        let parts = fen.split(separator: " ").map(String.init)
        guard parts.count >= 4 else { return false }
        var arr = Array(repeating: 0, count: 64)
        let rows = parts[0].split(separator: "/").map(String.init)
        guard rows.count == 8 else { return false }
        for (i, row) in rows.enumerated() {
            let rank = 7 - i                    // FEN 从上(第8横线)往下
            var file = 0
            for ch in row {
                if let d = ch.wholeNumberValue, d >= 1, d <= 8 {
                    file += d
                } else {
                    guard file < 8, let code = Board.code(for: ch) else { return false }
                    arr[rank * 8 + file] = code
                    file += 1
                }
            }
            if file != 8 { return false }
        }
        squares = arr
        turn = (parts[1] == "b") ? 1 : 0
        castling = 0
        if parts[2] != "-" {
            for ch in parts[2] {
                switch ch {
                case "K": castling |= 1
                case "Q": castling |= 2
                case "k": castling |= 4
                case "q": castling |= 8
                default: return false
                }
            }
        }
        ep = -1
        if parts[3] != "-", parts[3].count == 2, let e = Board.squareIndex(parts[3]) { ep = e }
        halfmove = parts.count > 4 ? (Int(parts[4]) ?? 0) : 0
        fullmove = parts.count > 5 ? (Int(parts[5]) ?? 1) : 1
        hash = computeHash()
        hashHistory = [hash]
        moveHistory = []
        undoStack = []
        return true
    }

    public var fen: String {
        var s = ""
        for rank in stride(from: 7, through: 0, by: -1) {
            var empty = 0
            for file in 0..<8 {
                let c = squares[rank * 8 + file]
                if c == 0 { empty += 1; continue }
                if empty > 0 { s += String(empty); empty = 0 }
                s += String(Board.char(for: c))
            }
            if empty > 0 { s += String(empty) }
            if rank > 0 { s += "/" }
        }
        s += turn == 0 ? " w " : " b "
        var cr = ""
        if castling & 1 != 0 { cr += "K" }
        if castling & 2 != 0 { cr += "Q" }
        if castling & 4 != 0 { cr += "k" }
        if castling & 8 != 0 { cr += "q" }
        s += cr.isEmpty ? "-" : cr
        s += " " + (ep >= 0 ? Board.squareName(ep) : "-")
        s += " \(halfmove) \(fullmove)"
        return s
    }

    // MARK: 基础访问
    public static func rankOf(_ sq: Int) -> Int { sq >> 3 }
    public static func fileOf(_ sq: Int) -> Int { sq & 7 }
    public static func squareIndex(_ name: String) -> Int? {
        guard name.count == 2 else { return nil }
        let chars = Array(name.lowercased())
        guard let f = "abcdefgh".firstIndex(of: chars[0]) else { return nil }
        let file = "abcdefgh".distance(from: "abcdefgh".startIndex, to: f)
        guard let r = Int(String(chars[1])), r >= 1, r <= 8 else { return nil }
        return (r - 1) * 8 + file
    }
    public static func squareName(_ sq: Int) -> String {
        let f = "abcdefgh"
        let fileChar = f[f.index(f.startIndex, offsetBy: fileOf(sq))]
        return "\(fileChar)\(rankOf(sq) + 1)"
    }
    public static func code(for ch: Character) -> Int? {
        switch ch {
        case "P": return 1
        case "N": return 2
        case "B": return 3
        case "R": return 4
        case "Q": return 5
        case "K": return 6
        case "p": return 7
        case "n": return 8
        case "b": return 9
        case "r": return 10
        case "q": return 11
        case "k": return 12
        default: return nil
        }
    }
    public static func char(for code: Int) -> Character {
        let chars = Array(" PNBRQKpnbrqk")
        return chars[code]
    }
    public static func color(of code: Int) -> Int { code >= 7 ? 1 : 0 }
    public static func type(of code: Int) -> Int { code >= 7 ? code - 6 : code }
    public func piece(at sq: Int) -> Int { squares[sq] }

    public func kingSquare(_ color: Int) -> Int {
        let target = color == 0 ? 6 : 12
        for i in 0..<64 where squares[i] == target { return i }
        return -1
    }

    // MARK: 哈希
    private func computeHash() -> UInt64 {
        var h: UInt64 = 0
        for i in 0..<64 where squares[i] != 0 { h ^= Zobrist.piece[squares[i]][i] }
        h ^= Zobrist.castling[castling]
        if ep >= 0 { h ^= Zobrist.epFile[Board.fileOf(ep)] }
        if turn == 1 { h ^= Zobrist.side }
        return h
    }

    // MARK: 攻击判定
    private static let knightOffsets: [(Int, Int)] = [(1,2),(2,1),(2,-1),(1,-2),(-1,-2),(-2,-1),(-2,1),(-1,2)]
    private static let kingOffsets: [(Int, Int)] = [(1,0),(1,1),(0,1),(-1,1),(-1,0),(-1,-1),(0,-1),(1,-1)]
    private static let bishopDirs: [(Int, Int)] = [(1,1),(1,-1),(-1,1),(-1,-1)]
    private static let rookDirs: [(Int, Int)] = [(1,0),(-1,0),(0,1),(0,-1)]

    /// sq 是否被 by 方（0白/1黑）攻击
    public func isSquareAttacked(_ sq: Int, by byColor: Int) -> Bool {
        let r = Board.rankOf(sq), f = Board.fileOf(sq)
        // 兵
        if byColor == 0 {
            // 白兵从其下方攻击上来: 白兵位于 sq-7 (f-1) 或 sq-9 (f+1)
            if f >= 1 { let p = sq - 9; if p >= 0, squares[p] == 1 { return true } }
            if f <= 6 { let p = sq - 7; if p >= 0, squares[p] == 1 { return true } }
        } else {
            if f >= 1 { let p = sq + 7; if p < 64, squares[p] == 7 { return true } }
            if f <= 6 { let p = sq + 9; if p < 64, squares[p] == 7 { return true } }
        }
        // 马
        let knightCode = byColor == 0 ? 2 : 8
        for (dr, df) in Board.knightOffsets {
            let nr = r + dr, nf = f + df
            if nr >= 0, nr < 8, nf >= 0, nf < 8, squares[nr * 8 + nf] == knightCode { return true }
        }
        // 王
        let kingCode = byColor == 0 ? 6 : 12
        for (dr, df) in Board.kingOffsets {
            let nr = r + dr, nf = f + df
            if nr >= 0, nr < 8, nf >= 0, nf < 8, squares[nr * 8 + nf] == kingCode { return true }
        }
        // 象/后 斜线
        let bishopCode = byColor == 0 ? 3 : 9
        let queenCode = byColor == 0 ? 5 : 11
        for (dr, df) in Board.bishopDirs {
            var nr = r + dr, nf = f + df
            while nr >= 0, nr < 8, nf >= 0, nf < 8 {
                let p = squares[nr * 8 + nf]
                if p != 0 {
                    if p == bishopCode || p == queenCode { return true }
                    break
                }
                nr += dr; nf += df
            }
        }
        // 车/后 直线
        let rookCode = byColor == 0 ? 4 : 10
        for (dr, df) in Board.rookDirs {
            var nr = r + dr, nf = f + df
            while nr >= 0, nr < 8, nf >= 0, nf < 8 {
                let p = squares[nr * 8 + nf]
                if p != 0 {
                    if p == rookCode || p == queenCode { return true }
                    break
                }
                nr += dr; nf += df
            }
        }
        return false
    }

    public func inCheck(_ color: Int) -> Bool {
        let k = kingSquare(color)
        if k < 0 { return false }
        return isSquareAttacked(k, by: 1 - color)
    }

    public var sideToMoveInCheck: Bool { inCheck(turn) }

    // MARK: 走子生成（伪合法）
    public func generatePseudoLegal(_ color: Int) -> [Move] {
        var moves: [Move] = []
        moves.reserveCapacity(48)
        for sq in 0..<64 {
            let pc = squares[sq]
            if pc == 0 || Board.color(of: pc) != color { continue }
            let t = Board.type(of: pc)
            let r = Board.rankOf(sq), f = Board.fileOf(sq)
            switch t {
            case PieceType.pawn:
                let dir = color == 0 ? 1 : -1
                let startRank = color == 0 ? 1 : 6
                let promoRank = color == 0 ? 7 : 0
                let nr = r + dir
                if nr >= 0, nr < 8 {
                    let one = nr * 8 + f
                    if squares[one] == 0 {
                        if nr == promoRank {
                            for p in [PieceType.queen, PieceType.rook, PieceType.bishop, PieceType.knight] {
                                moves.append(Move(from: sq, to: one, promo: p))
                            }
                        } else {
                            moves.append(Move(from: sq, to: one))
                            if r == startRank {
                                let two = (r + 2 * dir) * 8 + f
                                if squares[two] == 0 { moves.append(Move(from: sq, to: two, isDouble: true)) }
                            }
                        }
                    }
                    for df in [-1, 1] {
                        let nf = f + df
                        if nf < 0 || nf > 7 { continue }
                        let cap = nr * 8 + nf
                        let tp = squares[cap]
                        if tp != 0 && Board.color(of: tp) != color {
                            if nr == promoRank {
                                for p in [PieceType.queen, PieceType.rook, PieceType.bishop, PieceType.knight] {
                                    moves.append(Move(from: sq, to: cap, promo: p))
                                }
                            } else {
                                moves.append(Move(from: sq, to: cap))
                            }
                        } else if tp == 0 && cap == ep && ep >= 0 {
                            moves.append(Move(from: sq, to: cap, isEP: true))
                        }
                    }
                }
            case PieceType.knight:
                for (dr, df) in Board.knightOffsets {
                    let nr = r + dr, nf = f + df
                    if nr < 0 || nr > 7 || nf < 0 || nf > 7 { continue }
                    let to = nr * 8 + nf
                    let tp = squares[to]
                    if tp == 0 || Board.color(of: tp) != color { moves.append(Move(from: sq, to: to)) }
                }
            case PieceType.bishop, PieceType.rook, PieceType.queen:
                var dirs: [(Int, Int)] = []
                if t == PieceType.bishop || t == PieceType.queen { dirs += Board.bishopDirs }
                if t == PieceType.rook || t == PieceType.queen { dirs += Board.rookDirs }
                for (dr, df) in dirs {
                    var nr = r + dr, nf = f + df
                    while nr >= 0, nr < 8, nf >= 0, nf < 8 {
                        let to = nr * 8 + nf
                        let tp = squares[to]
                        if tp == 0 {
                            moves.append(Move(from: sq, to: to))
                        } else {
                            if Board.color(of: tp) != color { moves.append(Move(from: sq, to: to)) }
                            break
                        }
                        nr += dr; nf += df
                    }
                }
            case PieceType.king:
                for (dr, df) in Board.kingOffsets {
                    let nr = r + dr, nf = f + df
                    if nr < 0 || nr > 7 || nf < 0 || nf > 7 { continue }
                    let to = nr * 8 + nf
                    let tp = squares[to]
                    if tp == 0 || Board.color(of: tp) != color { moves.append(Move(from: sq, to: to)) }
                }
                // 易位
                if color == 0, sq == 4 {
                    if castling & 1 != 0, squares[5] == 0, squares[6] == 0, squares[7] == 4,
                       !isSquareAttacked(4, by: 1), !isSquareAttacked(5, by: 1), !isSquareAttacked(6, by: 1) {
                        moves.append(Move(from: 4, to: 6, castle: 1))
                    }
                    if castling & 2 != 0, squares[3] == 0, squares[2] == 0, squares[1] == 0, squares[0] == 4,
                       !isSquareAttacked(4, by: 1), !isSquareAttacked(3, by: 1), !isSquareAttacked(2, by: 1) {
                        moves.append(Move(from: 4, to: 2, castle: 2))
                    }
                }
                if color == 1, sq == 60 {
                    if castling & 4 != 0, squares[61] == 0, squares[62] == 0, squares[63] == 10,
                       !isSquareAttacked(60, by: 0), !isSquareAttacked(61, by: 0), !isSquareAttacked(62, by: 0) {
                        moves.append(Move(from: 60, to: 62, castle: 1))
                    }
                    if castling & 8 != 0, squares[59] == 0, squares[58] == 0, squares[57] == 0, squares[56] == 10,
                       !isSquareAttacked(60, by: 0), !isSquareAttacked(59, by: 0), !isSquareAttacked(58, by: 0) {
                        moves.append(Move(from: 60, to: 58, castle: 2))
                    }
                }
            default: break
            }
        }
        return moves
    }

    public mutating func generateLegalMoves() -> [Move] {
        let us = turn
        let pseudo = generatePseudoLegal(us)
        var legal: [Move] = []
        legal.reserveCapacity(pseudo.count)
        for m in pseudo {
            make(m)
            let bad = inCheck(us)
            unmake()
            if !bad { legal.append(m) }
        }
        return legal
    }

    // MARK: make / unmake
    public mutating func make(_ m: Move) {
        let us = turn, them = 1 - us
        let moved = squares[m.from]
        var captured = 0
        var capturedSq = -1
        if m.isEP {
            capturedSq = m.to + (us == 0 ? -8 : 8)
            captured = squares[capturedSq]
        } else if squares[m.to] != 0 {
            capturedSq = m.to
            captured = squares[m.to]
        }
        let u = UndoState(move: m, captured: captured, capturedSq: capturedSq,
                          castling: castling, ep: ep, halfmove: halfmove, hash: hash,
                          movedPiece: moved, rookFrom: -1, rookTo: -1, rookPiece: 0)
        undoStack.append(u)

        // 清空 ep
        if ep >= 0 { hash ^= Zobrist.epFile[Board.fileOf(ep)]; ep = -1 }
        // 移除被吃子
        if captured != 0 {
            hash ^= Zobrist.piece[captured][capturedSq]
            squares[capturedSq] = 0
        }
        // 移动棋子
        hash ^= Zobrist.piece[moved][m.from]
        squares[m.from] = 0
        var placed = moved
        if m.promo != 0 {
            placed = us == 0 ? m.promo : m.promo + 6
        }
        squares[m.to] = placed
        hash ^= Zobrist.piece[placed][m.to]
        // 易位车
        if m.castle != 0 {
            let (rf, rt) = Board.rookSquares(us, m.castle)
            let rook = squares[rf]
            hash ^= Zobrist.piece[rook][rf]
            squares[rf] = 0
            squares[rt] = rook
            hash ^= Zobrist.piece[rook][rt]
            undoStack[undoStack.count - 1].rookFrom = rf
            undoStack[undoStack.count - 1].rookTo = rt
            undoStack[undoStack.count - 1].rookPiece = rook
        }
        // 过路兵目标
        if m.isDouble {
            ep = us == 0 ? m.from + 8 : m.from - 8
            hash ^= Zobrist.epFile[Board.fileOf(ep)]
        }
        // 易位权利
        let newCastling = Board.updateCastling(castling, moved: moved, from: m.from, to: m.to, captured: captured, capturedSq: capturedSq)
        if newCastling != castling {
            hash ^= Zobrist.castling[castling]
            hash ^= Zobrist.castling[newCastling]
            castling = newCastling
        }
        // 半回合钟
        if Board.type(of: moved) == PieceType.pawn || captured != 0 {
            halfmove = 0
        } else {
            halfmove += 1
        }
        if us == 1 { fullmove += 1 }
        turn = them
        hash ^= Zobrist.side
        hashHistory.append(hash)
        moveHistory.append(m)
    }

    public mutating func unmake() {
        guard let u = undoStack.popLast() else { return }
        if hashHistory.count > 1 { hashHistory.removeLast() }
        turn = 1 - turn
        let us = turn
        if u.move.from < 0 {
            // 空着(null move)：仅还原状态位，不触碰棋盘与回合计数
            castling = u.castling
            ep = u.ep
            halfmove = u.halfmove
            hash = u.hash
            return
        }
        if !moveHistory.isEmpty { moveHistory.removeLast() }
        if us == 1 { fullmove -= 1 }
        // 还原棋子
        let placed = u.move.promo != 0 ? (us == 0 ? u.move.promo : u.move.promo + 6) : u.movedPiece
        if u.move.castle != 0 {
            let (rf, rt) = Board.rookSquares(us, u.move.castle)
            squares[rf] = u.rookPiece
            squares[rt] = 0
        }
        squares[u.move.from] = u.movedPiece
        squares[u.move.to] = 0
        if u.captured != 0 {
            squares[u.capturedSq] = u.captured
        }
        _ = placed
        castling = u.castling
        ep = u.ep
        halfmove = u.halfmove
        hash = u.hash
    }

    public mutating func makeNull() {
        let u = UndoState(move: Move(from: -1, to: -1), captured: 0, capturedSq: -1,
                          castling: castling, ep: ep, halfmove: halfmove, hash: hash,
                          movedPiece: 0, rookFrom: -1, rookTo: -1, rookPiece: 0)
        undoStack.append(u)
        if ep >= 0 { hash ^= Zobrist.epFile[Board.fileOf(ep)]; ep = -1 }
        halfmove += 1
        turn = 1 - turn
        hash ^= Zobrist.side
        hashHistory.append(hash)
    }

    public var canUnmake: Bool { !undoStack.isEmpty }

    private static func rookSquares(_ color: Int, _ side: Int) -> (Int, Int) {
        if color == 0 { return side == 1 ? (7, 5) : (0, 3) }
        return side == 1 ? (63, 61) : (56, 59)
    }

    private static func updateCastling(_ cur: Int, moved: Int, from: Int, to: Int, captured: Int, capturedSq: Int) -> Int {
        var c = cur
        if from == 4 { c &= ~3 }
        if from == 60 { c &= ~12 }
        if from == 7 || to == 7 { c &= ~1 }
        if from == 0 || to == 0 { c &= ~2 }
        if from == 63 || to == 63 { c &= ~4 }
        if from == 56 || to == 56 { c &= ~8 }
        if capturedSq == 7 { c &= ~1 }
        if capturedSq == 0 { c &= ~2 }
        if capturedSq == 63 { c &= ~4 }
        if capturedSq == 56 { c &= ~8 }
        _ = moved
        return c
    }

    // MARK: 状态判定
    public mutating func status() -> GameStatus {
        let legal = generateLegalMoves()
        if legal.isEmpty {
            if inCheck(turn) { return .checkmate(winner: 1 - turn) }
            return .stalemate
        }
        if halfmove >= 100 { return .fiftyMove }
        if isThreefold() { return .threefold }
        if isInsufficientMaterial() { return .insufficientMaterial }
        return .playing
    }

    public func isThreefold() -> Bool {
        let h = hash
        var count = 0
        for x in hashHistory where x == h { count += 1 }
        return count >= 3
    }

    public func isInsufficientMaterial() -> Bool {
        var counts: [Int: Int] = [:]
        var bishopSquares: [Int] = []
        for i in 0..<64 {
            let pc = squares[i]
            if pc == 0 { continue }
            let t = Board.type(of: pc)
            if t == PieceType.king { continue }
            if t == PieceType.pawn || t == PieceType.rook || t == PieceType.queen { return false }
            counts[pc, default: 0] += 1
            if t == PieceType.bishop { bishopSquares.append(i) }
        }
        let total = counts.values.reduce(0, +)
        if total == 0 { return true }                      // K vs K
        if total == 1 { return true }                      // K+minor vs K
        if total == 2, bishopSquares.count == 2 {          // 双方各一象
            let colors = bishopSquares.map { (Board.rankOf($0) + Board.fileOf($0)) % 2 }
            if colors[0] == colors[1] { return true }
        }
        // KNN vs K
        if counts[2] == 2 && total == 2 { return true }
        if counts[8] == 2 && total == 2 { return true }
        return false
    }

    // MARK: 重复局面（用于 UI 显示）
    public var repetitionCount: Int {
        let h = hash
        return hashHistory.filter { $0 == h }.count
    }

    // MARK: 子力统计
    public func materialBalance() -> Int {
        var score = 0
        for pc in squares where pc != 0 {
            let t = Board.type(of: pc)
            let v: Int
            switch t {
            case PieceType.pawn: v = 100
            case PieceType.knight: v = 320
            case PieceType.bishop: v = 330
            case PieceType.rook: v = 500
            case PieceType.queen: v = 900
            default: v = 0
            }
            score += Board.color(of: pc) == 0 ? v : -v
        }
        return score
    }

    // MARK: - perft
    public mutating func perft(_ depth: Int) -> UInt64 {
        if depth == 0 { return 1 }
        var nodeCount: UInt64 = 0
        let moves = generatePseudoLegal(turn)
        let us = turn
        for m in moves {
            make(m)
            if !inCheck(us) {
                nodeCount += depth == 1 ? 1 : perft(depth - 1)
            }
            unmake()
        }
        return nodeCount
    }

    public mutating func perftDivide(_ depth: Int) -> [(String, UInt64)] {
        var result: [(String, UInt64)] = []
        for m in generateLegalMoves() {
            make(m)
            let n = depth <= 1 ? UInt64(1) : perft(depth - 1)
            unmake()
            result.append((m.uci, n))
        }
        return result.sorted { $0.1 > $1.1 }
    }

    // MARK: - SAN
    public func san(for move: Move, legalMoves: [Move]? = nil) -> String {
        let moves: [Move]
        if let lm = legalMoves { moves = lm } else { var tmp = self; moves = tmp.generateLegalMoves() }
        var s = ""
        if move.castle == 1 { s = "O-O" }
        else if move.castle == 2 { s = "O-O-O" }
        else {
            let pc = squares[move.from]
            let t = Board.type(of: pc)
            let isCapture = move.isEP || squares[move.to] != 0
            if t == PieceType.pawn {
                if isCapture {
                    s += String(Array("abcdefgh")[Board.fileOf(move.from)])
                    s += "x"
                }
                s += Board.squareName(move.to)
                if move.promo != 0 { s += "=" + PieceType.names[move.promo] }
            } else {
                s += PieceType.names[t]
                // 消歧
                let sameTarget = moves.filter { $0.to == move.to && $0.from != move.from && Board.type(of: squares[$0.from]) == t && Board.color(of: squares[$0.from]) == Board.color(of: pc) }
                if !sameTarget.isEmpty {
                    let sameFile = sameTarget.contains { Board.fileOf($0.from) == Board.fileOf(move.from) }
                    let sameRank = sameTarget.contains { Board.rankOf($0.from) == Board.rankOf(move.from) }
                    if !sameFile {
                        s += String(Array("abcdefgh")[Board.fileOf(move.from)])
                    } else if !sameRank {
                        s += String(Board.rankOf(move.from) + 1)
                    } else {
                        s += Board.squareName(move.from)
                    }
                }
                if isCapture { s += "x" }
                s += Board.squareName(move.to)
            }
        }
        // 将军 / 将杀
        var copy = self
        copy.make(move)
        let opponent = copy.turn
        if copy.inCheck(opponent) {
            if copy.generateLegalMoves().isEmpty { s += "#" } else { s += "+" }
        }
        return s
    }

    public func move(fromSAN san: String) -> Move? {
        var text = san.trimmingCharacters(in: .whitespacesAndNewlines)
        text = text.replacingOccurrences(of: "++", with: "+")
        while let last = text.last, "+#!?".contains(last) { text.removeLast() }
        var probe = self
        let legal = probe.generateLegalMoves()
        if text == "O-O" || text == "0-0" { return legal.first { $0.castle == 1 } }
        if text == "O-O-O" || text == "0-0-0" { return legal.first { $0.castle == 2 } }
        var promo = 0
        var body = text
        if let eq = body.firstIndex(of: "=") {
            let p = String(body[body.index(after: eq)])
            body = String(body[body.startIndex..<eq])
            promo = ["N": 2, "B": 3, "R": 4, "Q": 5][p.uppercased()] ?? 5
        }
        guard body.count >= 2 else { return nil }
        let targetName = String(body.suffix(2))
        guard let target = Board.squareIndex(targetName) else { return nil }
        body.removeLast(2)
        body = body.replacingOccurrences(of: "x", with: "")
        var pieceType = PieceType.pawn
        if let first = body.first, "NBRQK".contains(first) {
            pieceType = ["N": 2, "B": 3, "R": 4, "Q": 5, "K": 6][String(first)]!
            body.removeFirst()
        }
        let candidates = legal.filter { m in
            squares[m.from] != 0 && Board.type(of: squares[m.from]) == pieceType && m.to == target && (promo == 0 || m.promo == promo)
        }
        if body.isEmpty { return candidates.first }
        let chars = Array(body)
        var filtered = candidates
        for ch in chars {
            if let f = "abcdefgh".firstIndex(of: ch) {
                let file = "abcdefgh".distance(from: "abcdefgh".startIndex, to: f)
                filtered = filtered.filter { Board.fileOf($0.from) == file }
            } else if let r = Int(String(ch)), r >= 1, r <= 8 {
                filtered = filtered.filter { Board.rankOf($0.from) == r - 1 }
            }
        }
        return filtered.first
    }

    // MARK: - PGN
    public static func pgnTag(_ key: String, _ value: String) -> String { "[\(key) \"\(value)\"]" }

    /// 由 SAN 列表生成 PGN 文本
    public static func buildPGN(startFEN: String?, sanMoves: [String], result: String,
                                white: String, black: String, event: String, date: String) -> String {
        var out: [String] = []
        out.append(pgnTag("Event", event))
        out.append(pgnTag("Site", "Chess Marvis"))
        out.append(pgnTag("Date", date))
        out.append(pgnTag("Round", "-"))
        out.append(pgnTag("White", white))
        out.append(pgnTag("Black", black))
        out.append(pgnTag("Result", result))
        if let f = startFEN, f != Board.initialFEN {
            out.append(pgnTag("SetUp", "1"))
            out.append(pgnTag("FEN", f))
        }
        out.append("")
        var line = ""
        var number = 1
        var i = 0
        let startIsBlack = startFEN != nil && (startFEN!.split(separator: " ").count > 1) && startFEN!.split(separator: " ")[1] == "b"
        if startIsBlack { line += "\(number)... " }
        while i < sanMoves.count {
            if line.count > 72 { out.append(line); line = "" }
            if !startIsBlack || i > 0 {
                line += "\(number). "
            }
            line += sanMoves[i] + " "
            if i + 1 < sanMoves.count { line += sanMoves[i + 1] + " " }
            i += 2
            number += 1
        }
        out.append(line + result)
        return out.joined(separator: "\n")
    }

    /// 解析 PGN 文本 → (初始 FEN, SAN 列表, 结果)
    public static func parsePGN(_ text: String) -> (fen: String?, san: [String], result: String) {
        var fen: String? = nil
        var result = "*"
        var san: [String] = []
        for rawLine in text.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            if line.hasPrefix("[") {
                if let r = line.range(of: "\"") {
                    let rest = line[r.upperBound...]
                    if let end = rest.range(of: "\"") {
                        let value = String(rest[rest.startIndex..<end.lowerBound])
                        if line.hasPrefix("[FEN") { fen = value }
                        if line.hasPrefix("[Result") { result = value }
                    }
                }
                continue
            }
            var tokens = line.split(separator: " ").map(String.init)
            tokens = tokens.filter { tok in
                if tok.hasSuffix(".") { return false }
                if tok.contains(".") && tok.allSatisfy({ $0.isNumber || $0 == "." }) { return false }
                return true
            }
            for tok in tokens {
                if ["1-0", "0-1", "1/2-1/2", "*"].contains(tok) { result = tok; continue }
                var t = tok
                // 只剥离注释性符号（!?），保留将军/将杀标记（+ #）以保证 SAN 往返一致
                while let last = t.last, "!?".contains(last) { t.removeLast() }
                if t.isEmpty { continue }
                if t.contains("$") { continue }
                san.append(t)
            }
        }
        return (fen, san, result)
    }

    /// 由 SAN 序列推演，返回每步后的 FEN 与 SAN
    public static func replay(startFEN: String?, sanMoves: [String]) -> (fens: [String], sans: [String], board: Board)? {
        guard var b = startFEN == nil ? Board(fen: Board.initialFEN) : Board(fen: startFEN!) else { return nil }
        var fens: [String] = [b.fen]
        var sans: [String] = []
        for s in sanMoves {
            guard let m = b.move(fromSAN: s) else { return nil }
            sans.append(b.san(for: m))
            b.make(m)
            fens.append(b.fen)
        }
        return (fens, sans, b)
    }
}
