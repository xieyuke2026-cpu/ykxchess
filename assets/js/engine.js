/*!
 * ykx-chess — 自研国际象棋引擎
 * ------------------------------------------------------------------
 * Negamax + Alpha-Beta 搜索、迭代加深、换位表、开局库、残局知识、
 * perft 自测、FEN / SAN / PGN 记谱与复盘评分。
 * 本文件是引擎的唯一真值来源：浏览器主线程、Web Worker
 * （assets/js/engine-src.js，由 tools/build.mjs 生成）与 Node 测试共用。
 * 桥接层 API 见文件末尾的 ChessEngine 导出。
 */

;(function (root) {
  "use strict";
  /* ================= 棋盘状态与常量 ================= */
  const INITIAL = [ ["r","n","b","q","k","b","n","r"], ["p","p","p","p","p","p","p","p"],
    ["","","","","","","",""], ["","","","","","","",""], ["","","","","","","",""], ["","","","","","","",""], ["P","P","P","P","P","P","P","P"], ["R","N","B","Q","K","B","N","R"] ];
  const FILES = ["a","b","c","d","e","f","g","h"];
  const RANKS = ["8","7","6","5","4","3","2","1"];
  const gameType = "chess";
  let board = clone(INITIAL);
  let turn = "white";
  let castling = { white: { k: true, q: true }, black: { k: true, q: true } };
  let enPassant = null;
  let halfmoveClock = 0, fullmoveNumber = 1;
  let positionHistory = [], snapshots = [], history = [], replayHistory = [], replaySnapshotsLive = [];
  let gameOver = null, selected = null, legalTargets = [], lastMove = null, started = false;
  let gameAnalysis = null, pendingPromotion = null;
  let _inCheckCache = null, _inCheckCacheRing = [];
  const _INCHECK_CACHE_SIZE = 8;

  /* ================= R1 基础工具（原样抽取） ================= */
function clone(b) { return b.map(row => row.slice()); }
  function isWhite(p) { return p && p === p.toUpperCase(); }
  function colorOf(p) { return p ? (isWhite(p) ? "white" : "black") : null; }
  function other(color) { return color === "white" ? "black" : "white"; }
  function inBounds(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
  function squareName(r, c) { return FILES[c] + RANKS[r]; }
  function findKing(b, color) { const k = color === "white" ? "K" : "k"; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === k) return { r, c }; } }
    return null; }
  function isSquareAttacked(b, r, c, byColor) { const pawnChar = byColor === "white" ? "P" : "p"; const pawnRow = byColor === "white" ? r + 1 : r - 1; for (const dc of [-1, 1]) { const pc = c + dc;
      if (inBounds(pawnRow, pc) && b[pawnRow][pc] === pawnChar) return true; }
    const knightChar = byColor === "white" ? "N" : "n"; for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (inBounds(nr, nc) && b[nr][nc] === knightChar) return true; }
    const kingChar = byColor === "white" ? "K" : "k"; for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { const nr = r + dr, nc = c + dc; if (inBounds(nr, nc) && b[nr][nc] === kingChar) return true; }
    const rookLike = byColor === "white" ? ["R","Q"] : ["r","q"]; for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { const p = b[nr][nc];
        if (p) { if (rookLike.includes(p)) return true; break; }
        nr += dr; nc += dc; } }
    const bishopLike = byColor === "white" ? ["B","Q"] : ["b","q"]; for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { const p = b[nr][nc];
        if (p) { if (bishopLike.includes(p)) return true; break; }
        nr += dr; nc += dc; } }
    return false; }
  function inCheck(b, color) { const k = findKing(b, color); if (!k) return false; return isSquareAttacked(b, k.r, k.c, other(color)); }
  function _fastCheckAt(b, kr, kc, enemySide) { if (enemySide === "white") { const pr = kr + 1; if (pr < 8) { if (kc > 0 && b[pr][kc - 1] === "P") return true; if (kc < 7 && b[pr][kc + 1] === "P") return true; } } else { const pr = kr - 1;
      if (pr >= 0) { if (kc > 0 && b[pr][kc - 1] === "p") return true; if (kc < 7 && b[pr][kc + 1] === "p") return true; } }
    const N = enemySide === "white" ? "N" : "n"; if (kr - 2 >= 0) { if (kc - 1 >= 0 && b[kr - 2][kc - 1] === N) return true; if (kc + 1 < 8  && b[kr - 2][kc + 1] === N) return true; }
    if (kr - 1 >= 0) { if (kc - 2 >= 0 && b[kr - 1][kc - 2] === N) return true; if (kc + 2 < 8  && b[kr - 1][kc + 2] === N) return true; }
    if (kr + 1 < 8) { if (kc - 2 >= 0 && b[kr + 1][kc - 2] === N) return true; if (kc + 2 < 8  && b[kr + 1][kc + 2] === N) return true; }
    if (kr + 2 < 8) { if (kc - 1 >= 0 && b[kr + 2][kc - 1] === N) return true; if (kc + 1 < 8  && b[kr + 2][kc + 1] === N) return true; }
    const K = enemySide === "white" ? "K" : "k"; for (let dr = -1; dr <= 1; dr++) { const nr = kr + dr; if (nr < 0 || nr > 7) continue; for (let dc = -1; dc <= 1; dc++) { if (!dr && !dc) continue; const nc = kc + dc;
        if (nc < 0 || nc > 7) continue; if (b[nr][nc] === K) return true; } }
    const RQ = enemySide === "white" ? ["R", "Q"] : ["r", "q"]; for (let r = kr - 1; r >= 0; r--) { const p = b[r][kc]; if (p) { if (RQ.includes(p)) return true; break; } }
    for (let r = kr + 1; r < 8; r++) { const p = b[r][kc]; if (p) { if (RQ.includes(p)) return true; break; } }
    for (let c = kc - 1; c >= 0; c--) { const p = b[kr][c]; if (p) { if (RQ.includes(p)) return true; break; } }
    for (let c = kc + 1; c < 8; c++) { const p = b[kr][c]; if (p) { if (RQ.includes(p)) return true; break; } }
    const BQ = enemySide === "white" ? ["B", "Q"] : ["b", "q"]; for (let r = kr - 1, c = kc - 1; r >= 0 && c >= 0; r--, c--) { const p = b[r][c]; if (p) { if (BQ.includes(p)) return true; break; } }
    for (let r = kr - 1, c = kc + 1; r >= 0 && c < 8; r--, c++) { const p = b[r][c]; if (p) { if (BQ.includes(p)) return true; break; } }
    for (let r = kr + 1, c = kc - 1; r < 8 && c >= 0; r++, c--) { const p = b[r][c]; if (p) { if (BQ.includes(p)) return true; break; } }
    for (let r = kr + 1, c = kc + 1; r < 8 && c < 8; r++, c++) { const p = b[r][c]; if (p) { if (BQ.includes(p)) return true; break; } }
    return false; }
  function generatePseudoMoves(r, c) { const piece = board[r][c]; if (!piece) return []; const me = colorOf(piece); const moves = []; const t = piece.toUpperCase(); function push(nr, nc, extra) { if (!inBounds(nr, nc)) return false;
      const tgt = board[nr][nc]; if (!tgt) { moves.push(Object.assign({ r: nr, c: nc, capture: false }, extra)); return true; }
      if (colorOf(tgt) !== me)
        moves.push(Object.assign({ r: nr, c: nc, capture: true }, extra)); return false; }
    function ray(dr, dc) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { if (!push(nr, nc)) break; nr += dr; nc += dc; } }
    if (t === "P") { const dir = me === "white" ? -1 : 1; const startRow = me === "white" ? 6 : 1; const promoteRow = me === "white" ? 0 : 7; if (inBounds(r + dir, c) && !board[r + dir][c]) {
        moves.push({ r: r + dir, c, capture: false, promote: (r + dir) === promoteRow }); if (r === startRow && !board[r + 2 * dir][c]) { moves.push({ r: r + 2 * dir, c, capture: false, double: true }); } }
      for (const dc of [-1, 1]) { const nr = r + dir, nc = c + dc; if (!inBounds(nr, nc)) continue; if (board[nr][nc] && colorOf(board[nr][nc]) !== me) { moves.push({ r: nr, c: nc, capture: true, promote: nr === promoteRow });
        } else if (enPassant && enPassant.r === nr && enPassant.c === nc) { moves.push({ r: nr, c: nc, capture: true, enPassant: true }); } } } else if (t === "N") {
      for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (inBounds(nr, nc)) push(nr, nc); } } else if (t === "B") {
      for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) ray(dr, dc); } else if (t === "R") { for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) ray(dr, dc); } else if (t === "Q") {
      for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]) ray(dr, dc); } else if (t === "K") { for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { const nr = r + dr, nc = c + dc;
        if (inBounds(nr, nc)) push(nr, nc); }
      const row = me === "white" ? 7 : 0; if (r === row && c === 4 && !inCheck(board, me)) { let cr = castling; if (cr && (cr.wK !== undefined || cr.wQ !== undefined)) { cr = { white: { k: !!cr.wK, q: !!cr.wQ },
            black: { k: !!cr.bK, q: !!cr.bQ } }; }
        if (!cr || typeof cr !== "object" || !cr.white || !cr.black) { cr = { white: { k: false, q: false }, black: { k: false, q: false } }; }
        const rights = cr[me]; const enemy = other(me); if (rights && rights.k && !board[row][5] && !board[row][6] && board[row][7] && board[row][7].toUpperCase() === "R" && !isSquareAttacked(board, row, 5, enemy) &&
            !isSquareAttacked(board, row, 6, enemy)) { moves.push({ r: row, c: 6, capture: false, castle: "k" }); }
        if (rights && rights.q && !board[row][1] && !board[row][2] && !board[row][3] && board[row][0] && board[row][0].toUpperCase() === "R" && !isSquareAttacked(board, row, 3, enemy) && !isSquareAttacked(board, row, 2, enemy)) {
          moves.push({ r: row, c: 2, capture: false, castle: "q" }); } } }
    return moves; }
  function simulate(fr, fc, mv) { const b = clone(board); const piece = b[fr][fc]; if (mv.castle) { const row = fr; if (mv.castle === "k") { b[row][6] = piece; b[row][4] = ""; b[row][5] = b[row][7]; b[row][7] = ""; } else {
        b[row][2] = piece; b[row][4] = ""; b[row][3] = b[row][0]; b[row][0] = ""; } } else if (mv.enPassant) { b[mv.r][mv.c] = piece; b[fr][fc] = ""; b[fr][mv.c] = ""; } else { b[mv.r][mv.c] = piece; b[fr][fc] = ""; }
    return b; }
  function filterLegal(r, c) { const me = colorOf(board[r][c]); return generatePseudoMoves(r, c).filter(mv => { const tgt = board[mv.r] && board[mv.r][mv.c]; if (tgt && tgt.toUpperCase() === "K") return false;
      return !inCheck(simulate(r, c, mv), me); }); }
  function hasAnyLegalMoveFast(color, bd, castle, ep, knownInCheck) { const b = bd || board; const rights = castle || castling; const epSq = (ep === undefined) ? enPassant : ep; const moves = genAllLegalMoves(b, color, rights, epSq, true);
    return (moves && moves.length > 0); }
  function hasAnyLegalMove(color) { return hasAnyLegalMoveFast(color); }
  
  /* ================= R2 引擎核心（原样抽取） ================= */
/* WORKER_CODE_START */ // 本行即 AI Web Worker 代码块的起始标记 WORKER_CODE_START。
  // 原文件仅保留了下方的结束标记 WORKER_CODE_END，缺失起始标记，导致
  const EVAL_WEIGHT = { pawnPushCenter: 20, pawnPushFlank: 15, pawnPassedExtra: 12, pawnOpenLine: 8, spaceCore9: 2, spaceExpand16: 1, mobilityPerMove: 1, mobilityCap: 40, mobilityCheckBonus: 6, rule8Development: 10, rule9CenterPawns: 12,
    rule13Traps: 8, kingSafety: 1.0, kingActivity: 0.6, hangingPieces: 1.2 }; const PIECE_VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 }; const PIECE_VAL_MG = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
  const PIECE_VAL_EG = { P: 120, N: 300, B: 320, R: 550, Q: 950, K: 0 }; function pawnPushBonus(b) { let score = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; if (p === "P") {
        const depth = 6 - r; if (depth === 0) continue; const centerCol = (c === 3 || c === 4); const flank  = (c === 0 || c === 7); let s = 0; s += depth * (centerCol ? EVAL_WEIGHT.pawnPushCenter : (flank ? EVAL_WEIGHT.pawnPushFlank : 15));
        if (r <= 4) s += EVAL_WEIGHT.pawnPassedExtra * (5 - r); if (depth >= 2 && !flank) s += EVAL_WEIGHT.pawnOpenLine * (depth - 1); score += s; } else if (p === "p") { const depth = r - 1; if (depth === 0) continue;
        const centerCol = (c === 3 || c === 4); const flank  = (c === 0 || c === 7); let s = 0; s += depth * (centerCol ? EVAL_WEIGHT.pawnPushCenter : (flank ? EVAL_WEIGHT.pawnPushFlank : 15));
        if (r >= 3) s += EVAL_WEIGHT.pawnPassedExtra * (r - 2); if (depth >= 2 && !flank) s += EVAL_WEIGHT.pawnOpenLine * (depth - 1); score -= s; } }
    return score; }
  function spaceControlScore(b) { let score = 0; const SPACE_W = [ [0,0,0,0,0,0,0,0], [0,0,0,0,0,0,0,0], [0,0,1,1,1,1,0,0], [0,0,1,2,2,1,0,0], [0,0,1,2,2,1,0,0], [0,0,1,1,1,1,0,0], [0,0,0,0,0,0,0,0], [0,0,0,0,0,0,0,0], ];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const w = SPACE_W[r][c]; if (w === 0) continue; const attackers = countAttackersApprox(b, r, c); const coreMult = (w === 2) ? EVAL_WEIGHT.spaceCore9 : EVAL_WEIGHT.spaceExpand16;
      score += (attackers.white - attackers.black) * coreMult; }
    return score; }
  function countAttackersApprox(b, tr, tc) { let white = 0, black = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); const dr = tr - r, dc = tc - c;
      const adr = Math.abs(dr), adc = Math.abs(dc); let hits = false; if (t === "P") hits = (dr === (p === "P" ? -1 : 1) && adc === 1); else if (t === "N") hits = (adr + adc === 3 && adr > 0 && adc > 0);
      else if (t === "B") hits = (adr === adc && adr > 0); else if (t === "R") hits = ((adr === 0) !== (adc === 0)); else if (t === "Q") hits = (adr === adc && adr > 0) || ((adr === 0) !== (adc === 0));
      else if (t === "K") hits = (adr <= 1 && adc <= 1); if (hits) { if (p === t) white++; else black++; } }
    return {white, black}; }
  function mobilityDifference(b) { const wMoves = genAllLegalMoves(b, "white", ALL_RIGHTS, null, true) || []; const bMoves = genAllLegalMoves(b, "black", ALL_RIGHTS, null, true) || []; let wChecks = 0, bChecks = 0;
    for (const m of wMoves) if (m.mv && m.mv.capture === "check") wChecks++; for (const m of bMoves) if (m.mv && m.mv.capture === "check") bChecks++; const base = (wMoves.length - bMoves.length) * EVAL_WEIGHT.mobilityPerMove;
    const cap  = EVAL_WEIGHT.mobilityCap; const clamped = Math.max(-cap, Math.min(cap, base)); const bonus = (wChecks - bChecks) * EVAL_WEIGHT.mobilityCheckBonus; return clamped + bonus; }
  const ALL_RIGHTS = { white: { k: true, q: true }, black: { k: true, q: true } }; function pieceValueAtPhase(t, phase) { const mg = PIECE_VAL_MG[t]; const eg = PIECE_VAL_EG[t]; if (mg === undefined) return 0;
    if (eg === undefined) return mg; return Math.round(mg * phase + eg * (1 - phase)); }
  const PAWN_TABLE = [ [  0,  0,  0,  0,  0,  0,  0,  0], [ 50, 50, 50, 50, 50, 50, 50, 50], [ 10, 10, 20, 30, 30, 20, 10, 10], [  5,  5, 10, 25, 25, 10,  5,  5], [  0,  0,  0, 20, 20,  0,  0,  0], [  5, -5,-10,  0,  0,-10, -5,  5],
    [  5, 10, 10,-20,-20, 10, 10,  5], [  0,  0,  0,  0,  0,  0,  0,  0] ]; const KNIGHT_TABLE = [ [-50,-40,-30,-30,-30,-30,-40,-50], [-40,-20,  0,  0,  0,  0,-20,-40], [-30,  0, 10, 15, 15, 10,  0,-30], [-30,  5, 15, 20, 20, 15,  5,-30],
    [-30,  0, 15, 20, 20, 15,  0,-30], [-30,  5, 10, 15, 15, 10,  5,-30], [-40,-20,  0,  5,  5,  0,-20,-40], [-50,-40,-30,-30,-30,-30,-40,-50] ]; const BISHOP_TABLE = [ [-20,-10,-10,-10,-10,-10,-10,-20], [-10,  0,  0,  0,  0,  0,  0,-10],
    [-10,  0,  5, 10, 10,  5,  0,-10], [-10,  5,  5, 10, 10,  5,  5,-10], [-10,  0, 10, 10, 10, 10,  0,-10], [-10, 10, 10, 10, 10, 10, 10,-10], [-10,  5,  0,  0,  0,  0,  5,-10], [-20,-10,-10,-10,-10,-10,-10,-20] ]; const ROOK_TABLE = [
    [  0,  0,  0,  0,  0,  0,  0,  0], [  5, 10, 10, 10, 10, 10, 10,  5], [ -5,  0,  0,  0,  0,  0,  0, -5], [ -5,  0,  0,  0,  0,  0,  0, -5], [ -5,  0,  0,  0,  0,  0,  0, -5], [ -5,  0,  0,  0,  0,  0,  0, -5],
    [ -5,  0,  0,  0,  0,  0,  0, -5], [  0,  0,  0,  5,  5,  0,  0,  0] ]; const QUEEN_TABLE = [ [-20,-10,-10, -5, -5,-10,-10,-20], [-10,  0,  0,  0,  0,  0,  0,-10], [-10,  0,  5,  5,  5,  5,  0,-10], [ -5,  0,  5,  5,  5,  5,  0, -5],
    [  0,  0,  5,  5,  5,  5,  0, -5], [-10,  5,  5,  5,  5,  5,  0,-10], [-10,  0,  5,  0,  0,  0,  0,-10], [-20,-10,-10, -5, -5,-10,-10,-20] ]; const KING_TABLE = [ [-30,-40,-40,-50,-50,-40,-40,-30], [-30,-40,-40,-50,-50,-40,-40,-30],
    [-30,-40,-40,-50,-50,-40,-40,-30], [-30,-40,-40,-50,-50,-40,-40,-30], [-20,-30,-30,-40,-40,-30,-30,-20], [-10,-20,-20,-20,-20,-20,-20,-10], [ 20, 20,  0,  0,  0,  0, 20, 20], [ 20, 30, 10,  0,  0, 10, 30, 20] ]; const KING_END_TABLE = [
    [-50,-40,-30,-20,-20,-30,-40,-50], [-30,-20,-10,  0,  0,-10,-20,-30], [-30,-10, 20, 30, 30, 20,-10,-30], [-30,-10, 30, 40, 40, 30,-10,-30], [-30,-10, 30, 40, 40, 30,-10,-30], [-30,-10, 20, 30, 30, 20,-10,-30],
    [-30,-30,  0,  0,  0,  0,-30,-30], [-50,-30,-30,-30,-30,-30,-30,-50] ]; const PAWN_END_TABLE = [ [  0,  0,  0,  0,  0,  0,  0,  0], [ 80, 80, 80, 80, 80, 80, 80, 80], [ 30, 30, 40, 50, 50, 40, 30, 30], [ 15, 15, 25, 35, 35, 25, 15, 15],
    [  5,  5, 15, 25, 25, 15,  5,  5], [  0,  0,  5, 10, 10,  5,  0,  0], [  0,  0,  0,-10,-10,  0,  0,  0], [  0,  0,  0,  0,  0,  0,  0,  0] ]; const KNIGHT_END_TABLE = [ [-50,-30,-20,-15,-15,-20,-30,-50],
    [-30,-15,  0,  5,  5,  0,-15,-30], [-20,  0, 10, 15, 15, 10,  0,-20], [-15,  5, 15, 20, 20, 15,  5,-15], [-15,  5, 15, 20, 20, 15,  5,-15], [-20,  0, 10, 15, 15, 10,  0,-20], [-30,-15,  0,  5,  5,  0,-15,-30],
    [-50,-30,-20,-15,-15,-20,-30,-50] ]; const BISHOP_END_TABLE = [ [-20,-10, -5,  0,  0, -5,-10,-20], [-10,  0,  5,  5,  5,  5,  0,-10], [ -5,  5,  5, 10, 10,  5,  5, -5], [  0,  5, 10, 15, 15, 10,  5,  0],
    [  0,  5, 10, 15, 15, 10,  5,  0], [ -5,  5,  5, 10, 10,  5,  5, -5], [-10,  0,  5,  5,  5,  5,  0,-10], [-20,-10, -5,  0,  0, -5,-10,-20] ]; const ROOK_END_TABLE = [ [ -5,  0,  5, 10, 10,  5,  0, -5], [  0, 10, 15, 20, 20, 15, 10,  0],
    [  0, 10, 15, 20, 20, 15, 10,  0], [  0,  5, 10, 15, 15, 10,  5,  0], [  0,  5, 10, 15, 15, 10,  5,  0], [  0,  5, 10, 15, 15, 10,  5,  0], [  0,  5, 10, 15, 15, 10,  5,  0], [ -5,  0,  5, 10, 10,  5,  0, -5] ]; const QUEEN_END_TABLE = [
    [-20,-10, -5,  0,  0, -5,-10,-20], [-10,  0,  5,  5,  5,  5,  0,-10], [ -5,  5,  5, 10, 10,  5,  5, -5], [  0,  5, 10, 15, 15, 10,  5,  0], [  0,  5, 10, 15, 15, 10,  5,  0], [ -5,  5,  5, 10, 10,  5,  5, -5],
    [-10,  0,  5,  5,  5,  5,  0,-10], [-20,-10, -5,  0,  0, -5,-10,-20] ]; const POS_TABLE = { P: PAWN_TABLE, N: KNIGHT_TABLE, B: BISHOP_TABLE, R: ROOK_TABLE, Q: QUEEN_TABLE, K: KING_TABLE };
  const POS_END_TABLE = { P: PAWN_END_TABLE, N: KNIGHT_END_TABLE, B: BISHOP_END_TABLE, R: ROOK_END_TABLE, Q: QUEEN_END_TABLE, K: KING_END_TABLE }; function calcPhase(b) { let phase = 0; const phaseWeight = { N: 1, B: 1, R: 2, Q: 4 };
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const w = phaseWeight[p.toUpperCase()]; if (w) phase += w; } }
    const total = 24; return Math.min(1, phase / total); }
  function posValue(piece, r, c, endgame, phase) { const t = piece.toUpperCase(); const mgTable = POS_TABLE[t]; const egTable = POS_END_TABLE[t]; if (!mgTable) return 0; const ph = (phase === undefined || phase === null) ? 1 : phase;
    const mgV = isWhite(piece) ? mgTable[r][c] : -mgTable[7 - r][c]; if (!egTable) return mgV; const egV = isWhite(piece) ? egTable[r][c] : -egTable[7 - r][c]; return Math.round(mgV * ph + egV * (1 - ph)); }
  function isEndgame(b) { let wMat = 0, bMat = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "K") continue; const v = PIECE_VAL[t];
        if (isWhite(p)) wMat += v; else bMat += v; } }
    return Math.min(wMat, bMat) < 1800; }
  function rookOpenBonus(b, color) { let bonus = 0; const rookChar = color === "white" ? "R" : "r"; const targetRow = color === "white" ? 1 : 6; for (let c = 0; c < 8; c++) { for (let r = 0; r < 8; r++) { if (b[r][c] === rookChar) {
          const pawnChar = color === "white" ? "P" : "p"; let blocked = false; for (let r2 = 0; r2 < 8; r2++) { if (b[r2][c] === pawnChar) { blocked = true; break; } }
          if (!blocked) bonus += 20; if (r === targetRow) bonus += 30; break; } } }
    return bonus; }
  function kingSafety(b, kingPos, pawns, color, endgame) { if (endgame) return 0; let bonus = 0; const kr = kingPos.r, kc = kingPos.c; const pawnChar = color === "white" ? "P" : "p"; const enemyColor = color === "white" ? "black" : "white";
    const castled = (color === "white" && (kr === 7 && (kc === 6 || kc === 2))) || (color === "black" && (kr === 0 && (kc === 6 || kc === 2))); if (castled) bonus += 40; const shieldDir = color === "white" ? -1 : 1;
    const shieldRow = kr + shieldDir; if (inBounds(shieldRow, kc) && b[shieldRow][kc] === pawnChar) bonus += 15; if (inBounds(shieldRow, kc - 1) && b[shieldRow][kc - 1] === pawnChar) bonus += 10;
    if (inBounds(shieldRow, kc + 1) && b[shieldRow][kc + 1] === pawnChar) bonus += 10; let shieldCount = 0; if (inBounds(shieldRow, kc) && b[shieldRow][kc] === pawnChar) shieldCount++;
    if (inBounds(shieldRow, kc - 1) && b[shieldRow][kc - 1] === pawnChar) shieldCount++; if (inBounds(shieldRow, kc + 1) && b[shieldRow][kc + 1] === pawnChar) shieldCount++; if (shieldCount === 3) bonus += 25; if (castled && kc === 6) {
      const hCol = 7; let hPawnExists = false; for (let r = 0; r < 8; r++) if (b[r][hCol] === pawnChar) { hPawnExists = true; break; }
      if (!hPawnExists) bonus -= 8; const gCol = 6; const gPawnRow = color === "white" ? 6 : 1; if (b[gPawnRow][gCol] !== pawnChar) bonus -= 5; const fCol = 5; const fPawnRow = color === "white" ? 6 : 1;
      if (b[fPawnRow][fCol] !== pawnChar) bonus -= 8; }
    if (castled && kc === 2) { const bCol = 1; let bPawnExists = false; for (let r = 0; r < 8; r++) if (b[r][bCol] === pawnChar) { bPawnExists = true; break; }
      if (!bPawnExists) bonus -= 8; const cCol = 2; const cPawnRow = color === "white" ? 6 : 1; if (b[cPawnRow][cCol] !== pawnChar) bonus -= 5; }
    if (!castled && kc >= 3 && kc <= 4) bonus -= 200; let fileOpen = true; for (let r = 0; r < 8; r++) { if (b[r][kc] === pawnChar) { fileOpen = false; break; } }
    if (fileOpen && !castled) bonus -= 30; const enemyQueenChar = color === "white" ? "q" : "Q"; const enemyRookChar = color === "white" ? "r" : "R"; for (let r = 0; r < 8; r++) { const p = b[r][kc];
      if (p && (p === enemyQueenChar || p === enemyRookChar)) { let pathClear = true; const minR = Math.min(r, kr), maxR = Math.max(r, kr); for (let rr = minR + 1; rr < maxR; rr++) { if (b[rr][kc]) { pathClear = false; break; } }
        if (pathClear) { bonus -= (p === enemyQueenChar) ? 35 : 25; } } }
    const fCol = color === "white" ? 5 : 4; const fStartRow = color === "white" ? 6 : 1; const fPawnMoved = b[fStartRow][fCol] !== pawnChar; if (fPawnMoved) bonus -= 15; let kingZoneAttacks = 0; const kingZone = [];
    for (let dr = -1; dr <= 1; dr++) { for (let dc = -1; dc <= 1; dc++) { if (dr === 0 && dc === 0) continue; const nr = kr + dr, nc = kc + dc; if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) kingZone.push({ r: nr, c: nc }); } }
    for (const sq of kingZone) { if (isSquareAttacked(b, sq.r, sq.c, enemyColor)) kingZoneAttacks++; }
    if (kingZoneAttacks >= 4) bonus -= 40; else if (kingZoneAttacks >= 3) bonus -= 25; else if (kingZoneAttacks >= 2) bonus -= 12; const queenChar = color === "white" ? "Q" : "q"; const rookChar = color === "white" ? "R" : "r";
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const pColor = isWhite(p) ? "white" : "black"; if (pColor === enemyColor && (p === queenChar || p === rookChar)) {
          const dist = Math.abs(r - kr) + Math.abs(c - kc); if (dist <= 3) bonus -= 10; if (dist <= 2) bonus -= 20; if (c === kc) { let pathClear = true; const minR = Math.min(r, kr), maxR = Math.max(r, kr);
            for (let rr = minR + 1; rr < maxR; rr++) { if (b[rr][c]) { pathClear = false; break; } }
            if (pathClear) bonus -= 25; } } } }
    return bonus; }
  function enhancedPawnStructure(wPawns, bPawns, board) { let score = 0; function advancedPawnAnalysis(pawns, enemyPawns, sign, board) { if (pawns.length === 0) return; const byCol = {}; for (const p of pawns) {
        if (!byCol[p.c]) byCol[p.c] = []; byCol[p.c].push(p.r); }
      for (const c in byCol) byCol[c].sort((a, b) => a - b); const enemyByCol = {}; for (const ep of enemyPawns) { if (!enemyByCol[ep.c]) enemyByCol[ep.c] = []; enemyByCol[ep.c].push(ep.r); }
      const occupiedCols = Object.keys(byCol).map(Number).sort((a, b) => a - b); let islandCount = 0; let lastCol = -10; for (const col of occupiedCols) { if (col !== lastCol + 1) islandCount++; lastCol = col; }
      if (islandCount >= 2) score -= sign * (islandCount - 1) * 18; for (const c in byCol) { const rows = byCol[c]; if (rows.length > 1) { const dup = rows.length - 1; score -= sign * (25 * dup + 15 * Math.max(0, dup - 1));
          const cn = Number(c); const hasLeft = byCol[cn - 1] !== undefined; const hasRight = byCol[cn + 1] !== undefined; if (!hasLeft && !hasRight) score -= sign * 35; } }
      for (const c in byCol) { const cn = Number(c); if (byCol[cn - 1] === undefined && byCol[cn + 1] === undefined) { const rows = byCol[cn]; const frontRow = sign > 0 ? Math.min(...rows) : Math.max(...rows); let isoPenalty = 20;
          const distToPromo = sign > 0 ? 7 - frontRow : frontRow; if (distToPromo <= 2) isoPenalty -= 5; if (distToPromo <= 1) isoPenalty -= 10; score -= sign * isoPenalty; } }
      let chainScore = 0; const cols = Object.keys(byCol).map(Number).sort((a, b) => a - b); for (let i = 0; i < cols.length - 1; i++) { const c1 = cols[i], c2 = cols[i + 1]; if (c2 - c1 !== 1) continue; const r1 = byCol[c1];
        const r2 = byCol[c2]; let minDiff = Infinity; for (const a of r1) for (const b of r2) minDiff = Math.min(minDiff, Math.abs(a - b)); if (minDiff <= 1) chainScore += 10; if (minDiff === 0) chainScore += 5; }
      score += sign * chainScore; for (const c in byCol) { const rows = byCol[c]; const frontRow = sign > 0 ? Math.min(...rows) : Math.max(...rows); let blocked = false; for (const ec of Object.keys(enemyByCol)) { const ecNum = Number(ec);
          if (Math.abs(ecNum - Number(c)) <= 1) { for (const er of enemyByCol[ec]) { if (sign > 0 && er > frontRow) { blocked = true; break; }
              if (sign < 0 && er < frontRow) { blocked = true; break; } } }
          if (blocked) break; }
        if (!blocked) { const distToPromo = sign > 0 ? 7 - frontRow : frontRow; const passerBonus = 25 + (6 - distToPromo) * 8; let safeBonus = 0; const cn = Number(c); const protectDir = sign > 0 ? 1 : -1;
          if (frontRow + protectDir >= 0 && frontRow + protectDir < 8) { if ((byCol[cn - 1] || []).includes(frontRow + protectDir) || (byCol[cn + 1] || []).includes(frontRow + protectDir)) { safeBonus += 10; } }
          score += sign * (passerBonus + safeBonus); } }
      for (const c in byCol) { const cn = Number(c); for (const r of byCol[cn]) { const fwdRow = sign > 0 ? r - 1 : r + 1; if (fwdRow >= 0 && fwdRow < 8 && board[fwdRow][cn] === "") { score += sign * 2; } } } }
    advancedPawnAnalysis(wPawns, bPawns, 1, board); advancedPawnAnalysis(bPawns, wPawns, -1, board); return score; }
  function rookOnSeventh(board) { let score = 0; for (let c = 0; c < 8; c++) { if (board[1][c] === 'R') score += 30; if (board[6][c] === 'r') score -= 30; }
    return score; }
  function bishopPairBonus(board) { let score = 0; let wLightBishop = false, wDarkBishop = false; let bLightBishop = false, bDarkBishop = false; let wMinorOnly = false, bMinorOnly = false; let bHasMajor = false; let wHasMajor = false;
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = board[r][c]; if (!p) continue; const t = p.toUpperCase(); if (p === 'B') { if ((r + c) % 2 === 0) wLightBishop = true; else wDarkBishop = true; } else if (p === 'b') {
          if ((r + c) % 2 === 0) bLightBishop = true; else bDarkBishop = true; }
        if (t === "Q" || t === "R") { if (isWhite(p)) wHasMajor = true; else bHasMajor = true; } } }
    if (wLightBishop && wDarkBishop) { score += 60; if (!bHasMajor) score += 30; }
    if (bLightBishop && bDarkBishop) { score -= 60; if (!wHasMajor) score -= 30; }
    return score; }
  function kingTropism(b, wKingPos, bKingPos) { let score = 0; if (!wKingPos || !bKingPos) return 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p || !isWhite(p)) continue; const t = p.toUpperCase();
        if (t === "P" || t === "K") continue; const dist = Math.abs(r - bKingPos.r) + Math.abs(c - bKingPos.c); if (dist <= 2) score += 15; else if (dist <= 3) score += 8; else if (dist <= 4) score += 3;
        if ((t === "Q" || t === "R") && dist <= 3) score += 10; } }
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p || isWhite(p)) continue; const t = p.toUpperCase(); if (t === "P" || t === "K") continue;
        const dist = Math.abs(r - wKingPos.r) + Math.abs(c - wKingPos.c); if (dist <= 2) score -= 15; else if (dist <= 3) score -= 8; else if (dist <= 4) score -= 3; if ((t === "Q" || t === "R") && dist <= 3) score -= 10; } }
    return score; }
  function pawnStructure(wPawns, bPawns) { let score = 0; function analyzePawns(pawns, sign) { const cols = {}; for (const p of pawns) { if (!cols[p.c]) cols[p.c] = []; cols[p.c].push(p); }
      for (const c in cols) { const count = cols[c].length; if (count > 1) { score += sign * (-20 * (count - 1) - 10 * (count - 2)); } }
      const enemyPawns = sign > 0 ? bPawns : wPawns; const enemyCols = {}; for (const ep of enemyPawns) { if (!enemyCols[ep.c]) enemyCols[ep.c] = []; enemyCols[ep.c].push(ep); }
      for (const p of pawns) { const c = p.c; const hasLeft = cols[c - 1] && cols[c - 1].length > 0; const hasRight = cols[c + 1] && cols[c + 1].length > 0; if (!hasLeft && !hasRight) { score += sign * (-15);
          if (cols[c].length > 1) score += sign * (-10); }
        let isPasser = true; for (const ep of enemyPawns) { if (ep.c === c) { isPasser = false; break; }
          if (ep.c === c - 1 || ep.c === c + 1) { if ((sign > 0 && ep.r < p.r) || (sign < 0 && ep.r > p.r)) { isPasser = false; break; } } }
        if (isPasser) { const advanceBonus = sign > 0 ? (7 - p.r) * 10 : p.r * 10; score += sign * (30 + advanceBonus); const safeLeft = !enemyCols[c - 1] || enemyCols[c - 1].every(ep => (sign > 0 ? ep.r > p.r : ep.r < p.r));
          const safeRight = !enemyCols[c + 1] || enemyCols[c + 1].every(ep => (sign > 0 ? ep.r > p.r : ep.r < p.r)); if (safeLeft && safeRight) score += sign * 15; }
        const forwardRow = sign > 0 ? p.r - 1 : p.r + 1; if (forwardRow >= 0 && forwardRow <= 7) { const supportLeft = cols[c - 1] && cols[c - 1].some(sp => (sign > 0 ? sp.r < p.r : sp.r > p.r));
          const supportRight = cols[c + 1] && cols[c + 1].some(sp => (sign > 0 ? sp.r < p.r : sp.r > p.r)); if (!supportLeft && !supportRight && !isPasser) { score += sign * (-12); } } }
      for (let c = 0; c < 7; c++) { const left = cols[c]; const right = cols[c + 1]; if (!left || !right) continue; const leftFront = sign > 0 ? Math.min(...left.map(p => p.r)) : Math.max(...left.map(p => p.r));
        const rightFront = sign > 0 ? Math.min(...right.map(p => p.r)) : Math.max(...right.map(p => p.r)); if (Math.abs(leftFront - rightFront) <= 1) { score += sign * 8; } } }
    analyzePawns(wPawns, 1); analyzePawns(bPawns, -1); return score; }
  function centerControl(b) { let score = 0; const center = [[3,3],[3,4],[4,3],[4,4]]; const extended = [[2,3],[2,4],[3,2],[3,5],[4,2],[4,5],[5,3],[5,4]]; for (const [r,c] of center) { const p = b[r][c]; if (p) { if (isWhite(p)) score += 15;
        else score -= 15; } }
    for (const [r,c] of extended) { const p = b[r][c]; if (p) { if (isWhite(p)) score += 5; else score -= 5; } }
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "K") continue; const moves = generatePseudoMovesForBoard(b, r, c); let centerAttacks = 0;
        let extendedAttacks = 0; for (const mv of moves) { for (const [cr, cc] of center) { if (mv.r === cr && mv.c === cc) { centerAttacks++; break; } }
          for (const [er, ec] of extended) { if (mv.r === er && mv.c === ec) { extendedAttacks++; break; } } }
        const bonus = centerAttacks * 4 + extendedAttacks * 1; if (isWhite(p)) score += bonus; else score -= bonus; } }
    return score; }
  function spaceAdvantage(b) { let whiteSpace = 0; let blackSpace = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "K" || t === "P") continue;
        if (isWhite(p) && r <= 3) whiteSpace++; if (!isWhite(p) && r >= 4) blackSpace++; } }
    return (whiteSpace - blackSpace) * 6; }
  function pieceActivity(b) { let score = 0; const targets = [[3,3],[3,4],[4,3],[4,4],[2,3],[2,4],[5,3],[5,4]]; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase();
        if (t === "K" || t === "P") continue; const pseudo = generatePseudoMovesForBoard(b, r, c); let centerAttacks = 0; for (const mv of pseudo) { for (const [tr,tc] of targets) { if (mv.r === tr && mv.c === tc) { centerAttacks++; break; }
          } }
        const mobWeight = t === "N" ? 2 : t === "B" ? 2 : t === "R" ? 1 : 1; const mobCap = t === "R" ? 14 : t === "Q" ? 16 : 12; const mobBonus = Math.min(pseudo.length, mobCap) * mobWeight; const bonus = centerAttacks * 3 + mobBonus;
        if (isWhite(p)) score += bonus; else score -= bonus; } }
    return score; }
  function generatePseudoMovesForBoard(b, r, c) { const p = b[r][c]; if (!p) return []; const t = p.toUpperCase(); const side = isWhite(p) ? "white" : "black"; const moves = []; function push(nr, nc) { if (!inBounds(nr, nc)) return false;
      const tgt = b[nr][nc]; if (!tgt) { moves.push({r: nr, c: nc}); return true; }
      if ((side === "white" && !isWhite(tgt)) || (side === "black" && isWhite(tgt)))
        moves.push({r: nr, c: nc}); return false; }
    function ray(dr, dc) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { if (!push(nr, nc)) break; nr += dr; nc += dc; } }
    if (t === "N") { for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) push(r+dr, c+dc); } else if (t === "B") { for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) ray(dr, dc); } else if (t === "R") {
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) ray(dr, dc); } else if (t === "Q") { for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]) ray(dr, dc); } else if (t === "K") {
      for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) push(r+dr, c+dc); }
    return moves; }
  function endgameEvaluation(b, wPawns, bPawns, wKingPos, bKingPos) { let score = 0; let wRooks = 0, bRooks = 0, wBishops = 0, bBishops = 0; let wKnights = 0, bKnights = 0, wQueens = 0, bQueens = 0; for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; if (p === "R") wRooks++; else if (p === "r") bRooks++; else if (p === "B") wBishops++; else if (p === "b") bBishops++; else if (p === "N") wKnights++;
        else if (p === "n") bKnights++; else if (p === "Q") wQueens++; else if (p === "q") bQueens++; } }
    if (wRooks >= 2) { score += doubleRookEndgameBonus(b, wKingPos, true); }
    if (bRooks >= 2) { score -= doubleRookEndgameBonus(b, bKingPos, false); }
    if (wRooks >= 1 && (wBishops >= 1 || wKnights >= 1)) { score += rookMinorEndgameBonus(b, wKingPos, "white"); }
    if (bRooks >= 1 && (bBishops >= 1 || bKnights >= 1)) { score -= rookMinorEndgameBonus(b, bKingPos, "black"); }
    if (wQueens >= 1 && wRooks === 0) { score += queenEndgameBonus(b, wKingPos, "white"); }
    if (bQueens >= 1 && bRooks === 0) { score -= queenEndgameBonus(b, bKingPos, "black"); }
    for (const wp of wPawns) { if (wp.r <= 2) { score += (3 - wp.r) * 40; if (wKingPos && Math.abs(wKingPos.r - wp.r) <= 1 && Math.abs(wKingPos.c - wp.c) <= 1) { score += 30; } } }
    for (const bp of bPawns) { if (bp.r >= 5) { score -= (bp.r - 4) * 40; if (bKingPos && Math.abs(bKingPos.r - bp.r) <= 1 && Math.abs(bKingPos.c - bp.c) <= 1) { score -= 30; } } }
    if (wPawns.length === 1 && bPawns.length === 0 && wKingPos && bKingPos) { const kpk = kpkSolver(wPawns[0], wKingPos, bKingPos, true); score += kpk.bonus; if (kpk.result === 'unknown') {
        score += kpEndgameEval(wPawns[0], wKingPos, bKingPos, true); } }
    if (bPawns.length === 1 && wPawns.length === 0 && wKingPos && bKingPos) { const kpk = kpkSolver(bPawns[0], bKingPos, wKingPos, false); score -= kpk.bonus; if (kpk.result === 'unknown') {
        score -= kpEndgameEval(bPawns[0], bKingPos, wKingPos, false); } }
    let wRookPos = null, bRookPos = null, wBishopPos = null, bBishopPos = null; let wKnightPos = null, bKnightPos = null, wQueenPos = null, bQueenPos = null; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c];
        if (!p) continue; if (p === "R" && !wRookPos) wRookPos = {r, c}; else if (p === "r" && !bRookPos) bRookPos = {r, c}; else if (p === "B" && !wBishopPos) wBishopPos = {r, c}; else if (p === "b" && !bBishopPos) bBishopPos = {r, c};
        else if (p === "N" && !wKnightPos) wKnightPos = {r, c}; else if (p === "n" && !bKnightPos) bKnightPos = {r, c}; else if (p === "Q" && !wQueenPos) wQueenPos = {r, c}; else if (p === "q" && !bQueenPos) bQueenPos = {r, c}; } }
    if (wKingPos && bKingPos && wRookPos
        && wRooks === 1 && bRooks === 0
        && wBishops === 0 && bBishops === 0
        && wKnights === 0 && bKnights === 0
        && wQueens === 0 && bQueens === 0
        && wPawns.length === 0 && bPawns.length === 0) { score += krvkSolver(wRookPos, wKingPos, bKingPos, true).bonus; }
    if (wKingPos && bKingPos && bRookPos
        && bRooks === 1 && wRooks === 0
        && bBishops === 0 && wBishops === 0
        && bKnights === 0 && wKnights === 0
        && bQueens === 0 && wQueens === 0
        && bPawns.length === 0 && wPawns.length === 0) { score -= krvkSolver(bRookPos, bKingPos, wKingPos, false).bonus; }
    if (wKingPos && bKingPos && wBishopPos && wKnightPos
        && wBishops === 1 && bBishops === 0
        && wKnights === 1 && bKnights === 0
        && wRooks === 0 && bRooks === 0
        && wQueens === 0 && bQueens === 0
        && wPawns.length === 0 && bPawns.length === 0) { score += kbnvkSolver(wBishopPos, wKnightPos, wKingPos, bKingPos).bonus; }
    if (wKingPos && bKingPos && bBishopPos && bKnightPos
        && bBishops === 1 && wBishops === 0
        && bKnights === 1 && wKnights === 0
        && bRooks === 0 && wRooks === 0
        && bQueens === 0 && wQueens === 0
        && bPawns.length === 0 && wPawns.length === 0) { score -= kbnvkSolver(bBishopPos, bKnightPos, bKingPos, wKingPos).bonus; }
    if (wKingPos && bKingPos && wQueenPos
        && wQueens === 1 && bQueens === 0
        && wRooks === 0 && bRooks === 0
        && wBishops === 0 && bBishops === 0
        && wKnights === 0 && bKnights === 0
        && wPawns.length === 0 && bPawns.length === 1) { const res = kqvkPvsKPSolver(bPawns[0], bKingPos, wKingPos, false); if (res.result === 'win_for_queen') score += res.bonus; else if (res.result === 'draw') score += res.bonus;
      else score += res.bonus; }
    if (wKingPos && bKingPos && bQueenPos
        && bQueens === 1 && wQueens === 0
        && bRooks === 0 && wRooks === 0
        && bBishops === 0 && wBishops === 0
        && bKnights === 0 && wKnights === 0
        && bPawns.length === 0 && wPawns.length === 1) { const res = kqvkPvsKPSolver(wPawns[0], wKingPos, bKingPos, true); if (res.result === 'win_for_queen') score -= res.bonus; else if (res.result === 'draw') score -= res.bonus;
      else score -= res.bonus; }
    return score; }
  function kpEndgameEval(pawn, myKing, enemyKing, isWhite) { let score = 0; const dir = isWhite ? -1 : 1; const promoRow = isWhite ? 0 : 7; const pawnDist = isWhite ? pawn.r : (7 - pawn.r); const file = pawn.c;
    if ((file === 0 || file === 7) && pawnDist <= 2) { const cornerRow = isWhite ? 0 : 7; const cornerCol = file; if (enemyKing.r === cornerRow && enemyKing.c === cornerCol) { return -50; } }
    const myKingInFront = (isWhite && myKing.r < pawn.r) || (!isWhite && myKing.r > pawn.r); if (myKingInFront) { score += 60; const frontRow = pawn.r + dir;
      const kingsAligned = (myKing.r === frontRow) && (Math.abs(myKing.c - enemyKing.c) <= 1); const kingInFront = (myKing.r === enemyKing.r + 2 * dir) || (Math.abs(myKing.r - enemyKing.r) === 2 && myKing.c === enemyKing.c);
      if (kingsAligned && kingInFront) { score += 50; } } else { score -= 20; }
    score += (7 - pawnDist) * 8; const enemyDist = Math.abs(enemyKing.r - pawn.r) + Math.abs(enemyKing.c - pawn.c); score += Math.max(0, (8 - enemyDist) * 4); return score; }
  function kpkSolver(pawn, myKing, enemyKing, isWhitePawn) { const dir = isWhitePawn ? -1 : 1; const promoRow = isWhitePawn ? 0 : 7; const pawnRow = pawn.r, pawnCol = pawn.c; let pawnStepsToPromo = isWhitePawn ? pawnRow : (7 - pawnRow);
    const pawnOnStartRow = (isWhitePawn && pawnRow === 6) || (!isWhitePawn && pawnRow === 1); if (pawnOnStartRow) pawnStepsToPromo -= 1; const kingDistToPromo = Math.abs(enemyKing.r - promoRow) + Math.abs(enemyKing.c - pawnCol);
    if (pawnCol === 0 || pawnCol === 7) { const cornerR = promoRow, cornerC = pawnCol; const distToCorner = Math.abs(enemyKing.r - cornerR) + Math.abs(enemyKing.c - cornerC);
      const myKingDistToCorner = Math.abs(myKing.r - cornerR) + Math.abs(myKing.c - cornerC); if (distToCorner <= 1 && myKingDistToCorner >= 2 && pawnStepsToPromo <= 2) { return { result: 'draw', bonus: -100, why: '车兵和棋形（对方王占据升变角）' }; }
      if (distToCorner <= 2 && pawnStepsToPromo <= 1) { return { result: 'draw', bonus: -80, why: '车兵和棋（对方王进入升变角邻域）' }; } }
    let keySquares = []; for (let dc = -1; dc <= 1; dc++) { const c1 = pawnCol + dc; if (c1 >= 0 && c1 < 8) { const r1 = pawnRow - 2 * dir; if (r1 >= 0 && r1 < 8) keySquares.push({r: r1, c: c1}); const r2 = pawnRow - dir;
        if (r2 >= 0 && r2 < 8) keySquares.push({r: r2, c: c1}); } }
    let myKingOnKey = false; for (const k of keySquares) { if (myKing.r === k.r && myKing.c === k.c) { myKingOnKey = true; break; } }
    let opposition = false; if (myKing.c === enemyKing.c) { const dist = Math.abs(myKing.r - enemyKing.r); if (dist === 2) opposition = true; }
    if (myKing.r === enemyKing.r) { const dist = Math.abs(myKing.c - enemyKing.c); if (dist === 2) opposition = true; }
    const dr = Math.abs(myKing.r - enemyKing.r); const dc = Math.abs(myKing.c - enemyKing.c); if (dr === 2 && dc === 2) opposition = true; if (dr === 2 && dc === 0) opposition = true; if (dr === 0 && dc === 2) opposition = true;
    if (myKingOnKey) { if ((pawnCol === 0 || pawnCol === 7) && pawnStepsToPromo <= 1) { const distToCorner = Math.abs(enemyKing.r - promoRow) + Math.abs(enemyKing.c - pawnCol); if (distToCorner <= 2) {
          return { result: 'draw', bonus: -60, why: '车兵和棋（对方王临近升变角）' }; } }
      return { result: 'win', bonus: 200, why: '强方王占据关键格，必胜' }; }
    const myKingInFront = (isWhitePawn && myKing.r < pawnRow) || (!isWhitePawn && myKing.r > pawnRow); if (myKingInFront && opposition) { return { result: 'win', bonus: 150, why: '王在兵前+对峙，必胜' }; }
    const squareSize = pawnStepsToPromo + 1; const enemyCanCatch = kingDistToPromo <= pawnStepsToPromo + 1; if (!enemyCanCatch) { if (pawnOnStartRow) { return { result: 'win', bonus: 120, why: '正方形法则：对方王追不上兵' }; }
      return { result: 'win', bonus: 100, why: '正方格法则：对方王追不上兵' }; }
    const enemyKingInFront = (isWhitePawn && enemyKing.r < pawnRow) || (!isWhitePawn && enemyKing.r > pawnRow); if (enemyKingInFront) { if (kingDistToPromo <= pawnStepsToPromo) {
        return { result: 'draw', bonus: -60, why: '弱方王在兵前+能进入正方形=和棋' }; } }
    const myKingDistToPawn = Math.abs(myKing.r - pawnRow) + Math.abs(myKing.c - pawnCol); const enemyKingDistToPawn = Math.abs(enemyKing.r - pawnRow) + Math.abs(enemyKing.c - pawnCol); if (myKingDistToPawn <= 2 && enemyKingDistToPawn >= 3) {
      return { result: 'unknown', bonus: 50, why: '强方王距兵近，可能胜（继续搜索）' }; }
    if (enemyKingDistToPawn <= 2 && myKingDistToPawn >= 3) { return { result: 'unknown', bonus: -50, why: '弱方王距兵近，可能和棋（继续搜索）' }; }
    return { result: 'unknown', bonus: 0, why: '复杂KPK局面，由搜索决定' }; }
  function krvkSolver(rook, myKing, enemyKing, isWhite) { let bonus = 200; const ekR = enemyKing.r, ekC = enemyKing.c; const distToEdge = Math.min(ekR, 7-ekR, ekC, 7-ekC); bonus += (3 - distToEdge) * 30; const distToCorner = Math.min(
      ekR + ekC, ekR + (7 - ekC), (7 - ekR) + ekC, (7 - ekR) + (7 - ekC) ); bonus += Math.max(0, (14 - distToCorner * 2)) * 4; let rookSealed = false; if (rook.r === ekR) { const centerDirR = ekR < 3.5 ? 1 : -1;
      const escapeDir = ekR < 4 ? (7 - ekR) : -ekR; if (distToEdge === 0 && rook.r === ekR) rookSealed = true; }
    if (rook.c === ekC) { if (distToEdge === 0 && rook.c === ekC) rookSealed = true; }
    if (rookSealed) bonus += 60; const kingChebyshev = Math.max(Math.abs(myKing.r - ekR), Math.abs(myKing.c - ekC)); if (kingChebyshev <= 2) bonus += 50; else if (kingChebyshev <= 3) bonus += 25;
    const rkManhattan = Math.abs(rook.r - ekR) + Math.abs(rook.c - ekC); if (rkManhattan <= 1) { bonus -= 80; } else if (rkManhattan <= 3) { bonus += 30; }
    const rookUnderAttack = Math.abs(rook.r - ekR) <= 1 && Math.abs(rook.c - ekC) <= 1; const myKingProtectsRook = Math.abs(myKing.r - rook.r) <= 1 && Math.abs(myKing.c - rook.c) <= 1; if (rookUnderAttack && !myKingProtectsRook) bonus -= 60;
    if (rookUnderAttack && myKingProtectsRook) bonus += 40; return { result: 'win', bonus, why: 'KRvK必胜（车+王对单王无和棋）' }; }
  function kqvkPvsKPSolver(pawn, pawnKing, queenKing, pawnIsWhite) { const promoRow = pawnIsWhite ? 0 : 7; const dir = pawnIsWhite ? -1 : 1; const pawnStepsToPromo = pawnIsWhite ? pawn.r : (7 - pawn.r); if (pawnStepsToPromo > 1) {
      return { result: 'win_for_queen', bonus: 150, why: '后对兵非7路=必胜' }; }
    const queenKingDistToPromo = Math.max( Math.abs(queenKing.r - promoRow), Math.abs(queenKing.c - pawn.c) ); const pawnKingProtects = Math.abs(pawnKing.r - pawn.r) <= 1 && Math.abs(pawnKing.c - pawn.c) <= 1; const pawnCol = pawn.c;
    const centerColsDraw = [1, 3, 4, 6]; const isDrawCol = centerColsDraw.includes(pawnCol); if (queenKingDistToPromo > 2 && pawnKingProtects && isDrawCol) { return { result: 'draw', bonus: -200, why: 'KQvKP经典和棋（第7路b/d/e/g兵+王支持+后王太远）' }; }
    const cornerColsDraw = [0, 2, 5, 7]; if (queenKingDistToPromo > 3 && pawnKingProtects && cornerColsDraw.includes(pawnCol)) { return { result: 'draw', bonus: -150, why: 'KQvKP和棋（第7路a/c/f/h兵+王支持+后王远）' }; }
    if (queenKingDistToPromo <= 2 || !pawnKingProtects) { return { result: 'win_for_queen', bonus: 120, why: '后对第7路兵：王赶得上或兵无支持=胜' }; }
    return { result: 'unknown', bonus: 0, why: '复杂KQvKP，搜索决定' }; }
  function kbnvkSolver(bishop, knight, myKing, enemyKing) { const isDarkBishop = (bishop.r + bishop.c) % 2 === 0; const correctCorners = isDarkBishop
      ? [{r:0,c:0},{r:7,c:7}]
      : [{r:0,c:7},{r:7,c:0}]; const wrongCorners = isDarkBishop
      ? [{r:0,c:7},{r:7,c:0}]
      : [{r:0,c:0},{r:7,c:7}]; let bonus = 150; let minDistCorrect = 999; for (const cc of correctCorners) { const d = Math.abs(enemyKing.r - cc.r) + Math.abs(enemyKing.c - cc.c); if (d < minDistCorrect) minDistCorrect = d; }
    bonus += (14 - minDistCorrect) * 10; let minDistWrong = 999; for (const wc of wrongCorners) { const d = Math.abs(enemyKing.r - wc.r) + Math.abs(enemyKing.c - wc.c); if (d < minDistWrong) minDistWrong = d; }
    bonus += Math.min(8, minDistWrong) * 3; const kChebyshev = Math.max(Math.abs(myKing.r - enemyKing.r), Math.abs(myKing.c - enemyKing.c)); if (kChebyshev <= 2) bonus += 40; else if (kChebyshev <= 3) bonus += 20; let horseNet = 0;
    const knightDeltas = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]; for (const [dr, dc] of knightDeltas) { const nr = knight.r + dr, nc = knight.c + dc;
      if (Math.abs(nr - enemyKing.r) <= 1 && Math.abs(nc - enemyKing.c) <= 1) horseNet++; }
    bonus += horseNet * 8; let bishopNet = 0; for (let i = -7; i <= 7; i++) { const br1 = bishop.r + i, bc1 = bishop.c + i; if (br1>=0&&br1<8&&bc1>=0&&bc1<8 && Math.abs(br1-enemyKing.r)<=1 && Math.abs(bc1-enemyKing.c)<=1) bishopNet++;
      const br2 = bishop.r + i, bc2 = bishop.c - i; if (br2>=0&&br2<8&&bc2>=0&&bc2<8 && Math.abs(br2-enemyKing.r)<=1 && Math.abs(bc2-enemyKing.c)<=1) bishopNet++; }
    bonus += Math.min(4, bishopNet) * 6; return { result: 'win', bonus, why: 'KBNvK理论必胜，按正确角+包围圈给分' }; }
  function mopUpEvaluation(wKingPos, bKingPos, material) { if (!wKingPos || !bKingPos) return 0; let score = 0; const centerManhattan = (pos) => { const dr = Math.abs(3.5 - pos.r); const dc = Math.abs(3.5 - pos.c); return Math.ceil(dr + dc);
    }; const kingDist = Math.abs(wKingPos.r - bKingPos.r) + Math.abs(wKingPos.c - bKingPos.c); if (material > 0) { score += (14 - kingDist) * 4; score += centerManhattan(bKingPos) * 6; } else { score -= (14 - kingDist) * 4;
      score -= centerManhattan(wKingPos) * 6; }
    return score; }
  function kqkKrkEndgameBonus(b, wKingPos, bKingPos, material) { if (!wKingPos || !bKingPos) return 0; if (Math.abs(material) < 400) return 0; const whiteAdvantaged = material > 0; const strongKing = whiteAdvantaged ? wKingPos : bKingPos;
    const weakKing = whiteAdvantaged ? bKingPos : wKingPos; let bonus = 0; const edgeDist = Math.min(weakKing.r, weakKing.c, 7 - weakKing.r, 7 - weakKing.c); const edgeBonus = [70, 35, 15, 0][edgeDist] || 0; bonus += edgeBonus;
    const onCorner = (weakKing.r === 0 || weakKing.r === 7) && (weakKing.c === 0 || weakKing.c === 7); if (onCorner) bonus += 30; const chebDist = Math.max( Math.abs(strongKing.r - weakKing.r), Math.abs(strongKing.c - weakKing.c) );
    if (chebDist === 2) bonus += 25; else if (chebDist === 3) bonus += 15; else if (chebDist > 4) bonus -= 10; const strongPieces = []; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue;
        const t = p.toUpperCase(); if (t === "Q" || t === "R") { const isWhitePiece = isWhite(p); if (isWhitePiece === whiteAdvantaged) { strongPieces.push({ type: t, r, c }); } } } }
    for (const piece of strongPieces) { const pd = Math.max(Math.abs(piece.r - weakKing.r), Math.abs(piece.c - weakKing.c)); if (piece.type === "Q" && pd <= 3) bonus += 12; if (piece.type === "R") {
        if (piece.r === weakKing.r || piece.c === weakKing.c) bonus += 20; else if (pd <= 3) bonus += 8; } }
    return whiteAdvantaged ? bonus : -bonus; }
  function pieceCoordination(b, wBishopCount, bBishopCount, wRookCount, bRookCount, endgame) { let score = 0; if (wBishopCount >= 2) { const bishops = []; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) {
          if (b[r][c] === "B") bishops.push(r + c); } }
      if (bishops.length >= 2) { const sameColor = bishops[0] % 2 === bishops[1] % 2; if (!sameColor) { score += endgame ? 30 : 20; } else { score -= 15; } } }
    if (bBishopCount >= 2) { const bishops = []; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === "b") bishops.push(r + c); } }
      if (bishops.length >= 2) { const sameColor = bishops[0] % 2 === bishops[1] % 2; if (!sameColor) { score -= endgame ? 30 : 20; } else { score += 15; } } }
    if (wRookCount >= 2) { const rooks = []; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === "R") rooks.push({ r, c }); } }
      if (rooks.length >= 2) { let bonus = 15; if (rooks[0].c === rooks[1].c) bonus += 10; if (rooks[0].r === rooks[1].r) bonus += 8; score += bonus; } }
    if (bRookCount >= 2) { const rooks = []; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === "r") rooks.push({ r, c }); } }
      if (rooks.length >= 2) { let bonus = 15; if (rooks[0].c === rooks[1].c) bonus += 10; if (rooks[0].r === rooks[1].r) bonus += 8; score -= bonus; } }
    let wQCount = 0, bQCount = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === "Q") wQCount++; if (b[r][c] === "q") bQCount++; } }
    if (wQCount >= 1 && wRookCount >= 1) score += 10; if (bQCount >= 1 && bRookCount >= 1) score -= 10; return score; }
  function doubleRookEndgameBonus(b, kingPos, isWhite) { if (!kingPos) return 0; let bonus = 0; const rooks = []; const rookChar = isWhite ? "R" : "r"; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) {
        if (b[r][c] === rookChar) rooks.push({r, c}); } }
    if (rooks.length >= 2) { if (kingPos.r === (isWhite ? 0 : 7)) bonus += 40; if (kingPos.c === 0 || kingPos.c === 7) bonus += 20; if (rooks[0].r === rooks[1].r) bonus += 30; if (rooks[0].c === rooks[1].c) bonus += 30; }
    return bonus; }
  function rookMinorEndgameBonus(b, kingPos, color) { let bonus = 0; if (kingPos) { const dr = Math.abs(3.5 - kingPos.r); const dc = Math.abs(3.5 - kingPos.c); bonus += Math.max(0, 20 - (dr + dc) * 5); }
    return bonus; }
  function queenEndgameBonus(b, kingPos, color) { let bonus = 0; const queenChar = color === "white" ? "Q" : "q"; const enemyKingChar = color === "white" ? "k" : "K"; let queenPos = null, enemyKingPos = null; for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) { if (b[r][c] === queenChar) queenPos = {r, c}; if (b[r][c] === enemyKingChar) enemyKingPos = {r, c}; } }
    if (queenPos && enemyKingPos) { const dist = Math.abs(queenPos.r - enemyKingPos.r) + Math.abs(queenPos.c - enemyKingPos.c); if (dist <= 3) bonus += 40; if (dist <= 2) bonus += 30; if (kingPos) { const dr = Math.abs(3.5 - kingPos.r);
        const dc = Math.abs(3.5 - kingPos.c); bonus += Math.max(0, 15 - (dr + dc) * 4); } }
    return bonus; }
  function computeProgressIndicators(b, sideToMove) { let wkR=-1,wkC=-1,bkR=-1,bkC=-1; let wMat=0,bMat=0; let wMaxPawnStep=0,bMaxPawnStep=0; for (let r=0;r<8;r++) for (let c=0;c<8;c++) { const p=b[r][c]; if(!p) continue; switch(p) {
        case "K": wkR=r; wkC=c; break; case "k": bkR=r; bkC=c; break; case "Q": wMat += PIECE_VAL.Q; break; case "q": bMat += PIECE_VAL.Q; break; case "R": wMat += PIECE_VAL.R; break; case "r": bMat += PIECE_VAL.R; break;
        case "B": wMat += PIECE_VAL.B; break; case "b": bMat += PIECE_VAL.B; break; case "N": wMat += PIECE_VAL.N; break; case "n": bMat += PIECE_VAL.N; break; case "P": wMat += PIECE_VAL.P; wMaxPawnStep = Math.max(wMaxPawnStep, r ); break;
        case "p": bMat += PIECE_VAL.P; bMaxPawnStep = Math.max(bMaxPawnStep, 7-r ); break; } }
    let enemyEdge, myKingFace, materialAdv, pawnPromo; if (sideToMove === "white") { const bEdge = bkR<0 ? 0 : Math.min(bkR,7-bkR, bkC, 7-bkC); enemyEdge = 3 - bEdge;
      if (wkR>=0 && bkR>=0) myKingFace = 3 - Math.min(3, Math.max(Math.abs(wkR-bkR), Math.abs(wkC-bkC))); else myKingFace = 0; materialAdv = wMat - bMat; pawnPromo = wMaxPawnStep; } else {
      const wEdge = wkR<0 ? 0 : Math.min(wkR,7-wkR, wkC,7-wkC); enemyEdge = 3 - wEdge; if (bkR>=0 && wkR>=0) myKingFace = 3 - Math.min(3, Math.max(Math.abs(bkR-wkR), Math.abs(bkC-wkC))); else myKingFace = 0; materialAdv = bMat - wMat;
      pawnPromo = bMaxPawnStep; }
    return { enemyEdge, myKingFace, pawnDistToPromoMax: pawnPromo, materialAdv }; }
  function tieBreakProgressBonus(before, after) { if (!before || !after) return 0; if (after.materialAdv < 400) return 0; const edgeGain = ((after.enemyEdge || 0) - (before.enemyEdge || 0)) * 80;
    const faceGain = (after.myKingFace - before.myKingFace) * 50; const pawnGain = (after.pawnDistToPromoMax - before.pawnDistToPromoMax) * 40; const _tbTotal = edgeGain + faceGain + pawnGain; return Number.isFinite(_tbTotal) ? _tbTotal : 0;
  }
  function middlegameTrapEvaluation(b, phase) { let score = 0; if (phase < 2) { if (b[7] && (b[7].indexOf("K") >= 0)) { const kc = b[7].indexOf("K"); let escapeSquares = 0; for (let dc = -1; dc <= 1; dc++) { const nc = kc + dc;
          if (nc < 0 || nc >= 8) continue; if (!b[6][nc]) escapeSquares++; }
        if (escapeSquares === 0) { let enemyRookOrQueenOnRank = false; for (let c = 0; c < 8; c++) { if (b[7][c] === "r" || b[7][c] === "q") { enemyRookOrQueenOnRank = true; break; } }
          if (enemyRookOrQueenOnRank) score -= 35; else score -= 12; } }
      if (b[0] && (b[0].indexOf("k") >= 0)) { const kc = b[0].indexOf("k"); let escapeSquares = 0; for (let dc = -1; dc <= 1; dc++) { const nc = kc + dc; if (nc < 0 || nc >= 8) continue; if (!b[1][nc]) escapeSquares++; }
        if (escapeSquares === 0) { let enemyRookOrQueenOnRank = false; for (let c = 0; c < 8; c++) { if (b[0][c] === "R" || b[0][c] === "Q") { enemyRookOrQueenOnRank = true; break; } }
          if (enemyRookOrQueenOnRank) score += 35; else score += 12; } } } { for (let r = 0; r < 8; r++) { if (b[r][0] === "N") score -= 15; if (b[r][7] === "N") score -= 15; if (b[r][0] === "n") score += 15;
        if (b[r][7] === "n") score += 15; } }
    if (b[0][0] === "N") { if ((b[2] && b[2][1] === "p") || (b[1] && b[1][1] === "p")) score -= 30; }
    if (b[0][7] === "N") { if ((b[2] && b[2][6] === "p") || (b[1] && b[1][6] === "p")) score -= 30; }
    if (b[7][0] === "n") { if ((b[5] && b[5][1] === "P") || (b[6] && b[6][1] === "P")) score += 30; }
    if (b[7][7] === "n") { if ((b[5] && b[5][6] === "P") || (b[6] && b[6][6] === "P")) score += 30; }
    if (phase < 2) { for (let r = 3; r <= 4; r++) { for (let c = 3; c <= 4; c++) { if (b[r][c] === "K") score -= 40; if (b[r][c] === "k") score += 40; } }
      if (b[7][4] === "K") { let eFileOpen = true; for (let r = 1; r < 7; r++) { if (b[r][4] === "P" || b[r][4] === "p") { eFileOpen = false; break; } }
        if (eFileOpen) { for (let r = 0; r < 6; r++) { if (b[r][4] === "r" || b[r][4] === "q") { score -= 25; break; } } } }
      if (b[0][4] === "k") { let eFileOpen = true; for (let r = 1; r < 7; r++) { if (b[r][4] === "P" || b[r][4] === "p") { eFileOpen = false; break; } }
        if (eFileOpen) { for (let r = 2; r < 8; r++) { if (b[r][4] === "R" || b[r][4] === "Q") { score += 25; break; } } } } }
    if (phase < 2) { const bishopOnC4 = b[4] && b[4][2] === "B"; const queenOnD5 = b[3] && b[3][3] === "Q"; const queenOnH5 = b[3] && b[3][7] === "Q"; if (bishopOnC4 && queenOnD5) { if (b[1][5] === "p" && b[0][4] === "k") score += 20; }
      if (bishopOnC4 && queenOnH5) { if (b[1][5] === "p" && b[0][4] === "k") score += 25; }
      const bishopOnC5 = b[3] && b[3][2] === "b"; const queenOnD4 = b[4] && b[4][3] === "q"; const queenOnH4 = b[4] && b[4][7] === "q"; if (bishopOnC5 && queenOnD4) { if (b[6][5] === "P" && b[7][4] === "K") score -= 20; }
      if (bishopOnC5 && queenOnH4) { if (b[6][5] === "P" && b[7][4] === "K") score -= 25; } }
    if (phase < 2) { let wDefenders = 0, bAttackers = 0; for (let r = 5; r < 8; r++) for (let c = 5; c < 8; c++) { const p = b[r] && b[r][c]; if (p === "P" || p === "N" || p === "B") wDefenders++; }
      for (let r = 0; r < 5; r++) for (let c = 5; c < 8; c++) { const p = b[r] && b[r][c]; if (p === "q" || p === "r") bAttackers++; }
      if (wDefenders <= 2 && bAttackers >= 2) score -= 18; let bDefenders = 0, wAttackers = 0; for (let r = 0; r < 3; r++) for (let c = 5; c < 8; c++) { const p = b[r] && b[r][c]; if (p === "p" || p === "n" || p === "b") bDefenders++; }
      for (let r = 3; r < 8; r++) for (let c = 5; c < 8; c++) { const p = b[r] && b[r][c]; if (p === "Q" || p === "R") wAttackers++; }
      if (bDefenders <= 2 && wAttackers >= 2) score += 18; }
    if (phase >= 2) { for (let r = 0; r < 7; r++) for (let c = 0; c < 8; c++) { if (b[r][c] !== "P") continue; let isPassed = true; for (let rr = r - 1; rr >= 0; rr--) { for (let cc = c - 1; cc <= c + 1; cc++) {
            if (cc < 0 || cc >= 8) continue; if (b[rr][cc] === "p") { isPassed = false; break; } }
          if (!isPassed) break; }
        if (isPassed) { const advanceBonus = (6 - r) * (6 - r) * 4; let wKingNear = false; for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) { const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue; if (b[nr][nc] === "K") { wKingNear = true; break; } }
          score += advanceBonus + (wKingNear ? 20 : 0); } }
      for (let r = 1; r < 8; r++) for (let c = 0; c < 8; c++) { if (b[r][c] !== "p") continue; let isPassed = true; for (let rr = r + 1; rr < 8; rr++) { for (let cc = c - 1; cc <= c + 1; cc++) { if (cc < 0 || cc >= 8) continue;
            if (b[rr][cc] === "P") { isPassed = false; break; } }
          if (!isPassed) break; }
        if (isPassed) { const advanceBonus = (r - 1) * (r - 1) * 4; let bKingNear = false; for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) { const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue; if (b[nr][nc] === "k") { bKingNear = true; break; } }
          score -= advanceBonus + (bKingNear ? 20 : 0); } } }
    if (phase < 2) { for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p !== "N" && p !== "B") continue; for (let rr = r + 1; rr < 8; rr++) { if (b[rr][c] === "K" || b[rr][c] === "Q") {
            for (let rrr = r - 1; rrr >= 0; rrr--) { if (b[rrr][c] === "r" || b[rrr][c] === "q") { score -= 12; }
              if (b[rrr][c]) break; }
            break; }
          if (b[rr][c] && b[rr][c] !== "K" && b[rr][c] !== "Q") break; } }
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p !== "n" && p !== "b") continue; for (let rr = r - 1; rr >= 0; rr--) { if (b[rr][c] === "k" || b[rr][c] === "q") {
            for (let rrr = r + 1; rrr < 8; rrr++) { if (b[rrr][c] === "R" || b[rrr][c] === "Q") { score += 12; }
              if (b[rrr][c]) break; }
            break; }
          if (b[rr][c] && b[rr][c] !== "k" && b[rr][c] !== "q") break; } } }
    if (phase < 2) { let bkR = -1, bkC = -1; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { if (b[r][c] === "k") { bkR = r; bkC = c; } }
      if (bkR >= 0) { let wQonFile = false, wRonFile = false; for (let r = 0; r < 8; r++) { if (b[r][bkC] === "Q") wQonFile = true; if (b[r][bkC] === "R") wRonFile = true; }
        if (wQonFile && wRonFile) score += 18; let wQonRank = false, wRonRank = false; for (let c = 0; c < 8; c++) { if (b[bkR][c] === "Q") wQonRank = true; if (b[bkR][c] === "R") wRonRank = true; }
        if (wQonRank && wRonRank) score += 18; }
      let wkR = -1, wkC = -1; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { if (b[r][c] === "K") { wkR = r; wkC = c; } }
      if (wkR >= 0) { let bQonFile = false, bRonFile = false; for (let r = 0; r < 8; r++) { if (b[r][wkC] === "q") bQonFile = true; if (b[r][wkC] === "r") bRonFile = true; }
        if (bQonFile && bRonFile) score -= 18; let bQonRank = false, bRonRank = false; for (let c = 0; c < 8; c++) { if (b[wkR][c] === "q") bQonRank = true; if (b[wkR][c] === "r") bRonRank = true; }
        if (bQonRank && bRonRank) score -= 18; } }
    return score; }
  function evaluateDetailed(b, sideToMove) { let whiteMat = 0, blackMat = 0; let whitePos = 0, blackPos = 0; let wBishopCount = 0, bBishopCount = 0; let wRookCount = 0, bRookCount = 0; let wPawns = [], bPawns = [];
    let wKingPos = null, bKingPos = null; const endgame = isEndgame(b); const phase = calcPhase(b); const stm = sideToMove || turn; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue;
        const t = p.toUpperCase(); const posV = posValue(p, r, c, endgame, phase); const pVal = pieceValueAtPhase(t, phase); if (isWhite(p)) { whiteMat += pVal; whitePos += posV; if (t === "B") wBishopCount++; if (t === "R") wRookCount++;
          if (t === "P") wPawns.push({r, c}); if (t === "K") wKingPos = {r, c}; } else { blackMat += pVal; blackPos += posV; if (t === "B") bBishopCount++; if (t === "R") bRookCount++; if (t === "P") bPawns.push({r, c});
          if (t === "K") bKingPos = {r, c}; } } }
    const material = whiteMat - blackMat; let position = (whitePos + blackPos) + pieceCentralization(b, endgame); if (endgame) { if (wKingPos) position += kingEndgameActivity(wKingPos);
      if (bKingPos) position -= kingEndgameActivity(bKingPos); }
    const pawnStructureScore = pawnStructureCached(wPawns, bPawns, b, endgame); let kingSafetyScore = 0; if (wKingPos) kingSafetyScore += kingSafety(b, wKingPos, wPawns, "white", endgame);
    if (bKingPos) kingSafetyScore -= kingSafety(b, bKingPos, bPawns, "black", endgame); const tempo = (stm === "white") ? 10 : -10; const initiative = centerControl(b)
      + pieceActivity(b)
      + threats(b)
      + spaceAdvantage(b)
      + bishopPairBonus(b)
      + rookOpenBonus(b, "white") - rookOpenBonus(b, "black")
      + rookOnSeventh(b)
      + improvedOpenFileBonus(b)
      + kingTropism(b, wKingPos, bKingPos)
      + tempo; const endgameScore = endgame ? (endgameEvaluation(b, wPawns, bPawns, wKingPos, bKingPos) + endgameTypeBonus(b)) : 0; const mopUpScore = (endgame && Math.abs(material) >= 200)
      ? mopUpEvaluation(wKingPos, bKingPos, material)
      : 0; const kqkKrkScore = (endgame && Math.abs(material) >= 400)
      ? kqkKrkEndgameBonus(b, wKingPos, bKingPos, material)
      : 0; const coordinationScore = pieceCoordination(b, wBishopCount, bBishopCount, wRookCount, bRookCount, endgame);
    const total = material + position + pawnStructureScore + kingSafetyScore + initiative + endgameScore + mopUpScore + kqkKrkScore + coordinationScore; return { total, material, position, pawnStructure: pawnStructureScore,
      kingSafety: kingSafetyScore, initiative: initiative + endgameScore + mopUpScore + kqkKrkScore, endgame: endgameScore + mopUpScore + kqkKrkScore, breakdown: { whiteMat, blackMat, wPawns, bPawns, wKingPos, bKingPos,
        wBishopCount, bBishopCount, wRookCount, bRookCount, endgame, phase } }; }
  function findSmallestAttackerWithPos(b, r, c, side) { const pawnChar = side === "white" ? "P" : "p"; const knightChar = side === "white" ? "N" : "n"; const bishopChar = side === "white" ? "B" : "b";
    const rookChar = side === "white" ? "R" : "r"; const queenChar = side === "white" ? "Q" : "q"; const dir = side === "white" ? 1 : -1; for (const dc of [-1, 1]) { const pr = r + dir, pc = c + dc;
      if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8 && b[pr][pc] === pawnChar) return { type: "P", r: pr, c: pc }; }
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && b[nr][nc] === knightChar) return { type: "N", r: nr, c: nc }; }
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) { if (b[nr][nc]) { if (b[nr][nc] === bishopChar) return { type: "B", r: nr, c: nc }; break; }
        nr += dr; nc += dc; } }
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) { if (b[nr][nc]) { if (b[nr][nc] === rookChar) return { type: "R", r: nr, c: nc }; break; }
        nr += dr; nc += dc; } }
    for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        if (b[nr][nc]) { if (b[nr][nc] === queenChar) return { type: "Q", r: nr, c: nc }; break; }
        nr += dr; nc += dc; } }
    return null; }
  function staticExchangeEvaluation(b, fr, fc, tr, tc, side) { const victim = b[tr][tc]; if (!victim) return 0; const victimVal = PIECE_VAL[victim.toUpperCase()] || 0; const attackerPiece = b[fr][fc];
    const attackerVal = PIECE_VAL[attackerPiece.toUpperCase()] || 0; const sideIsWhite = side === "white"; let score = sideIsWhite ? (victimVal - attackerVal) : (attackerVal - victimVal); if (attackerVal > victimVal) {
      const defenderSide = sideIsWhite ? "black" : "white"; const defenderAttacker = findSmallestAttackerWithPos(b, tr, tc, defenderSide); if (!defenderAttacker) return score; const defenderVal = PIECE_VAL[defenderAttacker.type] || 0;
      score += sideIsWhite ? (defenderVal - victimVal) : (victimVal - defenderVal); if (attackerVal < defenderVal) { const nextAttacker = findSmallestAttackerWithPos(b, defenderAttacker.r, defenderAttacker.c, side); if (nextAttacker) {
          score += sideIsWhite ? (PIECE_VAL[nextAttacker.type] - defenderVal) : (defenderVal - PIECE_VAL[nextAttacker.type]); } }
      return score; }
    const defenderSide = sideIsWhite ? "black" : "white"; let currentAttackerR = fr, currentAttackerC = fc; let currentTargetR = tr, currentTargetC = tc; let exchangeCount = 0; const MAX_EXCHANGES = 4; while (exchangeCount < MAX_EXCHANGES) {
      const defenderAttacker = findSmallestAttackerWithPos(b, currentTargetR, currentTargetC, defenderSide); if (!defenderAttacker) break; const defenderVal = PIECE_VAL[defenderAttacker.type] || 0;
      const lastVictimVal = PIECE_VAL[b[currentTargetR][currentTargetC].toUpperCase()] || 0; score += sideIsWhite ? (defenderVal - lastVictimVal) : (lastVictimVal - defenderVal); exchangeCount++; currentAttackerR = defenderAttacker.r;
      currentAttackerC = defenderAttacker.c; currentTargetR = defenderAttacker.r; currentTargetC = defenderAttacker.c; const nextAttacker = findSmallestAttackerWithPos(b, currentAttackerR, currentAttackerC, side); if (!nextAttacker) break;
      const nextAttackerVal = PIECE_VAL[nextAttacker.type] || 0; if (nextAttackerVal >= defenderVal) { if (score < 0) break; }
      if (exchangeCount >= 2 && score < -PIECE_VAL.P) break; }
    return score; }
  function findSmallestAttacker(b, r, c, side) { const enemySide = side; const pawnChar = enemySide === "white" ? "P" : "p"; const knightChar = enemySide === "white" ? "N" : "n"; const bishopChar = enemySide === "white" ? "B" : "b";
    const rookChar = enemySide === "white" ? "R" : "r"; const queenChar = enemySide === "white" ? "Q" : "q"; const kingChar = enemySide === "white" ? "K" : "k"; const dir = enemySide === "white" ? 1 : -1; for (const dc of [-1, 1]) {
      const pr = r + dir, pc = c + dc; if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8 && b[pr][pc] === pawnChar) return "P"; }
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && b[nr][nc] === knightChar) return "N"; }
    for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) { if (b[nr][nc]) { if (b[nr][nc] === bishopChar) return "B"; break; }
        nr += dr; nc += dc; } }
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) { if (b[nr][nc]) { if (b[nr][nc] === rookChar) return "R"; break; }
        nr += dr; nc += dc; } }
    for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) { if (b[nr][nc]) { if (b[nr][nc] === queenChar) return "Q"; break; }
        nr += dr; nc += dc; } }
    return null; }
  /* ================= NNUE 评估（自研训练，int8 量化权重） =================
     768（行棋方视角棋子-格特征）→ 512 → 64 → 32 → 1，ClippedReLU。
     权重文件 assets/nnue-weights.bin 由训练侧 quantize.py 生成，格式：
     W1 int8[768*512]、W2 int8[512*64]、W3 int8[64*32]、W4 int8[32]，
     其后 float32 LE：s1[512] b1[512] s2[64] b2[64] s3[32] b3[32] s4 b4 scale
     （逐输出通道对称量化）。默认 PeSTO；setEvalMode("nnue") 后
     evaluate()/evalUltraFast() 改用 NNUE（白方视角 cp，与 PeSTO 一致）。 */
  let nnueW = null;        // { q1,q2,q3,q4, s1,b1,s2,b2,s3,b3,s4,b4,scale }
  let evalMode = "pesto";  // "pesto" | "nnue"
  const NNUE_TYPE = { P: 0, N: 1, B: 2, R: 3, Q: 4, K: 5 };
  const nnueAcc = new Int32Array(512);
  const nnueH1 = new Float32Array(512);
  const nnueH2 = new Float32Array(64);
  const nnueH3 = new Float32Array(32);
  function setNNUEWeights(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const qBytes = 768 * 512 + 512 * 64 + 64 * 32 + 32;
    const fCount = 512 + 512 + 64 + 64 + 32 + 32 + 3;
    if (u8.byteLength < qBytes + fCount * 4) { return false; }
    const q = new Int8Array(u8.buffer, u8.byteOffset, qBytes);
    const f = new Float32Array(u8.buffer.slice(u8.byteOffset + qBytes, u8.byteOffset + qBytes + fCount * 4));
    let o = 0;
    const take = (n) => { const v = f.subarray(o, o + n); o += n; return v; };
    const s1 = take(512), b1 = take(512), s2 = take(64), b2 = take(64);
    const s3 = take(32), b3 = take(32);
    /* 稠密层加载时反量化为 Float32，推理免逐元素乘 scale */
    const dequant = (qq, rows, cols, scales) => {
      const out = new Float32Array(rows * cols);
      for (let i = 0; i < rows; i++) {
        const base = i * cols;
        for (let j = 0; j < cols; j++) out[base + j] = qq[base + j] * scales[j];
      }
      return out;
    };
    nnueW = {
      q1: q.subarray(0, 768 * 512),
      w2: dequant(q.subarray(768 * 512, 768 * 512 + 512 * 64), 512, 64, s2),
      w3: dequant(q.subarray(768 * 512 + 512 * 64, 768 * 512 + 512 * 64 + 64 * 32), 64, 32, s3),
      w4: dequant(q.subarray(qBytes - 32, qBytes), 32, 1, [f[o]]),
      s1: s1, b1: b1, b2: b2, b3: b3, b4: f[o + 1], scale: f[o + 2]
    };
    return true;
  }
  function setEvalMode(mode) {
    evalMode = (mode === "nnue" && nnueW) ? "nnue" : "pesto";
    return evalMode;
  }
  function nnueEvaluate(b, sideToMove) {
    const W = nnueW;
    const stmWhite = sideToMove !== "black";
    nnueAcc.fill(0);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        const t = NNUE_TYPE[p.toUpperCase()];
        const own = (p === p.toUpperCase()) === stmWhite;
        const psq = stmWhite ? (7 - r) * 8 + c : r * 8 + c;
        const base = ((own ? 0 : 384) + t * 64 + psq) * 512;
        for (let j = 0; j < 512; j++) nnueAcc[j] += W.q1[base + j];
      }
    }
    for (let j = 0; j < 512; j++) {
      const v = nnueAcc[j] * W.s1[j] + W.b1[j];
      nnueH1[j] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
    for (let j = 0; j < 64; j++) nnueH2[j] = W.b2[j];
    for (let i = 0; i < 512; i++) {
      const v = nnueH1[i];
      if (v === 0) continue;
      const base = i * 64;
      for (let j = 0; j < 64; j++) nnueH2[j] += v * W.w2[base + j];
    }
    for (let j = 0; j < 64; j++) { const v = nnueH2[j]; nnueH2[j] = v < 0 ? 0 : v > 1 ? 1 : v; }
    for (let j = 0; j < 32; j++) nnueH3[j] = W.b3[j];
    for (let i = 0; i < 64; i++) {
      const v = nnueH2[i];
      if (v === 0) continue;
      const base = i * 32;
      for (let j = 0; j < 32; j++) nnueH3[j] += v * W.w3[base + j];
    }
    let out = W.b4;
    for (let i = 0; i < 32; i++) {
      const v = nnueH3[i];
      out += (v < 0 ? 0 : v > 1 ? 1 : v) * W.w4[i];
    }
    const cpStm = out * 400 * W.scale;
    return stmWhite ? cpStm : -cpStm;
  }
  function evaluate(b, sideToMove) {
    if (evalMode === "nnue" && nnueW) { return nnueEvaluate(b, sideToMove || turn); }
    return evaluateDetailed(b, sideToMove).total;
  }
  function evalUltraFast(b, sideToMove) {
    if (evalMode === "nnue" && nnueW) { return nnueEvaluate(b, sideToMove || turn); }
    let whiteMat = 0, blackMat = 0; let whitePos = 0, blackPos = 0; let wKingPos = null, bKingPos = null; let wPawnCount = 0, bPawnCount = 0; const phase = calcPhase(b); const stm = sideToMove || turn;
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); const posV = posValue(p, r, c, false, phase); const pVal = pieceValueAtPhase(t, phase); if (isWhite(p)) {
          whiteMat += pVal; whitePos += posV; if (t === "K") wKingPos = { r, c }; if (t === "P") wPawnCount++; } else { blackMat += pVal; blackPos += posV; if (t === "K") bKingPos = { r, c }; if (t === "P") bPawnCount++; } } }
    let kingSafety = 0; if (wKingPos && phase < 3) { const kr = wKingPos.r, kc = wKingPos.c; let pawnShield = 0; for (const dc of [-1, 0, 1]) { const pr = kr - 1, pc = kc + dc;
        if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8 && b[pr][pc] === "P") pawnShield++; }
      if (pawnShield === 0) kingSafety -= 20; if (pawnShield === 1) kingSafety -= 5; let threatLevel = 0; const enemyHeavy = ["q", "r"]; for (let dr = -2; dr <= 2; dr++) { for (let dc = -2; dc <= 2; dc++) {
          if (Math.abs(dr) + Math.abs(dc) > 2) continue; const nr = kr + dr, nc = kc + dc; if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue; const p = b[nr][nc]; if (p && enemyHeavy.includes(p)) threatLevel++; } }
      if (threatLevel > 0) kingSafety -= threatLevel * 15; }
    if (bKingPos && phase < 3) { const kr = bKingPos.r, kc = bKingPos.c; let pawnShield = 0; for (const dc of [-1, 0, 1]) { const pr = kr + 1, pc = kc + dc; if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8 && b[pr][pc] === "p") pawnShield++; }
      if (pawnShield === 0) kingSafety += 20; if (pawnShield === 1) kingSafety += 5; let threatLevel = 0; const enemyHeavy = ["Q", "R"]; for (let dr = -2; dr <= 2; dr++) { for (let dc = -2; dc <= 2; dc++) {
          if (Math.abs(dr) + Math.abs(dc) > 2) continue; const nr = kr + dr, nc = kc + dc; if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue; const p = b[nr][nc]; if (p && enemyHeavy.includes(p)) threatLevel++; } }
      if (threatLevel > 0) kingSafety += threatLevel * 15; }
    let kingActivity = 0; if (phase >= 2 && wKingPos && bKingPos) { const wKr = wKingPos.r, wKc = wKingPos.c; const bKr = bKingPos.r, bKc = bKingPos.c; const wCenterDist = Math.abs(wKr - 3.5) + Math.abs(wKc - 3.5);
      const bCenterDist = Math.abs(bKr - 3.5) + Math.abs(bKc - 3.5); let wEmptyCount = 0, bEmptyCount = 0; for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { const wr = wKr + dr, wc = wKc + dc;
        if (inBounds(wr, wc) && !b[wr][wc]) wEmptyCount++; const br = bKr + dr, bc = bKc + dc; if (inBounds(br, bc) && !b[br][bc]) bEmptyCount++; }
      const kingDist = Math.abs(wKr - bKr) + Math.abs(wKc - bKc); kingActivity += (bCenterDist - wCenterDist) * 6; kingActivity += (wEmptyCount - bEmptyCount) * 2; if (kingDist <= 3 && phase >= 3) kingActivity += 20;
      else if (kingDist <= 5 && phase >= 3) kingActivity += 10; if (wPawnCount > 0) { let nearPawn = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === "P") { const d = Math.abs(wKr - r) + Math.abs(wKc - c);
              if (d <= 2) nearPawn++; } } }
        kingActivity += nearPawn * 4; }
      if (bPawnCount > 0) { let nearPawn = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (b[r][c] === "p") { const d = Math.abs(bKr - r) + Math.abs(bKc - c); if (d <= 2) nearPawn++; } } }
        kingActivity -= nearPawn * 4; } }
    const pawnMobility = (wPawnCount - bPawnCount) * 3; let hangingPenalty = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "K" || t === "P") continue;
        const pVal = PIECE_VAL[t] || 0; if (isWhite(p)) { const atk = findSmallestAttacker(b, r, c, "black"); if (atk && PIECE_VAL[atk] < pVal) hangingPenalty -= Math.min(20, Math.floor((pVal - PIECE_VAL[atk]) / 4)); } else {
          const atk = findSmallestAttacker(b, r, c, "white"); if (atk && PIECE_VAL[atk] < pVal) hangingPenalty += Math.min(20, Math.floor((pVal - PIECE_VAL[atk]) / 4)); } } }
    let experienceScore = 0; let wBishops = 0, bBishops = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { if (b[r][c] === "B") wBishops++; else if (b[r][c] === "b") bBishops++; }
    if (wBishops >= 2) experienceScore += phase >= 2 ? 40 : 30; if (bBishops >= 2) experienceScore -= phase >= 2 ? 40 : 30; if (wBishops === 1 || bBishops === 1) { let wPawnLight = 0, wPawnDark = 0, bPawnLight = 0, bPawnDark = 0;
      let wBishopOnLight = false, wBishopOnDark = false; let bBishopOnLight = false, bBishopOnDark = false; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p === "P") {
          if ((r + c) % 2 === 0) wPawnDark++; else wPawnLight++; } else if (p === "p") { if ((r + c) % 2 === 0) bPawnDark++; else bPawnLight++; } else if (p === "B") { if ((r + c) % 2 === 0) wBishopOnDark = true; else wBishopOnLight = true;
        } else if (p === "b") { if ((r + c) % 2 === 0) bBishopOnDark = true; else bBishopOnLight = true; } }
      if (wBishopOnDark && wPawnDark >= 3) experienceScore -= (wPawnDark - 2) * 6; if (wBishopOnLight && wPawnLight >= 3) experienceScore -= (wPawnLight - 2) * 6; if (bBishopOnDark && bPawnDark >= 3) experienceScore += (bPawnDark - 2) * 6;
      if (bBishopOnLight && bPawnLight >= 3) experienceScore += (bPawnLight - 2) * 6; }
    for (let c = 0; c < 8; c++) { if (b[1][c] === "R") experienceScore += 25; if (b[6][c] === "r") experienceScore -= 25; }
    if (phase >= 1 && phase < 2) { for (let r = 0; r <= 3; r++) for (let c = 0; c < 8; c++) { if (b[r][c] === "Q" && !(r === 7 && c === 3)) { for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) { const nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue; if (b[nr][nc] === "n" || b[nr][nc] === "b") { experienceScore -= 12; dr = 3; dc = 3; break; } } }
        if (b[r][c] === "q" && !(r === 0 && c === 3)) { for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) { const nr = r + dr, nc = c + dc; if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
            if (b[nr][nc] === "N" || b[nr][nc] === "B") { experienceScore += 12; dr = 3; dc = 3; break; } } } } }
    const outposts = [[3, 2], [3, 3], [3, 4], [3, 5], [4, 2], [4, 3], [4, 4], [4, 5]]; for (const [r, c] of outposts) { if (b[r][c] === "N") { const supported = (r + 1 < 8 && c - 1 >= 0 && b[r + 1][c - 1] === "P") ||
                          (r + 1 < 8 && c + 1 < 8 && b[r + 1][c + 1] === "P"); experienceScore += supported ? 18 : 10; }
      if (b[r][c] === "n") { const supported = (r - 1 >= 0 && c - 1 >= 0 && b[r - 1][c - 1] === "p") || (r - 1 >= 0 && c + 1 < 8 && b[r - 1][c + 1] === "p"); experienceScore -= supported ? 18 : 10; } }
    if (phase < 2) { if (b[7][6] === "K") experienceScore += 15; if (b[0][6] === "k") experienceScore -= 15; if (b[7][2] === "K") experienceScore += 12; if (b[0][2] === "k") experienceScore -= 12; }
    if (phase < 2) { if (b[7][6] === "K" && b[6][5] !== "P" && b[7][5] !== "P") { experienceScore -= 15; }
      if (b[0][6] === "k" && b[1][5] !== "p" && b[0][5] !== "p") { experienceScore += 15; } }
    if (phase < 2) { let wDev = 0, bDev = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p === "N" || p === "B") { if (r < 7) wDev++; } else if (p === "n" || p === "b") { if (r > 0) bDev++; } }
      experienceScore += (wDev - bDev) * 8; for (let c = 0; c < 8; c++) { if (b[7][c] === "N" || b[7][c] === "B") experienceScore -= 6; if (b[0][c] === "n" || b[0][c] === "b") experienceScore += 6; } }
    if (phase < 2) { if (b[4][4] === "P") experienceScore += 8; if (b[4][3] === "P") experienceScore += 8; if (b[3][4] === "p") experienceScore -= 8; if (b[3][3] === "p") experienceScore -= 8; }
    if (phase < 2) { for (let c = 0; c < 8; c++) { let wPawnsOnFile = 0, bPawnsOnFile = 0; let wRookOnFile = false, bRookOnFile = false; for (let r = 0; r < 8; r++) { if (b[r][c] === "P") wPawnsOnFile++;
          else if (b[r][c] === "p") bPawnsOnFile++; else if (b[r][c] === "R") wRookOnFile = true; else if (b[r][c] === "r") bRookOnFile = true; }
        if (wPawnsOnFile === 0 && bPawnsOnFile === 0) { if (wRookOnFile) experienceScore += 15; if (bRookOnFile) experienceScore -= 15; }
        else if (wPawnsOnFile === 0 && bPawnsOnFile > 0) { if (bRookOnFile) experienceScore -= 8; } else if (bPawnsOnFile === 0 && wPawnsOnFile > 0) { if (wRookOnFile) experienceScore += 8; } } }
    if (phase < 2) { for (let c = 0; c < 8; c++) { let wRooks = 0, bRooks = 0; let fileOpen = true; for (let r = 0; r < 8; r++) { if (b[r][c] === "R") wRooks++; else if (b[r][c] === "r") bRooks++;
          else if (b[r][c] === "P" || b[r][c] === "p") fileOpen = false; }
        if (fileOpen) { if (wRooks >= 2) experienceScore += 20; if (bRooks >= 2) experienceScore -= 20; } } }
    if (phase < 2) { let mainDiagOpen = true; for (let i = 1; i < 7; i++) { if (b[i][i] === "P" || b[i][i] === "p") { mainDiagOpen = false; break; } }
      if (mainDiagOpen) { if (b[7][7] === "B" || b[0][0] === "B") experienceScore += 10; if (b[7][7] === "b" || b[0][0] === "b") experienceScore -= 10; }
      let antiDiagOpen = true; for (let i = 1; i < 7; i++) { if (b[i][7 - i] === "P" || b[i][7 - i] === "p") { antiDiagOpen = false; break; } }
      if (antiDiagOpen) { if (b[7][0] === "B" || b[0][7] === "B") experienceScore += 10; if (b[7][0] === "b" || b[0][7] === "b") experienceScore -= 10; } }
    const trapScore = middlegameTrapEvaluation(b, phase); experienceScore += trapScore; const materialDiff = whiteMat - blackMat; const absDiff = Math.abs(materialDiff); const stmWhite = stm === "white";
    const ourLead = stmWhite ? materialDiff : -materialDiff; let avoidTradePenalty = 0; if (ourLead >= 400 && phase < 0.75) { }
    let winProgressExtra = 0; if (absDiff >= 400) { let wkR=-1,wkC=-1,bkR=-1,bkC=-1; for (let r=0;r<8;r++) for (let c=0;c<8;c++) { const p=b[r][c]; if(!p) continue; if (p==="K") { wkR=r; wkC=c; }
        else if (p==="k") { bkR=r; bkC=c; } }
      if (wkR>=0 && bkR>=0) { let enemyEdge, enemyR, enemyC, myR, myC; if (materialDiff > 0) { enemyEdge = Math.min(bkR,7-bkR, bkC, 7-bkC); enemyR=bkR; enemyC=bkC; myR=wkR; myC=wkC; } else {
          enemyEdge = Math.min(wkR,7-wkR, wkC, 7-wkC); enemyR=wkR; enemyC=wkC; myR=bkR; myC=bkC; }
        const kingPushBonus = (3 - enemyEdge) * (absDiff >= 1200 ? 30 : 15); const kingFace = Math.max(Math.abs(myR-enemyR), Math.abs(myC-enemyC));
        const kingFaceBonus = (kingFace <= 2 ? 35 : (kingFace <= 3 ? 15 : 0)) * (absDiff >= 1200 ? 1.5 : 1); winProgressExtra += kingPushBonus + kingFaceBonus; if (materialDiff < 0) winProgressExtra = -winProgressExtra; } }
    const pawnPush  = pawnPushBonus(b); const spaceCtrl = spaceControlScore(b); const phaseForMob = phase; let mobilityDelta = 0; if (phaseForMob > 0.1) { mobilityDelta = mobilityDifference(b);
      if (phaseForMob < 0.5) mobilityDelta = Math.floor(mobilityDelta * 1.2); }
    const structural = pawnPush + spaceCtrl + mobilityDelta; const rule8_13Boost = EVAL_WEIGHT.rule8Development * 0.2  * Math.max(0, phase)
      + EVAL_WEIGHT.rule9CenterPawns * 0.25 * Math.min(1, phase+0.2)
      + EVAL_WEIGHT.rule13Traps * 0.15 * phase; const expBoost = experienceScore * (1 + rule8_13Boost * 0.01); const tempo = (stm === "white") ? 5 : -5; const totalScore = (whiteMat - blackMat) + (whitePos + blackPos)
      + kingSafety * EVAL_WEIGHT.kingSafety
      + kingActivity * EVAL_WEIGHT.kingActivity
      + pawnMobility
      + hangingPenalty * EVAL_WEIGHT.hangingPieces
      + expBoost
      + tempo
      + avoidTradePenalty
      + winProgressExtra
      + structural; if (typeof evalOverlayEnabled !== "undefined" && evalOverlayEnabled) { const spaceMatrix = Array(8).fill(null).map(() => Array(8).fill(0)); const attackMatrix = Array(8).fill(null).map(() => Array(8).fill(0));
      const pawnMatrix = Array(8).fill(null).map(() => Array(8).fill(0)); for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const w = SPACE_W[r][c]; if (w > 0) { const atk = countAttackersApprox(b, r, c);
            const mult = (w === 2) ? EVAL_WEIGHT.spaceCore9 : EVAL_WEIGHT.spaceExpand16; spaceMatrix[r][c] = Math.round((atk.white - atk.black) * mult); attackMatrix[r][c] = atk.white - atk.black; }
          const p = b[r][c]; if (p === "P") pawnMatrix[r][c] = 1; else if (p === "p") pawnMatrix[r][c] = -1; } }
      lastEvalOverlay = { spaceMatrix, attackMatrix, pawnMatrix, side: stm, totalScore }; }
    return totalScore; }
  function countHangingTargets(b, side, r, c) { let count = 0; const enemySide = side === "white" ? "black" : "white"; const t = b[r][c] ? b[r][c].toUpperCase() : ""; const atkVal = PIECE_VAL[t] || 0; if (atkVal === 0) return 0;
    const targets = getAttackTargets(b, r, c, t); for (const [tr, tc] of targets) { const targetPiece = b[tr][tc]; if (!targetPiece) continue; if (side === "white" && !isWhite(targetPiece)) continue;
      if (side === "black" && isWhite(targetPiece)) continue; const tVal = PIECE_VAL[targetPiece.toUpperCase()] || 0; if (tVal === 0) continue; const defender = findSmallestAttacker(b, tr, tc, enemySide); if (!defender) { count++; } else {
        const defVal = PIECE_VAL[defender] || 0; if (atkVal < tVal && atkVal <= defVal) { count++; } } }
    return count; }
  function getAttackTargets(b, r, c, t) { const targets = []; if (t === "N") { for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) targets.push([nr, nc]); } } else if (t === "B") { for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          targets.push([nr, nc]); if (b[nr][nc]) break; nr += dr; nc += dc; } } } else if (t === "R") { for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = r + dr, nc = c + dc; while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          targets.push([nr, nc]); if (b[nr][nc]) break; nr += dr; nc += dc; } } } else if (t === "Q") { for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) { targets.push([nr, nc]); if (b[nr][nc]) break; nr += dr; nc += dc; } } }
    return targets; }
  function threats(b) { let score = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "K" || t === "P") continue;
        const moves = generatePseudoMovesForBoard(b, r, c); for (const mv of moves) { const target = b[mv.r][mv.c]; if (!target) continue; if (isWhite(p) !== isWhite(target)) {
            const isProtected = isSquareAttacked(b, mv.r, mv.c, isWhite(target) ? "white" : "black"); if (!isProtected) { const victimVal = PIECE_VAL[target.toUpperCase()] || 0; const bonus = Math.min(victimVal / 10, 50);
              if (isWhite(p)) score += bonus; else score -= bonus; } } } } }
    return score; }
  function isSquareAttacked(b, r, c, side) { const enemy = side === "white" ? "black" : "white"; const pawnDir = side === "white" ? -1 : 1; const pawnChar = side === "white" ? "P" : "p"; for (const dc of [-1, 1]) {
      const pr = r + pawnDir, pc = c + dc; if (inBounds(pr, pc) && b[pr][pc] === pawnChar) return true; }
    const knightChar = side === "white" ? "N" : "n"; for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { if (inBounds(r+dr, c+dc) && b[r+dr][c+dc] === knightChar) return true; }
    const kingChar = side === "white" ? "K" : "k"; for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { if (inBounds(r+dr, c+dc) && b[r+dr][c+dc] === kingChar) return true; }
    const rookLike = side === "white" ? ["R","Q"] : ["r","q"]; for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { if (b[nr][nc]) { if (rookLike.includes(b[nr][nc])) return true;
          break; }
        nr += dr; nc += dc; } }
    const bishopLike = side === "white" ? ["B","Q"] : ["b","q"]; for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { if (b[nr][nc]) {
          if (bishopLike.includes(b[nr][nc])) return true; break; }
        nr += dr; nc += dc; } }
    return false; }
  function passedPawnBonus(wPawns, bPawns, b, endgame) { let score = 0; for (const wp of wPawns) { let isPassed = true; const promoRow = 0; const dir = -1; for (let r = wp.r + dir; r >= promoRow; r += dir) { for (const dc of [-1, 0, 1]) {
          const nc = wp.c + dc; if (inBounds(r, nc) && b[r][nc] === "p") { isPassed = false; break; } }
        if (!isPassed) break; }
      if (isPassed) { const distanceToPromo = wp.r; const baseBonus = 20 + (7 - distanceToPromo) * 10; score += endgame ? baseBonus * 2 : baseBonus; const protectRow = wp.r + 1;
        if (inBounds(protectRow, wp.c) && b[protectRow][wp.c] === "P") score += 10; } }
    for (const bp of bPawns) { let isPassed = true; const promoRow = 7; const dir = 1; for (let r = bp.r + dir; r <= promoRow; r += dir) { for (const dc of [-1, 0, 1]) { const nc = bp.c + dc; if (inBounds(r, nc) && b[r][nc] === "P") {
            isPassed = false; break; } }
        if (!isPassed) break; }
      if (isPassed) { const distanceToPromo = 7 - bp.r; const baseBonus = 20 + (7 - distanceToPromo) * 10; score -= endgame ? baseBonus * 2 : baseBonus; const protectRow = bp.r - 1;
        if (inBounds(protectRow, bp.c) && b[protectRow][bp.c] === "p") score -= 10; } }
    return score; }
  function pieceCentralization(b, endgame) { let score = 0; const centerWeight = (r, c) => { const dr = Math.abs(3.5 - r); const dc = Math.abs(3.5 - c); const dist = (dr + dc); if (dist <= 1.5) return 4; if (dist <= 3) return 2; return 0; };
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "N" || t === "B" || t === "Q") { const w = centerWeight(r, c); if (w > 0) {
            const bonus = endgame ? w * 4 : w * 2; if (isWhite(p)) score += bonus; else score -= bonus; } } } }
    return score; }
  function improvedOpenFileBonus(b) { let score = 0; for (let c = 0; c < 8; c++) { let hasWhitePawn = false; let hasBlackPawn = false; let whiteRooks = 0; let blackRooks = 0; for (let r = 0; r < 8; r++) { const p = b[r][c];
        if (p === "P") hasWhitePawn = true; else if (p === "p") hasBlackPawn = true; else if (p === "R") whiteRooks++; else if (p === "r") blackRooks++; }
      if (whiteRooks > 0 && !hasWhitePawn) { const bonus = hasBlackPawn ? 15 * whiteRooks : 25 * whiteRooks; score += bonus; }
      if (blackRooks > 0 && !hasBlackPawn) { const bonus = hasWhitePawn ? 15 * blackRooks : 25 * blackRooks; score -= bonus; } }
    return score; }
  function kingEndgameActivity(kingPos) { const r = kingPos.r; const c = kingPos.c; const dr = Math.abs(3.5 - r); const dc = Math.abs(3.5 - c); const dist = dr + dc; return Math.max(0, 14 - dist * 2); }
  function makeZobristTable() { function rand32() { return Math.floor(Math.random() * 0x100000000); }
    function randPair() { return [rand32(), rand32()]; }
    const table = {}; const pieces = ["P","N","B","R","Q","K","p","n","b","r","q","k"]; for (const p of pieces) { table[p] = []; for (let i = 0; i < 64; i++) table[p].push(randPair()); }
    table.blackToMove = randPair(); table.castleWK = randPair(); table.castleWQ = randPair(); table.castleBK = randPair(); table.castleBQ = randPair(); table.enPassant = []; for (let c = 0; c < 8; c++) table.enPassant.push(randPair());
    return table; }
  const ZOBRIST = makeZobristTable(); function computeZobrist(b, side, cr, ep) { if (cr && (cr.wK !== undefined || cr.wQ !== undefined)) { cr = { white: { k: !!cr.wK, q: !!cr.wQ }, black: { k: !!cr.bK, q: !!cr.bQ } }; }
    if (!cr || typeof cr !== "object" || !cr.white || !cr.black) { cr = { white: { k: false, q: false }, black: { k: false, q: false } }; }
    let hi = 0, lo = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p) { const z = ZOBRIST[p]; if (z) { const pair = z[r * 8 + c]; hi ^= pair[0]; lo ^= pair[1]; } } } }
    if (side === "black") { hi ^= ZOBRIST.blackToMove[0]; lo ^= ZOBRIST.blackToMove[1]; }
    if (cr.white.k) { hi ^= ZOBRIST.castleWK[0]; lo ^= ZOBRIST.castleWK[1]; }
    if (cr.white.q) { hi ^= ZOBRIST.castleWQ[0]; lo ^= ZOBRIST.castleWQ[1]; }
    if (cr.black.k) { hi ^= ZOBRIST.castleBK[0]; lo ^= ZOBRIST.castleBK[1]; }
    if (cr.black.q) { hi ^= ZOBRIST.castleBQ[0]; lo ^= ZOBRIST.castleBQ[1]; }
    if (ep && ZOBRIST.enPassant[ep.c] != null) { hi ^= ZOBRIST.enPassant[ep.c][0]; lo ^= ZOBRIST.enPassant[ep.c][1]; }
    return (hi >>> 0) + ":" + (lo >>> 0); }
  const TT_MAX_SIZE = 500000; let transTable = new Map(); let ttAge = 0; let historyTable = {}; let counterMoves = {}; const PAWN_HASH_MAX_SIZE = 200000; let pawnHashTable = new Map(); let pawnHashHits = 0, pawnHashMisses = 0;
  function computePawnHash(b) { let hi = 0, lo = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p === "P" || p === "p") { const z = ZOBRIST[p];
          if (z) { const pair = z[r * 8 + c]; hi ^= pair[0]; lo ^= pair[1]; } } } }
    return (hi >>> 0) + ":" + (lo >>> 0); }
  function pawnStructureCached(wPawns, bPawns, b, endgame) { const key = computePawnHash(b); const cached = pawnHashTable.get(key); if (cached !== undefined) { pawnHashHits++; return cached; }
    pawnHashMisses++; const score = pawnStructure(wPawns, bPawns)
      + enhancedPawnStructure(wPawns, bPawns, b)
      + passedPawnBonus(wPawns, bPawns, b, endgame); if (pawnHashTable.size >= PAWN_HASH_MAX_SIZE) { const it = pawnHashTable.keys(); for (let i = 0; i < 1000; i++) pawnHashTable.delete(it.next().value); }
    pawnHashTable.set(key, score); return score; }
  const EVAL_CACHE_MAX_SIZE = 100000; let evalCache = new Map(); let evalCacheHits = 0, evalCacheMisses = 0; function computeBoardHash(b) { let hi = 0, lo = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c];
        if (p) { const z = ZOBRIST[p]; if (z) { const pair = z[r * 8 + c]; hi ^= pair[0]; lo ^= pair[1]; } } } }
    return (hi >>> 0) + ":" + (lo >>> 0); }
  function liteMove(m) { if (!m) return null; return { fr: m.fr, fc: m.fc, mv: { r: m.mv.r, c: m.mv.c, capture: m.mv.capture, promote: m.mv.promote, double: m.mv.double, castle: m.mv.castle, enPassant: m.mv.enPassant } }; }
  function ttSet(hash, entry) { const existing = transTable.get(hash); if (existing) { if (entry.depth >= existing.depth || (entry.age || 0) !== (existing.age || 0)) { transTable.set(hash, entry); }
      return; }
    if (transTable.size >= TT_MAX_SIZE) { const it = transTable.keys(); const removeCount = Math.max(1, Math.floor(TT_MAX_SIZE / 16)); for (let i = 0; i < removeCount; i++) { const k = it.next().value; if (k === undefined) break;
        transTable.delete(k); } }
    transTable.set(hash, entry); }
  function historyKey(pieceType, r, c) { return pieceType + "_" + r + "_" + c; }
  function counterKey(pieceType, r, c) { return pieceType + "_" + r + "_" + c; }
  function genAllLegalMoves(b, side, castleRights, epSq, ignoreStop) { if (castleRights && (castleRights.wK !== undefined || castleRights.wQ !== undefined)) { castleRights = { white: { k: !!castleRights.wK, q: !!castleRights.wQ },
        black: { k: !!castleRights.bK, q: !!castleRights.bQ } }; }
    if (!castleRights || typeof castleRights !== "object" || !castleRights.white || !castleRights.black) { if (typeof console !== "undefined" && console.warn) { console.warn("[genAllLegalMoves] castleRights 格式异常，已回退到空权限", castleRights); }
      castleRights = { white: { k: false, q: false }, black: { k: false, q: false } }; }
    const moves = []; const enemy = side === "white" ? "black" : "white"; function isAttacked(r, c) { const pawnChar = enemy === "white" ? "P" : "p"; const pawnRow = enemy === "white" ? r + 1 : r - 1; for (const dc of [-1, 1]) {
        const pc = c + dc; if (inBounds(pawnRow, pc) && b[pawnRow][pc] === pawnChar) return true; }
      const knightChar = enemy === "white" ? "N" : "n"; for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (inBounds(nr, nc) && b[nr][nc] === knightChar) return true; }
      const kingChar = enemy === "white" ? "K" : "k"; for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { const nr = r + dr, nc = c + dc; if (inBounds(nr, nc) && b[nr][nc] === kingChar) return true; }
      const rookLike = enemy === "white" ? ["R","Q"] : ["r","q"]; for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { const p = b[nr][nc];
          if (p) { if (rookLike.includes(p)) return true; break; }
          nr += dr; nc += dc; } }
      const bishopLike = enemy === "white" ? ["B","Q"] : ["b","q"]; for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { const p = b[nr][nc];
          if (p) { if (bishopLike.includes(p)) return true; break; }
          nr += dr; nc += dc; } }
      return false; }
    function inCheckSide() { const k = side === "white" ? "K" : "k"; for (let r = 0; r < 8; r++)
        for (let c = 0; c < 8; c++)
          if (b[r][c] === k) return isAttacked(r, c); return false; }
    function pseudo(r, c) { const piece = b[r][c]; const moves_ = []; const t = piece.toUpperCase(); function push(nr, nc, extra) { if (!inBounds(nr, nc)) return false; const tgt = b[nr][nc];
        if (!tgt) { moves_.push(Object.assign({ r: nr, c: nc, capture: false }, extra)); return true; }
        if ((side === "white" && !isWhite(tgt)) || (side === "black" && isWhite(tgt)))
          moves_.push(Object.assign({ r: nr, c: nc, capture: true }, extra)); return false; }
      function ray(dr, dc) { let nr = r + dr, nc = c + dc; while (inBounds(nr, nc)) { if (!push(nr, nc)) break; nr += dr; nc += dc; } }
      if (t === "P") { const dir = side === "white" ? -1 : 1; const startRow = side === "white" ? 6 : 1; const promoteRow = side === "white" ? 0 : 7; if (inBounds(r + dir, c) && !b[r + dir][c]) { if ((r + dir) === promoteRow) {
            for (const pt of ["Q", "R", "B", "N"]) { moves_.push({ r: r + dir, c, capture: false, promote: pt }); } } else { moves_.push({ r: r + dir, c, capture: false }); }
          if (r === startRow && !b[r + 2 * dir][c]) { moves_.push({ r: r + 2 * dir, c, capture: false, double: true }); } }
        for (const dc of [-1, 1]) { const nr = r + dir, nc = c + dc; if (!inBounds(nr, nc)) continue; if (b[nr][nc] && ((side === "white" && !isWhite(b[nr][nc])) || (side === "black" && isWhite(b[nr][nc])))) { if (nr === promoteRow) {
              for (const pt of ["Q", "R", "B", "N"]) { moves_.push({ r: nr, c: nc, capture: true, promote: pt }); } } else { moves_.push({ r: nr, c: nc, capture: true }); } } else if (epSq && epSq.r === nr && epSq.c === nc) {
            moves_.push({ r: nr, c: nc, capture: true, enPassant: true }); } } } else if (t === "N") { for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { push(r + dr, c + dc); } } else if (t === "B") {
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) ray(dr, dc); } else if (t === "R") { for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) ray(dr, dc); } else if (t === "Q") {
        for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]) ray(dr, dc); } else if (t === "K") { for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { push(r + dr, c + dc); }
        const row = side === "white" ? 7 : 0; if (r === row && c === 4 && !inCheckSide()) { const rights = castleRights[side]; if (rights.k && !b[row][5] && !b[row][6] && b[row][7] && b[row][7].toUpperCase() === "R" &&
              !isAttacked(row, 5) && !isAttacked(row, 6)) { moves_.push({ r: row, c: 6, capture: false, castle: "k" }); }
          if (rights.q && !b[row][1] && !b[row][2] && !b[row][3] && b[row][0] && b[row][0].toUpperCase() === "R" && !isAttacked(row, 3) && !isAttacked(row, 2)) { moves_.push({ r: row, c: 2, capture: false, castle: "q" }); } } }
      return moves_; }
    function makeMove(fr, fc, mv) { const nb = clone(b); const piece = nb[fr][fc]; if (mv.castle) { const row = fr; if (mv.castle === "k") { nb[row][6] = piece; nb[row][4] = ""; nb[row][5] = nb[row][7]; nb[row][7] = ""; } else {
          nb[row][2] = piece; nb[row][4] = ""; nb[row][3] = nb[row][0]; nb[row][0] = ""; } } else if (mv.enPassant) { nb[mv.r][mv.c] = piece; nb[fr][fc] = ""; nb[fr][mv.c] = ""; } else { let promoted = piece; if (mv.promote) {
          const pt = typeof mv.promote === "string" ? mv.promote : "Q"; promoted = side === "white" ? pt : pt.toLowerCase(); }
        nb[mv.r][mv.c] = promoted; nb[fr][fc] = ""; }
      return nb; }
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (!ignoreStop && searchStopped) return moves; const p = b[r][c]; if (!p) continue; if (side === "white" && !isWhite(p)) continue; if (side === "black" && isWhite(p)) continue;
        const pm = pseudo(r, c); for (const mv of pm) { const nb = makeMove(r, c, mv); const kChar = side === "white" ? "K" : "k"; let kr = -1, kc = -1; for (let i = 0; i < 8; i++)
            for (let j = 0; j < 8; j++)
              if (nb[i][j] === kChar) { kr = i; kc = j; break; }
          const enemySide = enemy; let attacked = false; const pawnChar2 = enemySide === "white" ? "P" : "p"; const pawnRow2 = enemySide === "white" ? kr + 1 : kr - 1; for (const dc of [-1, 1]) { const pc = kc + dc;
            if (inBounds(pawnRow2, pc) && nb[pawnRow2][pc] === pawnChar2) { attacked = true; break; } }
          if (!attacked) { const knightChar2 = enemySide === "white" ? "N" : "n"; for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
              if (nb[kr + dr] && nb[kr + dr][kc + dc] === knightChar2) { attacked = true; break; } } }
          if (!attacked) { const rookLike2 = enemySide === "white" ? ["R","Q"] : ["r","q"]; for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { let nr = kr + dr, nc = kc + dc; while (inBounds(nr, nc)) { const pp = nb[nr][nc];
                if (pp) { if (rookLike2.includes(pp)) attacked = true; break; }
                nr += dr; nc += dc; }
              if (attacked) break; } }
          if (!attacked) { const bishopLike2 = enemySide === "white" ? ["B","Q"] : ["b","q"]; for (const [dr, dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) { let nr = kr + dr, nc = kc + dc; while (inBounds(nr, nc)) { const pp = nb[nr][nc];
                if (pp) { if (bishopLike2.includes(pp)) attacked = true; break; }
                nr += dr; nc += dc; }
              if (attacked) break; } }
          if (!attacked) { const enemyKingChar = enemySide === "white" ? "K" : "k"; for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { const nr = kr + dr, nc = kc + dc;
              if (inBounds(nr, nc) && nb[nr][nc] === enemyKingChar) { attacked = true; break; } } }
          if (!attacked) moves.push({ fr: r, fc: c, mv, boardAfter: nb }); } } }
    return moves; }
  function genCaptureMoves(b, side, castleRights, epSq) { const moves_ = []; const dir = side === "white" ? -1 : 1; const promoteRow = side === "white" ? 0 : 7; const epValid = epSq && epSq.r >= 0 && epSq.r < 8 && epSq.c >= 0 && epSq.c < 8;
    const kChar = side === "white" ? "K" : "k"; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; if (side === "white" && !isWhite(p)) continue; if (side === "black" && isWhite(p)) continue;
        const t = p.toUpperCase(); const candidates = []; if (t === "P") { for (const dc of [-1, 1]) { const nr = r + dir, nc = c + dc; if (!inBounds(nr, nc)) continue; const target = b[nr][nc];
            if (target && ((side === "white" && !isWhite(target)) || (side === "black" && isWhite(target)))) { if (nr === promoteRow) { for (const pt of ["Q", "R", "B", "N"]) { candidates.push({ r: nr, c: nc, capture: true, promote: pt }); }
              } else { candidates.push({ r: nr, c: nc, capture: true }); } } else if (epValid && epSq.r === nr && epSq.c === nc) { candidates.push({ r: nr, c: nc, capture: true, enPassant: true }); } } } else if (t === "N") {
          for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (!inBounds(nr, nc)) continue; const target = b[nr][nc];
            if (target && ((side === "white" && !isWhite(target)) || (side === "black" && isWhite(target)))) { candidates.push({ r: nr, c: nc, capture: true }); } } } else if (t === "B" || t === "R" || t === "Q") {
          const dirs = t === "B" ? [[-1,-1],[-1,1],[1,-1],[1,1]] : t === "R" ? [[-1,0],[1,0],[0,-1],[0,1]] : [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]; for (const [dr, dc] of dirs) { let nr = r + dr, nc = c + dc;
            while (inBounds(nr, nc)) { const target = b[nr][nc]; if (target) { if ((side === "white" && !isWhite(target)) || (side === "black" && isWhite(target))) { candidates.push({ r: nr, c: nc, capture: true }); }
                break; }
              nr += dr; nc += dc; } } } else if (t === "K") { for (const [dr, dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) { const nr = r + dr, nc = c + dc; if (!inBounds(nr, nc)) continue; const target = b[nr][nc];
            if (target && ((side === "white" && !isWhite(target)) || (side === "black" && isWhite(target)))) { candidates.push({ r: nr, c: nc, capture: true }); } } }
        for (const mv of candidates) { const nb = clone(b); const piece = nb[r][c]; if (mv.castle) { const row = r; if (mv.castle === "k") { nb[row][6] = piece; nb[row][4] = ""; nb[row][5] = nb[row][7]; nb[row][7] = ""; } else {
              nb[row][2] = piece; nb[row][4] = ""; nb[row][3] = nb[row][0]; nb[row][0] = ""; } } else if (mv.enPassant) { nb[mv.r][mv.c] = piece; nb[r][c] = ""; nb[r][mv.c] = ""; } else { let promoted = piece; if (mv.promote) {
              const pt = typeof mv.promote === "string" ? mv.promote : "Q"; promoted = side === "white" ? pt : pt.toLowerCase(); }
            nb[mv.r][mv.c] = promoted; nb[r][c] = ""; }
          let kr = -1, kc = -1; for (let i = 0; i < 8 && kr < 0; i++)
            for (let j = 0; j < 8; j++)
              if (nb[i][j] === kChar) { kr = i; kc = j; break; }
          if (kr >= 0 && !isSquareAttacked(nb, kr, kc, side === "white" ? "black" : "white")) { moves_.push({ fr: r, fc: c, mv: mv, boardAfter: nb }); } } } }
    return moves_; }
  function orderMoves(moves, b, side, bestMove, ply, counterMv) { const enemy = side === "white" ? "black" : "white"; const hasKiller = (ply >= 0 && ply < killerMoves.length); const pawnChar = side === "white" ? "P" : "p";
    const knightChar = side === "white" ? "N" : "n"; const bishopChar = side === "white" ? "B" : "b"; const rookChar = side === "white" ? "R" : "r"; const queenChar = side === "white" ? "Q" : "q"; const centerSq = (r, c) => {
      const cr = Math.abs(r - 3.5), cc = Math.abs(c - 3.5); return 4 - Math.floor(cr) - Math.floor(cc); }; const enemyPawnChar = side === "white" ? "p" : "P"; const enemyPawnByCol = {}; for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) { if (b[r][c] === enemyPawnChar) enemyPawnByCol[c] = (enemyPawnByCol[c] || 0) + 1; } }
    let maxHist = 1; for (const k in historyTable) if (historyTable[k] > maxHist) maxHist = historyTable[k]; moves.forEach(m => { let score = 0; const attackerVal = PIECE_VAL[b[m.fr][m.fc].toUpperCase()] || 0;
      if (bestMove && bestMove.fr === m.fr && bestMove.fc === m.fc && bestMove.mv.r === m.mv.r && bestMove.mv.c === m.mv.c) { score += 1000000; }
      else if (m.mv.capture) { let victim, victimVal; if (m.mv.enPassant) { victim = side === "white" ? "p" : "P"; victimVal = PIECE_VAL.P; } else { victim = b[m.mv.r][m.mv.c]; victimVal = PIECE_VAL[victim.toUpperCase()] || 0; }
        score += 10000 + victimVal * 100 - attackerVal; const see = staticExchangeEvaluation(b, m.fr, m.fc, m.mv.r, m.mv.c, side); if (see < 0) { score += see * 15; } else if (see > victimVal) { score += 2500; }
        if (attackerVal > victimVal && see <= 0) { score -= 500; }
        if (m.mv.enPassant) score += 300; }
      else if (m.mv.promote) { const pt = typeof m.mv.promote === "string" ? m.mv.promote : "Q"; score += 9000 + (PIECE_VAL[pt] || PIECE_VAL.Q); }
      else if (m.boardAfter && quickInCheck(m.boardAfter, enemy)) { score += 8500; const piece = b[m.fr][m.fc]; if (piece === pawnChar) score += 200; let eKr = -1, eKc = -1; const ba = m.boardAfter;
        if (ba && Array.isArray(ba) && ba.length >= 8) { for (let rr = 0; rr < 8; rr++) { if (!ba[rr]) continue; for (let cc = 0; cc < 8; cc++) { const pp = ba[rr][cc]; if (pp && pp.toLowerCase() === "k") { eKr = rr; eKc = cc; break; } }
            if (eKr >= 0) break; } }
        if (eKr >= 0) { const d = Math.abs(m.mv.r - eKr) + Math.abs(m.mv.c - eKc); if (d <= 1) score += 300; else if (d <= 2) score += 150; } }
      else if (hasKiller) { if (killerMoves[ply][0] && moveEq(m, killerMoves[ply][0])) score += 8000; else if (killerMoves[ply][1] && moveEq(m, killerMoves[ply][1])) score += 7500; else if (counterMv && moveEq(m, counterMv)) score += 7200;
        else { const hKey = historyKey(b[m.fr][m.fc].toUpperCase(), m.mv.r, m.mv.c); const rawHist = historyTable[hKey] || 0; score += Math.floor((rawHist / maxHist) * 4000); } }
      if (!m.mv.capture && !m.mv.promote) { const piece = b[m.fr][m.fc]; const pieceUpper = piece.toUpperCase(); if (piece === pawnChar) { const promoDist = side === "white" ? 7 - m.mv.r : m.mv.r; if (promoDist <= 2) score += 500;
          if (promoDist <= 1) score += 800; score += centerSq(m.mv.r, m.mv.c) * 50; if (m.mv.c === 3 || m.mv.c === 4) score += 60; if (side === "white" && m.mv.r >= 4 && (m.mv.c === 3 || m.mv.c === 4)) score += 150;
          if (side === "black" && m.mv.r <= 3 && (m.mv.c === 3 || m.mv.c === 4)) score += 150; const blockR = side === "white" ? m.mv.r - 1 : m.mv.r + 1; if (blockR >= 0 && blockR < 8) { const blkPiece = b[blockR][m.mv.c];
            if (blkPiece && blkPiece !== pawnChar && blkPiece !== (side === "white" ? "P" : "p")) score -= 40; } }
        else if (piece === knightChar) { score += centerSq(m.mv.r, m.mv.c) * 80; if (m.mv.r <= 1 || m.mv.r >= 6) score -= 30; if (m.mv.c <= 1 || m.mv.c >= 6) score -= 30; if (m.boardAfter && m.boardAfter.length >= 8) {
            const hangingBonus = countHangingTargets(m.boardAfter, side, m.mv.r, m.mv.c); score += hangingBonus * 50; } }
        else if (piece === bishopChar) { score += centerSq(m.mv.r, m.mv.c) * 40; const ec = m.mv.r + m.mv.c; if (ec % 2 === 0) score += 10; }
        else if (piece === rookChar) { score += centerSq(m.mv.r, m.mv.c) * 30; const ourPawnCount = (b[0][m.mv.c] === pawnChar ? 1 : 0) + (b[1][m.mv.c] === pawnChar ? 1 : 0) +
                               (b[2][m.mv.c] === pawnChar ? 1 : 0) + (b[3][m.mv.c] === pawnChar ? 1 : 0) + (b[4][m.mv.c] === pawnChar ? 1 : 0) + (b[5][m.mv.c] === pawnChar ? 1 : 0) +
                               (b[6][m.mv.c] === pawnChar ? 1 : 0) + (b[7][m.mv.c] === pawnChar ? 1 : 0); if (ourPawnCount === 0 && !enemyPawnByCol[m.mv.c]) score += 300; else if (!enemyPawnByCol[m.mv.c]) score += 150;
          if ((side === "white" && m.mv.r === 1) || (side === "black" && m.mv.r === 6)) score += 350; if (m.boardAfter && m.boardAfter.length >= 8) { const hangingBonus = countHangingTargets(m.boardAfter, side, m.mv.r, m.mv.c);
            score += hangingBonus * 40; } }
        else if (piece === queenChar) { score += centerSq(m.mv.r, m.mv.c) * 35; if (m.boardAfter && m.boardAfter.length >= 8) { const hangingBonus = countHangingTargets(m.boardAfter, side, m.mv.r, m.mv.c); score += hangingBonus * 30; } }
        else if (pieceUpper === "K") { if (m.mv.castle && m.mv.c === 6) score += 300; if (m.mv.castle && m.mv.c === 2) score += 250; if (side === "white" && m.mv.r >= 5) score += 60; if (side === "black" && m.mv.r <= 2) score += 60; }
        if (attackerVal >= PIECE_VAL.R && m.boardAfter && m.boardAfter.length >= 8) { const squareAttacked = isSquareAttacked(m.boardAfter, m.mv.r, m.mv.c, enemy); if (squareAttacked) score -= 200; } }
      m._score = score; }); moves.sort((a, b_) => b_._score - a._score); }
  function updateCastle(b, fr, fc, mv, rights) { if (rights && (rights.wK !== undefined || rights.wQ !== undefined)) { rights = { white: { k: !!rights.wK, q: !!rights.wQ }, black: { k: !!rights.bK, q: !!rights.bQ } }; }
    if (!rights || typeof rights !== "object" || !rights.white || !rights.black) { rights = { white: { k: false, q: false }, black: { k: false, q: false } }; }
    const r = { white: { k: rights.white.k, q: rights.white.q }, black: { k: rights.black.k, q: rights.black.q } }; const piece = b[fr][fc]; if (piece === "K") { r.white.k = false; r.white.q = false; }
    if (piece === "k") { r.black.k = false; r.black.q = false; }
    if (piece === "R") { if (fr === 7 && fc === 0) r.white.q = false; if (fr === 7 && fc === 7) r.white.k = false; }
    if (piece === "r") { if (fr === 0 && fc === 0) r.black.q = false; if (fr === 0 && fc === 7) r.black.k = false; }
    if (mv.r === 7 && mv.c === 0) r.white.q = false; if (mv.r === 7 && mv.c === 7) r.white.k = false; if (mv.r === 0 && mv.c === 0) r.black.q = false; if (mv.r === 0 && mv.c === 7) r.black.k = false; return r; }
  const INF = 999999; const MATE_SCORE = 90000; let searchNodes = 0; let searchStartTime = 0; let searchTimeLimit = 0; let searchStopped = false; let devRootCollector = null; let rootPickCollector = null; let statsTtHits = 0;
  let statsTtProbes = 0; let statsNullCuts = 0; let statsFutilCuts = 0; let statsLmrReduced = 0; let statsLmrReSearch = 0; let statsRazored = 0; let statsIid = 0; let statsBetaCuts = 0; let statsQuiescenceNodes = 0; let statsSingular = 0;
  let statsHistMalus = 0; function checkTime() { if (searchStartTime === 0) return !searchStopped; if (searchTimeLimit > 0 && Date.now() - searchStartTime > searchTimeLimit) { searchStopped = true; }
    return !searchStopped; }
  function quiescence(b, alpha, beta, side, castleRights, epSq, ply) { searchNodes++; statsQuiescenceNodes++; if ((searchNodes & 255) === 0 && !checkTime()) { searchStopped = true; return 0; }
    const qHash = computeZobrist(b, side, castleRights, epSq); statsTtProbes++; const qTT = transTable.get(qHash); if (qTT) { if (qTT.flag === "exact") { statsTtHits++; return qTT.score; }
      if (qTT.flag === "lower" && qTT.score >= beta) { statsTtHits++; return qTT.score; }
      if (qTT.flag === "upper" && qTT.score <= alpha) { statsTtHits++; return qTT.score; } }
    const inCheck = quickInCheck(b, side); const standPat = side === "white" ? evalUltraFast(b, side) : -evalUltraFast(b, side); const origAlpha = alpha; let bestScore = inCheck ? -INF : standPat; if (!inCheck) {
      if (bestScore >= beta) return bestScore; if (bestScore > alpha) alpha = bestScore; }
    if (ply > 5) return Math.max(bestScore, standPat); let allMoves; if (inCheck) { allMoves = genAllLegalMoves(b, side, castleRights, epSq); } else { allMoves = genCaptureMoves(b, side, castleRights, epSq);
      const checkMoves = genCheckMoves(b, side, castleRights, epSq); for (const cm of checkMoves) { if (!cm.mv.capture && !cm.mv.promote) { allMoves.push(cm); } } }
    if (inCheck && allMoves.length === 0) return -(MATE_SCORE - ply); if (!inCheck && allMoves.length === 0) return bestScore; orderMoves(allMoves, b, side, null); let maxCaptureVal = 0; for (const m of allMoves) { if (m.mv.capture) { let v;
        if (m.mv.enPassant) { v = PIECE_VAL.P; }
        else { v = PIECE_VAL[b[m.mv.r][m.mv.c]?.toUpperCase()] || 0; }
        if (v > maxCaptureVal) maxCaptureVal = v; } }
    if (!inCheck && maxCaptureVal > 0 && standPat + maxCaptureVal + 30 < alpha) { return alpha; }
    for (const m of allMoves) { if ((searchNodes & 255) === 0 && !checkTime()) return 0; if (!inCheck && m.mv.capture) { const seeVal = staticExchangeEvaluation(b, m.fr, m.fc, m.mv.r, m.mv.c, side); if (seeVal < 0) continue; }
      if (!inCheck && m.mv.capture) { let v; if (m.mv.enPassant) { v = PIECE_VAL.P; }
        else { v = PIECE_VAL[b[m.mv.r][m.mv.c]?.toUpperCase()] || 0; }
        if (standPat + v + 25 < alpha) continue; }
      const newCastle = updateCastle(b, m.fr, m.fc, m.mv, castleRights); const newEp = m.mv.double ? { r: (m.fr + m.mv.r) / 2, c: m.fc } : null; const moveState = makeMoveInPlace(b, m.fr, m.fc, m.mv);
      const score = -quiescence(b, -beta, -alpha, other(side), newCastle, newEp, ply + 1); unmakeMoveInPlace(b, moveState); if (searchStopped) return 0; if (score > bestScore) bestScore = score; if (bestScore >= beta) {
        ttSet(qHash, { score: bestScore, depth: 0, flag: "lower", bestMove: null }); return bestScore; }
      if (score > alpha) alpha = score; }
    const qFlag = (bestScore <= origAlpha) ? "upper" : "exact"; ttSet(qHash, { score: bestScore, depth: 0, flag: qFlag, bestMove: null }); return bestScore; }
  function genCheckMoves(b, side, castleRights, epSq) { const allMoves = genAllLegalMoves(b, side, castleRights, epSq); const checkMoves = []; const enemy = side === "white" ? "black" : "white"; for (const m of allMoves) {
      if (quickInCheck(m.boardAfter, enemy)) { checkMoves.push(m); } }
    return checkMoves; }
  function quickInCheck(b, side) { const kChar = side === "white" ? "K" : "k"; let kr = -1, kc = -1; outer: for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) { if (b[i][j] === kChar) { kr = i; kc = j; break outer; } } }
    if (kr < 0) return false; return quickInCheckWithKing(b, kr, kc, side); }
  function quickInCheckWithKing(b, kr, kc, side) { const enemy = side === "white" ? "black" : "white"; return _fastCheckAt(b, kr, kc, enemy); }
  let killerMoves = []; function initKillers(maxPly) { killerMoves = []; for (let i = 0; i < maxPly; i++) killerMoves.push([null, null]); }
  function addKiller(ply, move) { if (!move.mv.capture) { const k0 = killerMoves[ply][0]; if (!k0 || !moveEq(move, k0)) { killerMoves[ply][1] = k0; killerMoves[ply][0] = move; } } }
  function moveEq(a, b) { if (!a || !b) return false; return a.fr === b.fr && a.fc === b.fc && a.mv.r === b.mv.r && a.mv.c === b.mv.c; }
  function negamax(b, depth, alpha, beta, side, castleRights, epSq, ply, lastMoveKey, drawCtx, halfmove) { if (searchStopped) return [0, null, []]; searchNodes++; if ((searchNodes & 255) === 0 && !checkTime()) return [0, null, []];
    if (ply > 64) { return [quiescence(b, alpha, beta, side, castleRights, epSq, 0), null, []]; }
    const hm = halfmove || 0; function drawContemptScore() { const quickEval = (side === "white") ? evalUltraFast(b, side) : -evalUltraFast(b, side); const abs = Math.abs(quickEval); let val = 0; if (abs >= 1600)      val = 800;
      else if (abs >= 900)  val = 400; else if (abs >= 400)  val = 150; else if (abs >= 80)   val = 50; else                  val = 0; if (quickEval > 0) return -val; if (quickEval < 0) return val; return 0; }
    if (hm >= 100) return [drawContemptScore(), null, []]; if (isInsufficientMaterial(b)) return [0, null, []]; const hash = computeZobrist(b, side, castleRights, epSq); if (drawCtx && drawCtx.positionHistory) { let repCount = 0;
      for (const h of drawCtx.positionHistory) { if (h === hash) { repCount++; if (repCount >= 2) break; } }
      if (repCount >= 2) return [drawContemptScore(), null, []]; }
    const ttEntry = transTable.get(hash); statsTtProbes++; let ttBest = null; let ttScore = null; let ttDepth = 0; if (ttEntry && ttEntry.depth >= depth) { if (ply > 0) {
        if (ttEntry.flag === "exact") { statsTtHits++; return [ttEntry.score, ttEntry.bestMove, []]; }
        if (ttEntry.flag === "lower" && ttEntry.score > alpha) alpha = ttEntry.score; if (ttEntry.flag === "upper" && ttEntry.score < beta) beta = ttEntry.score; if (alpha >= beta) { statsTtHits++;
          if (typeof window !== "undefined" && window.__AI_DEBUG && (ttEntry.score >= 999990 || ttEntry.score <= -999990)) {
            console.log("  [tt-cut] ply=" + ply + " depth=" + depth + " ttScore=" + ttEntry.score + " flag=" + ttEntry.flag + " ttDepth=" + ttEntry.depth); }
          return [ttEntry.score, ttEntry.bestMove, []]; } }
      ttBest = ttEntry.bestMove; }
    let ttStaticEval = null; if (ttEntry) { ttScore = ttEntry.score; ttDepth = ttEntry.depth; if (typeof ttEntry.staticEval === "number") ttStaticEval = ttEntry.staticEval; }
    if (ply > 0 && depth >= 1 && depth <= 3 && !quickInCheck(b, side)
        && alpha > -MATE_SCORE + 100 && beta < MATE_SCORE - 100) { const razorStatic = (ttStaticEval !== null) ? ttStaticEval
        : ((side === "white") ? evalUltraFast(b, side) : -evalUltraFast(b, side)); const razorMargin = depth === 1 ? 250 : (depth === 2 ? 200 : 150); if (razorStatic + razorMargin < alpha) { statsRazored++;
        const razScore = quiescence(b, alpha, beta, side, castleRights, epSq, ply); if (razScore < alpha) return [razScore, null, []]; } }
    if (ply > 0 && depth >= 2 && !quickInCheck(b, side) && alpha > -MATE_SCORE + 100 && beta < MATE_SCORE - 100) { const rifStaticEval = (ttStaticEval !== null) ? ttStaticEval
        : ((side === "white") ? evalUltraFast(b, side) : -evalUltraFast(b, side)); let rifMargin; if (depth === 2) rifMargin = 60; else if (depth === 3) rifMargin = 100; else if (depth <= 5) rifMargin = 140;
      else rifMargin = 180 + 30 * Math.min(depth - 5, 6); if (Math.abs(rifStaticEval) < 500) { if (rifStaticEval + rifMargin < alpha) { return [alpha, null, []]; } } }
    const moves = genAllLegalMoves(b, side, castleRights, epSq); if (moves.length === 0) { if (quickInCheck(b, side)) { const mateScore = -(MATE_SCORE - ply); return [mateScore, null, []]; }
      return [0, null, []]; }
    if (depth === 0) { const s = quiescence(b, alpha, beta, side, castleRights, epSq, ply); return [s, null, []]; }
    if (depth >= 3 && ply > 0 && beta < MATE_SCORE - 100) { let hasMajor = false; let minorCount = 0; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase();
          if (t === "Q" || t === "R") { hasMajor = true; }
          if (t === "B" || t === "N") { minorCount++; } } }
      const onlyMinors = !hasMajor && minorCount <= 2 && depth > 4; if (hasMajor && !quickInCheck(b, side) && !onlyMinors) { let nullReduction = 3; if (depth >= 8) nullReduction = 4; if (depth >= 12) nullReduction = 5;
        const nullScore = -negamax(b, Math.max(1, depth - nullReduction), -beta, -beta + 1, other(side), castleRights, null, ply + 1, null, drawCtx, hm)[0]; if (searchStopped) return [0, null, []]; if (nullScore >= beta) {
          if (depth >= 8 && nullScore < beta + 400) { const retryReduction = Math.max(2, nullReduction - 1);
            const nullScore2 = -negamax(b, depth - retryReduction, -beta, -beta + 1, other(side), castleRights, null, ply + 1, null, drawCtx, hm)[0]; if (nullScore2 >= beta) { statsNullCuts++; return [beta, null, []]; } } else {
            statsNullCuts++; return [beta, null, []]; } } } }
    const counterMv = lastMoveKey ? counterMoves[lastMoveKey] : null; if (!ttBest && depth >= 4 && ply > 0 && (beta - alpha) <= 1 && !quickInCheck(b, side)) { statsIid++; const iidDepth = Math.max(2, depth - 2);
      negamax(b, iidDepth, -(alpha + 1), -alpha, side, castleRights, epSq, ply, lastMoveKey, drawCtx, hm); if (searchStopped) return [0, null, []]; const iidTT = transTable.get(hash); if (iidTT && iidTT.bestMove) ttBest = iidTT.bestMove; }
    orderMoves(moves, b, side, ttBest, ply, counterMv); let bestMove = null; let bestScore = -INF; let origAlpha = alpha; let first = true; let bestPv = []; const searchedQuietMoves = []; let failHighCaptures = 0; let failHighQuiets = 0;
    let bestAdjScore = -INF; let nodeAdvWhite = 0; try { nodeAdvWhite = evalUltraFast(b, "white"); } catch(e) { nodeAdvWhite = 0; }
    const myAdv = (side === "white") ? nodeAdvWhite : -nodeAdvWhite; let strategyMode = "balanced"; if (myAdv >= 500)       strategyMode = "winning"; else if (myAdv <= -300) strategyMode = "losing"; const nodeInCheck = quickInCheck(b, side);
    const staticEval = (depth <= 3 && !nodeInCheck)
      ? (ttStaticEval !== null ? ttStaticEval : evalUltraFast(b, side) * (side === "white" ? 1 : -1))
      : 0; const isEGphase = (depth <= 3 && staticEval && Math.abs(staticEval) < 100) ? true : false; for (let i = 0; i < moves.length; i++) { if ((searchNodes & 255) === 0 && !checkTime()) return [0, null, []]; const m = moves[i];
      const newCastle = updateCastle(b, m.fr, m.fc, m.mv, castleRights); const newEp = m.mv.double ? { r: (m.fr + m.mv.r) / 2, c: m.fc } : null; const isCapture = m.mv.capture; const isPromotion = m.mv.promote;
      const pieceType = b[m.fr][m.fc].toUpperCase(); const captureVal = isCapture
        ? (m.mv.enPassant ? PIECE_VAL.P : (PIECE_VAL[b[m.mv.r][m.mv.c].toUpperCase()] || 0))
        : 0; const movingPieceVal = PIECE_VAL[pieceType] || 0; let antiNeedless = 0; if (isCapture && !isPromotion && movingPieceVal > captureVal + 150) { const myAdv = (side === "white") ? evalUltraFast(b, side) : -evalUltraFast(b, side);
        if (myAdv >= 400) { const penalty = Math.min(120, Math.floor((movingPieceVal - captureVal - 100) / 3)); antiNeedless = -penalty; } }
      let posRepeatPenalty = 0; if (lastMoveKey) { const parts = lastMoveKey.split("-"); if (parts.length === 4) { const oFr = parseInt(parts[0], 10), oFc = parseInt(parts[1], 10);
          const oTr = parseInt(parts[2], 10), oTc = parseInt(parts[3], 10); if (m.fr === oTr && m.fc === oTc && m.mv.r === oFr && m.mv.c === oFc) { posRepeatPenalty = -150; }
          else if (m.mv.r === oFr && m.mv.c === oFc) { posRepeatPenalty = -70; } } }
      const nbForPrune = m.boardAfter; let givesCheck = false; let givesCheckComputed = false; function checkGivesCheck() { if (!givesCheckComputed) { givesCheck = quickInCheck(nbForPrune, other(side)); givesCheckComputed = true; }
        return givesCheck; }
      if (!isCapture && !checkGivesCheck() && posRepeatPenalty === 0) { const advCheck = (side === "white") ? evalUltraFast(b, side) : -evalUltraFast(b, side); if (advCheck >= 400) {
          const pieceDist = Math.abs(m.fr - m.mv.r) + Math.abs(m.fc - m.mv.c); if (pieceDist === 1 && pieceType !== "N") posRepeatPenalty = -25; } }
      let progBefore = null; if (ply === 0) { progBefore = computeProgressIndicators(b, side); }
      if (depth === 1 && !nodeInCheck && alpha > -MATE_SCORE + 100 && beta < MATE_SCORE - 100) { if (staticEval + 200 < alpha) { if (!isCapture && !isPromotion && !checkGivesCheck()) { statsFutilCuts++; continue; }
          if (isCapture && staticEval + 200 + captureVal < alpha) { statsFutilCuts++; continue; } } }
      if (depth === 2 && !nodeInCheck && alpha > -MATE_SCORE + 100 && beta < MATE_SCORE - 100) { if (staticEval + 150 < alpha) { if (!isCapture && !isPromotion && !checkGivesCheck()) { statsFutilCuts++; continue; }
          if (isCapture && staticEval + 150 + captureVal < alpha) { statsFutilCuts++; continue; } } }
      if (depth === 3 && !nodeInCheck && alpha > -MATE_SCORE + 100 && beta < MATE_SCORE - 100) { if (staticEval + 100 < alpha) { if (!isCapture && !isPromotion && !checkGivesCheck()) { statsFutilCuts++; continue; }
          if (isCapture && staticEval + 100 + captureVal < alpha) { statsFutilCuts++; continue; } } }
      if (depth <= 2 && !nodeInCheck && !isCapture && !isPromotion && !m.mv.castle && alpha > -MATE_SCORE + 100 && beta < MATE_SCORE - 100) { const lmpThreshold = depth === 1 ? 6 : 10;
        if (i >= lmpThreshold && !checkGivesCheck()) { statsFutilCuts++; continue; } }
      let extension = 0; if (nodeInCheck) extension += 1; if (checkGivesCheck() && depth > 1) extension += 1; if (isPromotion && depth > 1) extension += 1; if (pieceType === "P" && depth > 1) {
        if ((side === "white" && m.mv.r <= 2) || (side === "black" && m.mv.r >= 5)) { extension += 1; } }
      if (extension === 0 && isCapture && depth > 2 && lastMoveKey) { const parts = lastMoveKey.split("_"); if (parts.length === 3) { const prevR = parseInt(parts[1], 10); const prevC = parseInt(parts[2], 10);
          if (prevR === m.mv.r && prevC === m.mv.c) { extension += 1; } } }
      if (extension === 0 && !isCapture && depth > 3 && ply > 0) { const enemySide = side === "white" ? "black" : "white"; if (isSquareAttacked(nbForPrune, m.mv.r, m.mv.c, enemySide)) {
          const attacker = findSmallestAttacker(nbForPrune, m.mv.r, m.mv.c, enemySide); const movedPieceVal = PIECE_VAL[pieceType] || 0; if (attacker && (PIECE_VAL[attacker.toUpperCase()] || 0) < movedPieceVal) { extension += 1; } } }
      if (extension === 0 && depth >= 6 && ply > 0 && ttBest && ttScore !== null && ttDepth >= depth - 3
          && moveEq(m, ttBest) && !isCapture && !isPromotion
          && ttScore > beta && ttScore < MATE_SCORE - 100) { const singularMargin = depth <= 8 ? 80 : (depth <= 12 ? 120 : 160); if (ttScore > beta + singularMargin) { extension += 1; statsSingular++; } }
      if (extension > 2) extension = 2; let searchDepth; if (first) { searchDepth = depth - 1; } else if (!isCapture && !isPromotion && !m.mv.castle && extension === 0) { const moveNumber = i; let reduction = 0;
        if (moveNumber >= 2 && depth >= 3) { const logMove = Math.log2(Math.min(moveNumber + 1, 64)); const logDepth = Math.log2(Math.max(depth / 3, 1) + 1); let K = 0.7; const histKey = historyKey(pieceType, m.mv.r, m.mv.c);
          const histScore = historyTable[histKey] || 0; if (histScore > depth * depth * 4) K = 0.5; else if (histScore > depth * depth) K = 0.6; else if (histScore < -depth * depth * 2) K = 0.95; else if (histScore < 0) K = 0.80;
          reduction = Math.floor(K * logMove * logDepth); if (moveNumber >= 4 && reduction < 1) reduction = 1; if (moveNumber >= 8 && reduction < 2) reduction = 2; if (moveNumber >= 16 && reduction < 3) reduction = 3;
          if (moveNumber >= 28 && reduction < 4) reduction = 4; }
        if (bestScore > alpha + 500 && depth >= 4) reduction += 1; if (bestScore > alpha + 1000 && depth >= 5) reduction += 1; if (bestScore > alpha + 2000 && depth >= 7) reduction += 1; if (nodeInCheck) reduction = 0;
        if (checkGivesCheck()) { if (reduction > 2) reduction = 2; }
        if (m.mv.castle) reduction = 0; reduction = Math.min(reduction, depth - 2); searchDepth = depth - 1 - reduction; } else { if (isCapture && !isPromotion && !m.mv.castle && bestScore > alpha + 500 && depth >= 7) {
          searchDepth = depth - 2; } else { searchDepth = depth - 1; } }
      searchDepth += extension; if (searchDepth > depth) searchDepth = depth; searchDepth = Math.max(1, searchDepth); const childKey = counterKey(pieceType, m.mv.r, m.mv.c);
      const childHalfmove = (isCapture || pieceType === "P") ? 0 : hm + 1; let score; let childPv = []; const moveState = makeMoveInPlace(b, m.fr, m.fc, m.mv); if (first && depth > 1 && alpha > -MATE_SCORE + 100) {
        const pvRes = negamax(b, searchDepth, -alpha - 1, -alpha, other(side), newCastle, newEp, ply + 1, childKey, drawCtx, childHalfmove); score = -pvRes[0]; childPv = pvRes[2];
        if (searchStopped) { unmakeMoveInPlace(b, moveState); return [0, null, []]; }
        if (score > alpha && score < beta) { const rFull = negamax(b, searchDepth, -beta, -alpha, other(side), newCastle, newEp, ply + 1, childKey, drawCtx, childHalfmove); score = -rFull[0]; childPv = rFull[2]; }
      } else if (!first && depth > 2 && alpha > -MATE_SCORE + 100) { const nwRes = negamax(b, searchDepth, -alpha - 1, -alpha, other(side), newCastle, newEp, ply + 1, childKey, drawCtx, childHalfmove); score = -nwRes[0]; childPv = nwRes[2];
        if (searchStopped) { unmakeMoveInPlace(b, moveState); return [0, null, []]; }
        const wasReduced = searchDepth < depth - 1 + extension; if (wasReduced) statsLmrReduced++; if (wasReduced && score > alpha) { statsLmrReSearch++;
          const r2 = negamax(b, depth - 1, -alpha - 1, -alpha, other(side), newCastle, newEp, ply + 1, childKey, drawCtx, childHalfmove); score = -r2[0]; childPv = r2[2]; }
        if (score > alpha && score < beta) { const r3 = negamax(b, depth - 1, -beta, -alpha, other(side), newCastle, newEp, ply + 1, childKey, drawCtx, childHalfmove); score = -r3[0]; childPv = r3[2]; } } else {
        const r1 = negamax(b, depth - 1, -beta, -alpha, other(side), newCastle, newEp, ply + 1, childKey, drawCtx, childHalfmove); score = -r1[0]; childPv = r1[2]; }
      unmakeMoveInPlace(b, moveState); if (searchStopped) return [0, null, []]; let tbBonus = 0; if (ply === 0 && progBefore) { const progAfter = computeProgressIndicators(m.boardAfter, side);
        tbBonus = tieBreakProgressBonus(progBefore, progAfter); }
      let strategyBias = 0; if (strategyMode === "winning") { if (pieceType === "Q" && isCapture && b[m.mv.r] && (b[m.mv.r][m.mv.c] || "").toUpperCase() === "Q") { strategyBias -= 180; }
        if (isCapture && !m.mv.enPassant && movingPieceVal >= 500 && captureVal <= 360) { strategyBias -= Math.min(100, (movingPieceVal - captureVal - 100) / 3); } } else if (strategyMode === "losing") {
        if (pieceType === "Q" && isCapture && b[m.mv.r] && (b[m.mv.r][m.mv.c] || "").toUpperCase() === "Q") { strategyBias -= 250; }
        if (isCapture && (b[m.mv.r][m.mv.c] === "P" || b[m.mv.r][m.mv.c] === "p")) { const capturedIsPassed = (side === "white") ? (m.mv.r >= 3) : (m.mv.r <= 4); if (capturedIsPassed) strategyBias += 60; } } else {
        const onBackRank = (side === "white" && m.fr === 7) || (side === "black" && m.fr === 0); if ((pieceType === "N" || pieceType === "B") && onBackRank && !isCapture) { strategyBias += 35; }
        if (pieceType === "R" && onBackRank && !isCapture && depth >= 4) { strategyBias -= 30; } }
      let adjScore = score + antiNeedless + posRepeatPenalty + tbBonus + strategyBias; if (!Number.isFinite(adjScore)) adjScore = score; if ((devRootCollector || rootPickCollector) && ply === 0) { let flag = "exact";
        if (score >= beta) flag = "lower"; else if (score <= origAlpha) flag = "upper"; const _rootEntry = { mv: liteMove(m), score: score, adjScore: adjScore, flag: flag, depth: depth, antiNeedless: antiNeedless || 0,
          posRepeat: posRepeatPenalty || 0, tbBonus: tbBonus || 0, strategyBias: strategyBias || 0, strategyMode: strategyMode, progressBefore: progBefore, }; if (devRootCollector) devRootCollector.push(_rootEntry);
        if (rootPickCollector) rootPickCollector.push(_rootEntry); }
      let updateBest = false; if (!Number.isFinite(bestAdjScore) || adjScore > bestAdjScore + 1e-6) { updateBest = true; } else if (Math.abs(adjScore - bestAdjScore) < 1e-6) { if (score > bestScore) updateBest = true; }
      if (updateBest) { bestScore = score; bestAdjScore = adjScore; bestMove = m; bestPv = [liteMove(m)].concat(childPv); }
      if (score > alpha) alpha = score; if (score >= beta) { if (isCapture) failHighCaptures++; else failHighQuiets++; }
      if (typeof window !== "undefined" && window.__AI_DEBUG && ply === 0) { console.log("  [root] mv=" + m.fr + "," + m.fc + "->" + m.mv.r + "," + m.mv.c + " score=" + score + " depth=" + depth + " alpha=" + alpha + " beta=" + beta); }
      if (alpha >= beta) { statsBetaCuts++; if (!m.mv.capture) { const hKey = historyKey(b[m.fr][m.fc].toUpperCase(), m.mv.r, m.mv.c); historyTable[hKey] = (historyTable[hKey] || 0) + depth * depth * 2; if (historyTable[hKey] > 16384) {
            for (const k in historyTable) { historyTable[k] >>= 1; } }
          if (ply >= 0 && ply < killerMoves.length) { addKiller(ply, m); } }
        if (searchedQuietMoves.length > 0) { const len = searchedQuietMoves.length; for (let idx = 0; idx < len; idx++) { const sqm = searchedQuietMoves[idx]; const posFactor = 1.0 + (idx / Math.max(1, len - 1)) * 0.8;
            const malusWeight = Math.floor(depth * depth * posFactor); const hKey = historyKey(sqm.piece, sqm.r, sqm.c); historyTable[hKey] = (historyTable[hKey] || 0) - malusWeight; statsHistMalus++;
            if (historyTable[hKey] < -16384) historyTable[hKey] = -16384; } }
        if (lastMoveKey) { counterMoves[lastMoveKey] = liteMove(m); }
        break; }
      if (!first && ply > 0 && depth >= 4 && !nodeInCheck
          && (failHighCaptures + failHighQuiets) >= 3
          && failHighCaptures >= 2) { statsBetaCuts++; if (searchedQuietMoves.length > 0) { const mw = depth * depth; for (const sqm of searchedQuietMoves) { const hKey = historyKey(sqm.piece, sqm.r, sqm.c);
            historyTable[hKey] = (historyTable[hKey] || 0) - mw; statsHistMalus++; } }
        if (lastMoveKey) counterMoves[lastMoveKey] = liteMove(m); break; }
      if (!first && score > origAlpha && !m.mv.capture && !m.mv.promote) { const hKey = historyKey(b[m.fr][m.fc].toUpperCase(), m.mv.r, m.mv.c); historyTable[hKey] = (historyTable[hKey] || 0) + depth; }
      if (!first && !m.mv.capture && !m.mv.promote && score <= alpha) { searchedQuietMoves.push({ piece: b[m.fr][m.fc].toUpperCase(), r: m.mv.r, c: m.mv.c }); }
      first = false; }
    if (!Number.isFinite(bestScore) || bestScore <= -INF + 1) { if (moves.length > 0 && !searchStopped) { if (!bestMove) bestMove = moves[0]; bestScore = Number.isFinite(staticEval) ? staticEval
          : ((side === "white") ? evalUltraFast(b, side) : -evalUltraFast(b, side)); if (!Number.isFinite(bestScore)) bestScore = 0; bestPv = [liteMove(bestMove)]; } else { bestScore = 0; } }
    const flag = bestScore <= origAlpha ? "upper" : (bestScore >= beta ? "lower" : "exact"); const storedStaticEval = (!nodeInCheck && depth <= 3) ? staticEval
      : (ttStaticEval !== null ? ttStaticEval : null); ttSet(hash, { depth, score: Number.isFinite(bestScore) ? bestScore : 0, flag, bestMove: liteMove(bestMove), age: ttAge, staticEval: storedStaticEval });
    if (typeof window !== "undefined" && window.__AI_DEBUG && (bestScore >= 999990 || bestScore <= -999990)) {
      console.log("  [negamax-odd] ply=" + ply + " depth=" + depth + " bestScore=" + bestScore + " alpha=" + alpha + " beta=" + beta + " origAlpha=" + origAlpha + " moves=" + moves.length); }
    return [bestScore, bestMove, bestPv]; }
  function isInsufficientMaterial(b) { const pieces = []; for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; const t = p.toUpperCase(); if (t === "K") continue;
        pieces.push({ type: t, color: isWhite(p) ? 'w' : 'b', r, c }); } }
    if (pieces.length === 0) return true; if (pieces.length === 1) { const t = pieces[0].type; if (t === "B" || t === "N") return true; }
    if (pieces.length === 2) { if (pieces[0].type === "B" && pieces[1].type === "B"
          && pieces[0].color !== pieces[1].color) { const sq0 = pieces[0].r + pieces[0].c; const sq1 = pieces[1].r + pieces[1].c; if (sq0 % 2 === sq1 % 2) return true; } }
    return false; }
  function iterativeDeepening(b, side, castleRights, epSq, maxDepth, timeLimitMs, drawCtx, opts) { const cfg = opts || {}; const MIN_SEARCH_MS = (typeof cfg.minSearchMs === "number" && cfg.minSearchMs >= 0) ? cfg.minSearchMs : 0;
    const effectiveTimeLimit = Math.max(timeLimitMs, MIN_SEARCH_MS); if (!cfg.preserveSearchState) { ttAge = (ttAge + 1) & 0x7FFFFFFF; historyTable = {}; counterMoves = {}; initKillers(maxDepth + 10); } else {
      if ((searchNodes & 0xFF) === 0) ttAge = (ttAge + 1) & 0x7FFFFFFF; }
    searchNodes = 0; searchStartTime = Date.now(); searchTimeLimit = effectiveTimeLimit; searchStopped = false; statsTtHits = 0; statsTtProbes = 0; statsNullCuts = 0; statsFutilCuts = 0; statsLmrReduced = 0; statsLmrReSearch = 0;
    statsRazored = 0; statsIid = 0; statsBetaCuts = 0; statsQuiescenceNodes = 0; statsSingular = 0; statsHistMalus = 0; pawnHashHits = 0; pawnHashMisses = 0; evalCacheHits = 0; evalCacheMisses = 0;
    const draw = drawCtx || { halfmoveClock: 0, positionHistory: [] }; let bestMove = null; let bestScore = 0; let finalDepth = 0; let aspirationDelta = 50; let pv = []; let prevScores = []; let prevBestMove = null; let bestMoveChanges = 0;
    let prevScore = 0; rootPickCollector = ((cfg.blunderRate > 0) || (cfg.evalNoise > 0)) ? [] : null; const rootHalfmove = draw.halfmoveClock || 0; function stopRequested() {
      try { return !!(typeof cfg.stopCheck === "function" && cfg.stopCheck()); } catch (_) { return false; } }
    for (let d = 1; d <= maxDepth; d++) { if (stopRequested()) { searchStopped = true; break; }
      const elapsed = Date.now() - searchStartTime; const minTimeElapsed = elapsed >= MIN_SEARCH_MS; let searchUnstable = false; if (d > 2 && bestMove && prevBestMove) { if (!moveEq(bestMove, prevBestMove)) { bestMoveChanges++;
          searchUnstable = true; } }
      if (d > 2 && bestScore < prevScore - 50) { searchUnstable = true; }
      const timeBudgetRatio = searchUnstable ? 0.8 : 0.6; if (d > 1 && minTimeElapsed && elapsed > searchTimeLimit * timeBudgetRatio && d > finalDepth + 1) break;
      if (d > 1 && minTimeElapsed && elapsed > 0 && elapsed * 3 > searchTimeLimit - elapsed) break; if (d > 3 && minTimeElapsed && bestScore > 300 && finalDepth >= 3 && !searchUnstable) break; let alpha = -INF, beta = INF;
      if (d >= 2 && Math.abs(bestScore) < MATE_SCORE - 100) { alpha = bestScore - aspirationDelta; beta = bestScore + aspirationDelta; }
      const rootHash = computeZobrist(b, side, castleRights, epSq); const rootTT = transTable.get(rootHash); let ttBestRoot = null; if (rootTT && rootTT.bestMove) { if (rootTT.flag !== "upper") ttBestRoot = rootTT.bestMove;
        else if (rootTT.depth >= d - 2) ttBestRoot = rootTT.bestMove; }
      if (cfg.onProgress) devRootCollector = []; let [score, move, newPv] = negamax(b, d, alpha, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); let failLow = false, failHigh = false; let aspirationRetries = 0;
      if (!searchStopped) { if (score <= alpha) { failLow = true; aspirationRetries++; alpha = -INF; if (cfg.onProgress) devRootCollector = [];
          [score, move, newPv] = negamax(b, d, alpha, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); if (!searchStopped && score >= beta) { beta = INF; aspirationRetries++; if (cfg.onProgress) devRootCollector = [];
            [score, move, newPv] = negamax(b, d, alpha, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); } } else if (score >= beta) { failHigh = true; aspirationRetries++; beta = INF; if (cfg.onProgress) devRootCollector = [];
          [score, move, newPv] = negamax(b, d, alpha, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); if (!searchStopped && score <= alpha) { alpha = -INF; aspirationRetries++; if (cfg.onProgress) devRootCollector = [];
            [score, move, newPv] = negamax(b, d, alpha, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); } } }
      if (!searchStopped && move) { prevBestMove = bestMove; prevScore = bestScore; bestMove = move; bestScore = score; finalDepth = d; pv = newPv || []; if (Math.abs(score) < MATE_SCORE - 100) { prevScores.push(score);
          if (prevScores.length > 4) prevScores.shift(); }
        if (typeof window !== "undefined" && window.__AI_DEBUG) { console.log("  [ideep] d=" + d + " score=" + score + " mv=" + (move ? (move.fr + "," + move.fc + "->" + move.mv.r + "," + move.mv.c) : "null") + " nodes=" + searchNodes); }
        if (cfg.onProgress) { const elapsedMs = Date.now() - searchStartTime; const nps = elapsedMs > 0 ? Math.floor(searchNodes / (elapsedMs / 1000)) : 0; try { cfg.onProgress({ depth: d, cfgDepth: maxDepth, score: bestScore,
              nodes: searchNodes, nps: nps, time: elapsedMs, pv: (pv || []).slice(), rootMoves: (devRootCollector || []).slice(), failLow: failLow, failHigh: failHigh, stats: { ttHits: statsTtHits, ttProbes: statsTtProbes,
                nullCuts: statsNullCuts, futilCuts: statsFutilCuts, lmrReduced: statsLmrReduced, lmrReSearch: statsLmrReSearch, razored: statsRazored, iid: statsIid, betaCuts: statsBetaCuts, qNodes: statsQuiescenceNodes,
                singular: statsSingular, histMalus: statsHistMalus, pawnHashHits: pawnHashHits, pawnHashMisses: pawnHashMisses, evalCacheHits: evalCacheHits, evalCacheMisses: evalCacheMisses, bestMoveChanges: bestMoveChanges,
                aspirationRetries: aspirationRetries || 0, aspirationDelta: aspirationDelta, multiCutStats: statsBetaCuts } }); } catch(_) {} } }
      if (searchStopped) break; if (Math.abs(score) > MATE_SCORE - 100 && minTimeElapsed) { finalDepth = d; break; }
      if (minTimeElapsed && prevScores.length >= 3 && !searchUnstable) { const range = Math.max(...prevScores.slice(-3)) - Math.min(...prevScores.slice(-3)); if (range < 10 && d >= 4) break; }
      if (failLow || failHigh) { aspirationDelta = Math.min(400, aspirationDelta + 50 * (1 + aspirationRetries)); } else { let shrink = 0.7; if (prevScores.length >= 3) { const tail = prevScores.slice(-3);
          const rng = Math.max(...tail) - Math.min(...tail); if (rng < 10) shrink = 0.55; else if (rng < 25) shrink = 0.62; }
        aspirationDelta = Math.max(20, Math.floor(aspirationDelta * shrink)); } }
    let extraDepth = maxDepth + 1; while (!searchStopped && !stopRequested() && (Date.now() - searchStartTime) < MIN_SEARCH_MS && extraDepth <= maxDepth) { let alpha = -INF, beta = INF; if (Math.abs(bestScore) < MATE_SCORE - 100) {
        alpha = bestScore - aspirationDelta; beta = bestScore + aspirationDelta; }
      if (cfg.onProgress) devRootCollector = []; let [score, move, newPv] = negamax(b, extraDepth, alpha, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); if (!searchStopped) { if (score <= alpha) {
          if (cfg.onProgress) devRootCollector = []; [score, move, newPv] = negamax(b, extraDepth, -INF, beta, side, castleRights, epSq, 0, null, draw, rootHalfmove); } else if (score >= beta) { if (cfg.onProgress) devRootCollector = [];
          [score, move, newPv] = negamax(b, extraDepth, alpha, INF, side, castleRights, epSq, 0, null, draw, rootHalfmove); } }
      if (!searchStopped && move) { bestMove = move; bestScore = score; finalDepth = extraDepth; pv = newPv || []; if (cfg.onProgress) { const exMs = Date.now() - searchStartTime;
          const exNps = exMs > 0 ? Math.floor(searchNodes / (exMs / 1000)) : 0; try { cfg.onProgress({ depth: extraDepth, cfgDepth: maxDepth, score: bestScore, nodes: searchNodes, nps: exNps, time: exMs, pv: (pv || []).slice(),
              rootMoves: (devRootCollector || []).slice(), failLow: false, failHigh: false, stats: { ttHits: statsTtHits, ttProbes: statsTtProbes, nullCuts: statsNullCuts, futilCuts: statsFutilCuts,
                lmrReduced: statsLmrReduced, lmrReSearch: statsLmrReSearch, razored: statsRazored, iid: statsIid, betaCuts: statsBetaCuts, qNodes: statsQuiescenceNodes, singular: statsSingular, histMalus: statsHistMalus,
                pawnHashHits: pawnHashHits, pawnHashMisses: pawnHashMisses, evalCacheHits: evalCacheHits, evalCacheMisses: evalCacheMisses, bestMoveChanges: bestMoveChanges, aspirationRetries: aspirationRetries || 0,
                aspirationDelta: aspirationDelta, multiCutStats: statsBetaCuts } }); } catch(_) {} } }
      extraDepth++; }
    if (rootPickCollector && rootPickCollector.length >= 2) { const _noise = (typeof cfg.evalNoise === "number" && cfg.evalNoise > 0) ? cfg.evalNoise : 0;
      const _topN = (typeof cfg.pickTopN === "number" && cfg.pickTopN > 1) ? cfg.pickTopN : 2; const _blunder = (typeof cfg.blunderRate === "number" && cfg.blunderRate > 0) ? cfg.blunderRate : 0; const _byMv = new Map();
      for (const _c of rootPickCollector) { const _base = (_c.adjScore !== undefined) ? _c.adjScore : _c.score; const _pick = _base + (_noise > 0 ? (Math.random() * 2 - 1) * _noise : 0);
        _byMv.set(_c.mv, { mv: _c.mv, base: _base, pick: _pick }); }
      const _ranked = Array.from(_byMv.values()).sort((x, y) => y.pick - x.pick); let _chosen = _ranked[0]; if (_blunder > 0 && Math.random() < _blunder) { const _pool = _ranked.slice(1, Math.max(2, _topN + 1))
          .filter(c => Math.abs(c.base - _ranked[0].base) <= Math.max(120, _noise * 2)); if (_pool.length > 0) _chosen = _pool[Math.floor(Math.random() * _pool.length)]; }
      if (_chosen && _chosen.mv && bestMove) { const _legal = genAllLegalMoves(b, side, castleRights, epSq) || []; for (const _lm of _legal) { const _mc = FILES[_lm.fc] + RANKS[_lm.fr] + FILES[_lm.mv.c] + RANKS[_lm.mv.r];
          if (_mc === _chosen.mv) { bestMove = _lm; pv = [_chosen.mv].concat(pv.slice(1)); break; } } } }
    if (devRootCollector && devRootCollector.length >= 2) { const cands = devRootCollector.slice().sort((x, y) => (y.adjScore !== undefined ? y.adjScore : y.score)
        - (x.adjScore !== undefined ? x.adjScore : x.score)); const a = cands[0], b1 = cands[1]; const aScore = (a.adjScore !== undefined) ? a.adjScore : a.score; const bScore = (b1.adjScore !== undefined) ? b1.adjScore : b1.score;
      const gap = Math.abs(aScore - bScore); if (gap < 30 && Math.abs(bestScore) < 2000 && Math.abs(bestScore) < MATE_SCORE - 100) { if (Math.random() < 0.3) { const legalMoves = genAllLegalMoves(b, side, castleRights, epSq) || [];
          for (const lm of legalMoves) { const mc = FILES[lm.fc] + RANKS[lm.fr] + FILES[lm.mv.c] + RANKS[lm.mv.r]; const bCoord = b1.mv; if (mc === bCoord) { bestMove = lm; const newPvHead = b1.mv; const tail = pv.slice(1);
              pv = [newPvHead].concat(tail); break; } } } } }
    devRootCollector = null; rootPickCollector = null; searchStopped = false; const elapsedMs = Date.now() - searchStartTime; const nps = elapsedMs > 0 ? Math.round(searchNodes * 1000 / elapsedMs) : 0;
    return { bestMove, bestScore, depth: finalDepth, nodes: searchNodes, time: elapsedMs, pv, nps }; }
  const OPENING_BOOK = { "": ["e2e4", "d2d4", "g1f3", "c2c4"], "e2e4": ["e7e5", "c7c5", "e7e6", "c7c6", "d7d5", "g8f6", "d7d6"], "e2e4 e7e5": ["g1f3", "f1c4", "f2f4", "b1c3", "d2d4"], "e2e4 e7e5 g1f3": ["b8c6", "g8f6", "d7d6", "f8c5"],
    "e2e4 e7e5 g1f3 b8c6": ["f1c4", "f1b5", "d2d4", "b1c3"], "e2e4 e7e5 g1f3 b8c6 f1c4": ["g8f6", "f8c5", "d7d6"], "e2e4 e7e5 g1f3 b8c6 f1b5": ["a7a6", "g8f6", "d7d6"], "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4": ["g8f6", "d7d6"],
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6": ["a7a6", "g8f6"], "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6": ["e1g1", "b1c3"], "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1": ["f8e7", "b7b5"],
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7": ["f1e1", "b1c3", "c2c3"], "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6": ["e1g1", "d2d3", "b1c3"], "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1": ["f8e7", "f1e1", "d2d3"],
    "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f8e7": ["f1e1", "b1c3"], "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5": ["b1c3", "d2d4", "c2c3"], "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3": ["f8c5", "e7e6"],
    "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5": ["c2c3", "b1c3", "d2d4"], "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3": ["g8f6", "e7e6", "d7d6"], "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d4": ["e5d4", "g1f3"], "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b1c3": ["g8f6", "e7e6"],
    "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b1c3 g8f6 d2d3": ["e7e6", "c7c6", "d7d6"], "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b1c3 g8f6 d2d3 e7e6": ["e1g1", "c2c3"], "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8e7": ["e1g1", "c2c3"],
    "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6": ["d2d4", "d2d3", "g1g5"], "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d4": ["e5d4", "f6e4"], "e2e4 e7e5 g1f3 b8c6 d2d4": ["e5d4", "f8c5", "g8f6"], "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4": ["c2c3", "g1f3", "b1c3"],
    "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 c2c3": ["d4c3", "b1c3", "f8c5"], "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 c2c3 d4c3 b1c3": ["g8f6", "f8c5"], "e2e4 e7e5 g1f3 b8c6 d2d4 f8c5": ["c2c3", "b1c3"], "e2e4 e7e5 g1f3 b8c6 d2d4 f8c5 c2c3": ["g8f6", "e7e6"],
    "e2e4 e7e5 g1f3 b8c6 d2d4 g8f6": ["d4e5", "b1c3", "g1f3"], "e2e4 e7e5 g1f3 b8c6 d2d4 g8f6 d4e5": ["b8d7", "g1f3", "f6e4"], "e2e4 e7e5 g1f3 b8c6 d2d4 g8f6 d4e5 b8d7": ["g1f3", "b1c3"],
    "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 g1f3": ["d4c3", "b1c3"], "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 g1f3 d4c3 b1c3": ["f8c5", "e7e6"], "e2e4 e7e5 b1c3": ["g8f6", "b8c6", "f8c5"], "e2e4 e7e5 b1c3 g8f6": ["f2f4", "g1f3", "f1c4"],
    "e2e4 e7e5 b1c3 g8f6 f2f4": ["e5f4", "d7d6"], "e2e4 e7e5 b1c3 f8c5": ["g1f3", "f2f4"], "e2e4 e7e5 g1f3 g8f6": ["f3e5", "f1c4", "d2d4"], "e2e4 e7e5 g1f3 g8f6 f3e5": ["d7d6", "f6d5"], "e2e4 e7e5 g1f3 g8f6 f3e5 d7d6": ["f3f3", "f3d3"],
    "e2e4 e7e5 g1f3 g8f6 f1c4": ["f6e4", "c7c6"], "e2e4 e7e5 d2d4": ["e5d4", "f8c5"], "e2e4 e7e5 d2d4 e5d4": ["d1d4", "g1f3", "c2c3"], "e2e4 e7e5 d2d4 e5d4 d1d4": ["g8f6", "b8c6"], "e2e4 e7e5 d2d4 e5d4 d1d4 b8c6": ["d4d3", "d4e3"],
    "e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3": ["f8b4", "g8f6"], "e2e4 e7e5 f2f4": ["e5f4", "f8c5", "d7d5"], "e2e4 e7e5 f2f4 e5f4": ["e4e5", "g1f3", "f1c4"], "e2e4 e7e5 f2f4 e5f4 g1f3": ["g8f6", "f8e7"],
    "e2e4 e7e5 f2f4 f8c5": ["g1f3", "f1c4", "c2c3"], "e2e4 e7e5 g1f3 d7d6": ["d2d4", "f1c4", "b1c3"], "e2e4 e7e5 g1f3 d7d6 d2d4": ["e5d4", "f8e7"], "e2e4 e7e5 g1f3 d7d6 d2d4 e5d4": ["g1d4", "d1d4"],
    "e2e4 e7e5 g1f3 d7d6 d2d4 f8e7": ["f1d3", "f1e2"], "e2e4 e7e5 g1f3 b8c6 b1c3": ["g8f6", "f8c5"], "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6": ["f1b5", "f1c4", "d2d4"], "e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5": ["b7b5", "a7a6", "f6d5"],
    "e2e4 e7e5 g1f3 b8c6 b1c3 f8c5": ["f1c4", "g1g5", "d2d4"], "e2e4 c7c5": ["g1f3", "b1c3", "d2d4", "c2c3"], "e2e4 c7c5 g1f3": ["d7d6", "e7e6", "b8c6", "g7g6"], "e2e4 c7c5 b1c3": ["b8c6", "d7d6", "g7g6", "g8f6"],
    "e2e4 c7c5 b1c3 b8c6": ["g1f3", "g2g3"], "e2e4 c7c5 b1c3 b8c6 g1f3": ["d7d6", "g7g6"], "e2e4 c7c5 g1f3 d7d6 d2d4": ["c5d4", "g7g6", "e7e6"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4": ["g1d4", "g1f3"],
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6": ["b1c3", "f1e2"], "e2e4 c7c5 g1f3 b8c6 d2d4": ["c5d4", "g8f6"], "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4": ["g1d4", "g1f3"], "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 g1d4 g8f6": ["b1c3", "f1e2"],
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a5": ["f1e2", "g1f3", "a2a4"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 g7g6": ["f1e2", "f1c4", "g1f3"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 g7g6 f1e2": ["f8g7", "e1g1"],
    "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 g1d4 g8f6 b1c3 e7e5": ["g1b5", "g1f6", "g1c2"], "e2e4 c7c5 c2c3": ["g8f6", "d7d5", "e7e6"], "e2e4 c7c5 c2c3 g8f6": ["e4e5", "d2d4"], "e2e4 c7c5 c2c3 d7d5": ["e4d5", "d2d4"],
    "e2e4 c7c5 f2f4": ["d7d6", "g8f6", "e7e6"], "e2e4 c7c5 f2f4 d7d6 g1f3": ["g8f6", "g7g6"], "e2e4 e7e6": ["d2d4", "d2d3", "b1c3"], "e2e4 e7e6 d2d4": ["d7d5", "g8f6"], "e2e4 e7e6 d2d4 d7d5": ["b1c3", "e4d5", "e4e5"],
    "e2e4 e7e6 d2d4 d7d5 b1c3": ["g8f6", "b8c6", "f8b4"], "e2e4 e7e6 d2d4 d7d5 b1c3 f8b4": ["f1d2", "e4e5", "a2a3"], "e2e4 e7e6 d2d4 d7d5 e4e5": ["f8e7", "c7c5"], "e2e4 e7e6 d2d4 d7d5 e4d5": ["e6d5", "g8f6"],
    "e2e4 e7e6 d2d4 d7d5 e4e5 c7c5": ["b1c3", "g1f3"], "e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 b1c3": ["b8c6", "g8f6"], "e2e4 c7c6": ["d2d4", "b1c3", "g1f3", "c2c4"], "e2e4 c7c6 d2d4": ["d7d5", "c7c5"],
    "e2e4 c7c6 d2d4 d7d5": ["b1c3", "e4d5", "e4e5"], "e2e4 c7c6 d2d4 d7d5 e4e5": ["f8e7", "c6c5"], "e2e4 c7c6 d2d4 d7d5 e4e5 f8e7": ["f1d3", "g1f3"], "e2e4 c7c6 d2d4 d7d5 b1c3": ["d5e4", "g8f6"],
    "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4": ["c3e4", "f1c4"], "e2e4 c7c6 d2d4 d7d5 e4d5": ["c6d5", "g8f6"], "e2e4 c7c6 d2d4 d7d5 e4d5 c6d5": ["c1g5", "b1c3"], "e2e4 d7d6": ["d2d4", "b1c3"], "e2e4 d7d6 d2d4": ["g8f6", "e7e5"],
    "e2e4 d7d6 d2d4 g8f6": ["b1c3", "g1f3", "f2f4"], "e2e4 d7d6 d2d4 g8f6 b1c3": ["g7g6", "e7e5"], "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6": ["f1e2", "g1f3", "f1d3"], "e2e4 d7d6 d2d4 g8f6 b1c3 g7g6 f1e2": ["f8g7", "e8g8"],
    "e2e4 g7g6": ["d2d4", "b1c3"], "e2e4 g7g6 d2d4": ["f8g7", "d7d6"], "e2e4 g7g6 d2d4 f8g7": ["b1c3", "g1f3", "c2c4"], "e2e4 g8f6": ["e4e5", "d2d4", "b1c3"], "e2e4 g8f6 e4e5": ["f6d5", "d7d6", "f6g8"],
    "e2e4 g8f6 e4e5 f6d5": ["d2d4", "c2c4"], "e2e4 g8f6 e4e5 f6d5 d2d4": ["d7d6", "f6b6"], "e2e4 g8f6 e4e5 f6d5 d2d4 d7d6": ["c2c4", "g1f3"], "e2e4 d7d5": ["e4d5", "d2d4"], "e2e4 d7d5 e4d5": ["d8d5", "g8f6"],
    "e2e4 d7d5 e4d5 d8d5": ["b1c3", "g1f3"], "e2e4 d7d5 e4d5 d8d5 b1c3": ["d5a5", "d5d8", "d5h5"], "e2e4 d7d5 e4d5 g8f6": ["b1c3", "f1c4"], "e2e4 d7d5 e4d5 g8f6 b1c3": ["g7g6", "e7e6"], "d2d4": ["d7d5", "g8f6", "e7e6", "f7f5", "c7c5"],
    "d2d4 d7d5": ["c2c4", "g1f3", "b1c3"], "d2d4 d7d5 c2c4": ["e7e6", "d5c4", "c7c6", "d7d5"], "d2d4 d7d5 c2c4 e7e6": ["b1c3", "g1f3"], "d2d4 d7d5 c2c4 e7e6 b1c3": ["g8f6", "f8b4"], "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6": ["g1f3", "c1g5"],
    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5": ["f8e7", "c7c5"], "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e1f3 b8c6": ["g5f6", "f1d3"], "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e1f3 h7h6": ["c4d5", "h2h4"],
    "d2d4 d7d5 c2c4 d5c4": ["g1f3", "e4e3"], "d2d4 d7d5 c2c4 d5c4 g1f3": ["g8f6", "b8c6", "a7a6"], "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6": ["e4e3", "f1c4"], "d2d4 d7d5 c2c4 c7c6": ["g1f3", "b1c3", "e4e3"],
    "d2d4 d7d5 c2c4 c7c6 b1c3": ["g8f6", "e7e6"], "d2d4 d7d5 c2c4 c7c6 b1c3 g8f6": ["e4e3", "g1f3"], "d2d4 d7d5 c2c4 c7c6 b1c3 g8f6 e4e3": ["f8d6", "e7e6"], "d2d4 d7d5 c2c4 c7c6 b1c3 g8f6 g1f3 e7e6": ["e4e3", "f1d3"],
    "d2d4 d7d5 c2c4 c7c6 b1c3 g8f6 g1f3 e7e6 e4e3 f8d3": ["d7d6", "e6d5"], "d2d4 g8f6 c2c4 e7e6 b1c3": ["f8b4", "b8c6", "d7d5"], "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4": ["g1f3", "e2e4", "f1d2", "a2a3"],
    "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 g1f3": ["b8c6", "e8g8", "d7d5"], "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 g1f3 e8g8": ["a2a3", "e2e4", "f1g5"], "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 g1f3 e8g8 a2a3": ["f4e8", "f8e7"],
    "d2d4 g8f6 c2c4 e7e6 g1f3": ["b7b6", "d7d5", "f8e7"], "d2d4 g8f6 c2c4 e7e6 g1f3 b7b6": ["g2g3", "e2e4", "f1g2"], "d2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3": ["f8e7", "f8a6"], "d2d4 g8f6 c2c4 g7g6": ["b1c3", "g1f3", "e2e4"],
    "d2d4 g8f6 c2c4 g7g6 b1c3": ["f8g7", "d7d5", "b8c6"], "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7": ["e2e4", "g1f3"], "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4": ["d7d6", "e8g8"], "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8": ["f1e2", "f1d3"],
    "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5": ["c4d5", "e2e4", "g1f3"], "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5": ["f6d5", "g8f6"], "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5": ["e2e4", "g1f3"],
    "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4": ["b8c6", "f6b4"], "d2d4 g8f6 c2c4 e7e6 g2g3": ["d7d5", "f8e7", "c7c5"], "d2d4 g8f6 c2c4 e7e6 g2g3 d7d5": ["f1g2", "g1f3"], "d2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2": ["f8e7", "e8g8"],
    "d2d4 g8f6 g1f3 e7e6": ["f1f4", "c1f4", "e2e3"], "d2d4 g8f6 g1f3 e7e6 c1f4": ["c7c5", "d7d5", "f8e7"], "d2d4 d7d5 g1f3 g8f6 c1f4": ["e7e6", "c7c5", "f8e7"], "d2d4 d7d5 g1f3 g8f6 c1f4 e7e6": ["e2e3", "f1d3"],
    "d2d4 g8f6 c1g5": ["e7e6", "c7c5", "d7d5"], "d2d4 g8f6 c1g5 e7e6": ["e4e3", "b1d2", "g1f3"], "d2d4 g8f6 c1g5 c7c5": ["d4d5", "d4c5"], "g1f3": ["d7d5", "g8f6", "c7c5", "e7e6"], "g1f3 d7d5": ["d2d4", "g2g3", "c2c4"],
    "g1f3 d7d5 c2c4": ["e7e6", "d5c4", "c7c6"], "g1f3 d7d5 g2g3": ["c7c5", "e7e6", "g8f6"], "g1f3 g8f6": ["d2d4", "c2c4", "g2g3"], "g1f3 c7c5": ["d2d4", "c2c4", "g2g3"], "g1f3 d7d5 g2g3 g8f6": ["f1g2", "e2e3"],
    "g1f3 d7d5 g2g3 g8f6 f1g2": ["c7c5", "e7e6"], "c2c4": ["e7e5", "g8f6", "c7c5", "d7d5", "e7e6"], "c2c4 e7e5": ["b1c3", "g1f3", "e2e3"], "c2c4 e7e5 b1c3": ["g8f6", "d7d5", "b8c6"], "c2c4 e7e5 b1c3 g8f6": ["g1f3", "e2e3"],
    "c2c4 e7e5 b1c3 g8f6 g1f3": ["d7d5", "f8b4"], "c2c4 c7c5": ["b1c3", "g1f3"], "c2c4 c7c5 b1c3": ["g8f6", "b8c6"], "c2c4 c7c5 b1c3 g8f6": ["g1f3", "e2e3"], "c2c4 c7c5 b1c3 g8f6 g1f3": ["b8c6", "e7e6"],
    "c2c4 e7e5 b1c3 g8f6 g1f3 d7d5": ["c4d5", "d2d4"], "c2c4 e7e5 g1f3 b8c6 d2d4": ["e5d4", "e5e4"], "c2c4 e7e5 g1f3 b8c6 d2d4 e5d4": ["g1d4", "d1d4"], "c2c4 d7d5": ["d2d4", "g1f3", "b1c3"], "c2c4 d7d5 g1f3 g8f6": ["b1c3", "e2e3"],
    "c2c4 d7d5 d2d5 g8f6": ["b1c3", "g1f3", "e2e3"], "c2c4 d7d5 d2d5 g8f6 b1c3": ["c7c5", "e7e6"], "f2f4": ["d7d5", "g8f6", "c7c5", "e7e6"], "f2f4 d7d5": ["g1f3", "b1c3", "e2e3"], "f2f4 g8f6": ["g1f3", "b1c3", "e2e3"],
    "f2f4 d7d5 g1f3": ["c7c5", "g8f6", "e7e6"], "f2f4 e7e5": ["e4e5", "f4e5"], "b1c3": ["e7e5", "d7d5", "g8f6", "c7c5"], "b1c3 e7e5": ["g1f3", "c2c4"], "b1c3 d7d5": ["e2e4", "d2d4"], "b1c3 g8f6": ["e2e4", "d2d4", "g1f3"],
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6": ["g2g3", "f1e2", "f1g2"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 g2g3": ["b8c6", "g7g6"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 g2g3 g7g6": ["f1g2", "f1e2"],
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 g2g3 g7g6 f1g2": ["f8g7", "b8c6"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 f1e2": ["e7e5", "b8c6"],
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 f1e2 e7e5": ["d4b5", "d4f5"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 f3b5": ["e7e5", "b8c6"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 f3b5 e7e5": ["d4f5", "d4b5"],
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 b8c6": ["f1c4", "f1e2", "f1b5"], "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6": ["e4e5", "e4d5"], "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5": ["f6d7", "f6e4"],
    "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 e4e5 f6d7": ["f1d3", "g1f3"], "e2e4 e7e6 d2d4 d7d5 b1c3 d5e4": ["c3e4", "g1f3"], "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4": ["g8f6", "b8d7", "d7d5"], "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6": ["e4f6", "f1d3"],
    "e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4f6": ["e7e6", "d8f6"], "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3": ["e7e6", "c7c6"], "d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6": ["f1c4", "a2a4"],
    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 f1g5": ["f8e7", "c7c6", "d5c4"], "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 f1g5 f8e7": ["e2e3", "g1f3"], "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 f1g5 f8e7 e2e3": ["e7e7", "c7c6", "b8d7"],
    "d2d4 d7d5 c2c4 c7c6 g1f3": ["g8f6", "e7e6"], "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6": ["b1c3", "e2e3", "f1d3"], "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3": ["e7e6", "d5c4"], "d2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 e7e6": ["e2e3", "f1d3"],
    "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3": ["e7e7", "b8c6", "d5d5"], "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 b8c6": ["f1d3", "g1f3", "a2a3"], "d2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 b8c6 f1d3": ["e7e7", "c8e8", "d5c4"],
    "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6": ["g1f3", "f1e2", "f1d3"], "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3": ["e7e5", "b8c6", "b8a6"], "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e7e5": ["d4e5", "f1e2", "d1c2"],
    "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e7e5 d4e5": ["d6e5", "f6e4"], "d2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 b8c6": ["f1c4", "g1f3"], "d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3": ["f8e7", "c7c6", "d5c4"],
    "d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3 f8e7": ["f1g2", "e1g1"], "d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 g2g3 f8e7 f1g2": ["e1g1", "b1c3"], "d2d4 d7d5 b1f3 g8f6 f1f4": ["e7e6", "c7c5", "c8f5"], "d2d4 d7d5 b1f3 g8f6 f1f4 e7e6": ["e2e3", "c1f4"],
    "d2d4 d7d5 b1f3 g8f6 f1f4 e7e6 e2e3": ["f8d6", "c8d7"], "c2c4 c7c5 b1c3 b8c6": ["g1f3", "g2g3", "e2e3"], "c2c4 c7c5 b1c3 b8c6 g1f3": ["g8f6", "e7e6"], "g1f3 d7d5 c2c4 d5c4": ["g1g2", "b1a3", "e2e3"],
    "g1f3 d7d5 c2c4 d5c4 g1g2": ["b8c6", "e7e6"], "e2e4 e7e5 g1f3 d7d6 f1c4 c8g4 b1c3 g7g6": ["f3e5"], "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 g1d4 g8f6 b1c3 a7a6 f3b5 e7e5 d4f5": ["c7c6", "d8f6"], "e2e4 e7e6 d2d4 d7d5 b1d2": ["g8f6", "c5c4"],
    "e2e4 c7c5 g1f3 b8c6 b1c3": ["g8f6", "e7e5", "d7d6"], "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 b1c3": ["e7e7", "c8b7", "f6d7"], "e2e4 e7e6 d2d4 d7d5 e4e5 c8d7": ["f1d3", "g1f3"],
    "e2e4 e7e6 d2d4 d7d5 e4e5 c8d7 f1d3": ["c7c5", "e7e7"], "e2e4 c7c6 d2d4 d7d5 e4e5 c8f5": ["f1d3", "g1f3"], "e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 f1d3": ["f5d3", "d5d3"], "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4": ["b8c6", "d8d4", "g8f6"],
    "e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6": ["b1c3", "f1e2"], "e2e4 c7c5 g1f3 b8c6 f1b5": ["g8f6", "e7e5", "a7a6"], "e2e4 c7c5 g1f3 b8c6 f1b5 g8f6": ["e1g1", "b5c6", "f1e1"],
    "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f8e7 f1e1 e7e7": ["e1e1", "b1c3"], "e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f8e7 f1e1 e7e7 e1e1": ["e7e8", "c8e6"], "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 b1c3 f8b4": ["d4c6", "f1e2"],
    "e2e4 g7g6 d2d4 f8g7 b1c3 d7d6": ["f1e2", "g1f3", "c2c3"], "e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 f1e2": ["b8c6", "g8f6"], "e2e4 g7g6 d2d4 f8g7 b1c3 d7d6 f1e2 b8c6": ["g1f3", "e2e4"], "e2e4 g8f6 e2e5 f6d5 d2d4 d5b6": ["f1c4", "g1f3", "c2c4"],
    "e2e4 g8f6 e2e5 f6d5 d2d4 d5b6 f1c4": ["e7e6", "d7d6"], "e2e4 g8f6 e2e5 f6d5 d2d4 d5b6 f1c4 e7e6": ["g1f3", "f1d3"], "e2e4 d7d5 e4d5 d8d5 b1c3 d5d6": ["d2d4", "g1f3"], }; const ENDGAME_KNOWLEDGE = {
    "KQvK": { winFor: "extra", bonus: 0, desc: "后杀王必胜，驱赶王到边角" }, "KRvK": { winFor: "extra", bonus: 0, desc: "车杀王必胜，三角形法则" }, "KPvK": { winFor: "auto", bonus: 0, desc: "兵升变取决于王的支持" },
    "KBBvK": { winFor: "extra", bonus: 0, desc: "双象杀王必胜，驱赶到角" }, "KBNvK": { winFor: "extra", bonus: 0, desc: "象马杀王必胜，需精确走法" }, "KNNvK": { winFor: "none", bonus: 0, desc: "双马无法将杀，和棋" }, "KRvKP": { winFor: "extra", bonus: 0, desc: "车对兵通常必胜" },
    "KRvKR": { winFor: "none", bonus: 0, desc: "车对车通常和棋" }, }; const MIDDLEGAME_PATTERNS = { battery: { bonus: 18, desc: "电池：同线重子+轻子瞄准目标" }, discoveredAttack: { bonus: 22, desc: "闪击威胁" }, doubleAttack: { bonus: 25, desc: "双攻：一子攻两处" },
    overload: { bonus: 15, desc: "过载防守" }, decoy: { bonus: 10, desc: "诱饵战术" }, xray: { bonus: 8, desc: "X射线（穿透）控制" }, zugzwang: { bonus: 12, desc: "楚茨旺克：对方无好棋" }, }; const OPENING_WEIGHTS = { "e2e4": 5, "d2d4": 5, "g1f3": 4, "c2c4": 4,
    "c7c5": 5, "e7e5": 4, "e7e6": 4, "c7c6": 3, "d7d5": 3, "g8f6": 3, "d7d6": 2, "g7g6": 2, "d7d5": 5, "g8f6": 5, "c7c5": 4, "e7e6": 4, "f8g7": 2, "f1b5": 5, "f1c4": 4, "g1f3": 5, "d2d4": 4, "b1c3": 3, "f2f4": 2, "c2c3": 4, "e1g1": 5,
    "e1c1": 3, "f1e1": 5, "b1c3": 4, "d7d6": 3, "g8f6": 5, "a7a6": 5, "b7b5": 4, "f8e7": 5, "f8c5": 4, "d2d4": 5, "c5d4": 5, "g1d4": 5, "g8f6": 5, "b1c3": 5, "a7a6": 4, "d7d6": 4, "g7g6": 3, "e7e6": 4, "b8c6": 3, "f3b5": 3, "f1e2": 3,
    "g2g3": 3, "f1g2": 3, "d7d5": 4, "e4e5": 3, "b1c3": 3, "c8d7": 2, "f1d3": 3, "g1f3": 4, "c7c5": 3, "c8f5": 3, "c2c4": 5, "g8f6": 5, "g1f3": 5, "e7e6": 4, "b1c3": 4, "c8b4": 4, "f1g2": 3, "g2g3": 3, "f1e3": 2, "d7d5": 4, "c7c5": 3,
    "c7c5": 4, "b8c6": 3, "g1f3": 4, "g2g3": 3, "f1f4": 2, "f3e5": 5, "f3f5": 4, "e5f4": 2, "g7g5": 1, "d4e5": 3, "d4c5": 3, "c6d5": 3, "c5d4": 4, "d6e5": 3, }; const OPENING_HEAT = (function buildOpeningHeat() {
    const LS_KEY = "chess.openingHeat.v1"; const VERSION = 1; let cache = null; function ensure() { if (cache) return cache; try { const raw = (typeof localStorage !== "undefined") ? localStorage.getItem(LS_KEY) : null; if (raw) {
          const obj = JSON.parse(raw); if (obj && obj.v === VERSION && obj.data) { cache = obj.data; return cache; } } } catch (_) {  }
      cache = {}; return cache; }
    function save() { try { if (typeof localStorage !== "undefined") { localStorage.setItem(LS_KEY, JSON.stringify({ v: VERSION, data: cache || {} })); } } catch (_) {  } }
    function keyFor(moveHistory) { if (!moveHistory || moveHistory.length === 0) return ""; return moveHistory.map(h => { if (typeof h === "string") return h; return (FILES[h.from ? h.from.c : h.fc] + RANKS[h.from ? h.from.r : h.fr]
              + FILES[h.to ? h.to.c : h.mv.c] + RANKS[h.to ? h.to.r : h.mv.r]); }).join(" "); }
    function coordOf(move) { if (!move) return ""; if (typeof move === "string") return move; return (FILES[move.fc !== undefined ? move.fc : move.from.c]
            + RANKS[move.fr !== undefined ? move.fr : move.from.r]
            + FILES[move.mv ? move.mv.c : move.to.c]
            + RANKS[move.mv ? move.mv.r : move.to.r]); }
    function recordMove(bookKey, moveCoord, outcomeSide, evalAfter) { const h = ensure(); if (!h[bookKey]) h[bookKey] = {};
      const slot = h[bookKey][moveCoord] || { count: 0, winCount: 0, lossCount: 0, drawCount: 0, scoreSum: 0, scoreCount: 0 }; slot.count += 1; slot.scoreSum += (typeof evalAfter === "number" ? evalAfter : 0); slot.scoreCount += 1;
      if (outcomeSide === "white" || outcomeSide === "black") { }
      h[bookKey][moveCoord] = slot; return slot; }
    function recordGameResult(moveHistory, finalResult, finalEval) { const h = ensure(); for (let i = 0; i < (moveHistory || []).length; i++) { const prefix = moveHistory.slice(0, i); const move = moveHistory[i]; if (!move) continue;
        const bookKey = keyFor(prefix); const moveCoord = coordOf(move); if (!bookKey && bookKey !== "") continue; const side = (i & 1) === 0 ? "white" : "black"; let result;
        if (finalResult === "1-0") result = (side === "white") ? "win" : "loss"; else if (finalResult === "0-1") result = (side === "black") ? "win" : "loss"; else if (finalResult === "1/2-1/2") result = "draw"; else continue;
        if (!h[bookKey]) h[bookKey] = {}; const slot = h[bookKey][moveCoord] || { count: 0, winCount: 0, lossCount: 0, drawCount: 0, scoreSum: 0, scoreCount: 0 }; slot.count += 1; if (result === "win") slot.winCount += 1;
        else if (result === "loss") slot.lossCount += 1; else slot.drawCount += 1; slot.scoreSum += (typeof finalEval === "number" ? finalEval : 0); slot.scoreCount += 1; h[bookKey][moveCoord] = slot; }
      save(); }
    function heatBias(bookKey, moveCoord, side) { const h = ensure(); const node = h[bookKey] && h[bookKey][moveCoord]; if (!node || !node.count) return 0; const n = node.count;
      const win = (node.winCount || 0), loss = (node.lossCount || 0), draw = (node.drawCount || 0); const scoreAvg = node.scoreCount ? (node.scoreSum / node.scoreCount) : 0; const sign = side === "white" ? 1 : -1;
      const winRate = (win + 0.5 * draw + 1) / (n + 2); const scoreTerm = Math.tanh((scoreAvg * sign) / 200); const conf = 1 - Math.exp(-n / 8); const raw = conf * (0.8 + winRate * 2.2 + scoreTerm * 0.8); return raw; }
    function prune(minCount = 1, maxKeys = 800) { const h = ensure(); const keys = Object.keys(h); for (const k of keys) { const moves = h[k] || {}; for (const mc of Object.keys(moves)) {
          if ((moves[mc].count || 0) < minCount) delete moves[mc]; }
        if (Object.keys(moves).length === 0) delete h[k]; }
      while (Object.keys(h).length > maxKeys) { const kk = Object.keys(h).sort((a, b) => (b.split(" ").length - a.split(" ").length) || 0); delete h[kk[0]]; }
      save(); }
    function reset() { cache = {}; save(); }
    function snapshot() { ensure(); return JSON.parse(JSON.stringify(cache || {})); }
    return { keyFor, coordOf, recordMove, recordGameResult, heatBias, prune, reset, save, snapshot }; })(); let openingHeatEnabled = true; function weightedBookMoveOrder(bookMoves, bookKey, side) {
    if (!bookMoves || bookMoves.length === 0) return []; if (bookMoves.length === 1) return bookMoves.slice(); const weighted = bookMoves.map(coord => { const w = OPENING_WEIGHTS[coord]; let weight = (w !== undefined ? w : 3);
      if (openingHeatEnabled && typeof OPENING_HEAT !== "undefined") { const bias = OPENING_HEAT.heatBias(bookKey || "", coord, side || "white"); weight += bias; }
      const randomFactor = 0.75 + Math.random() * 0.5; return { coord, weight: weight * randomFactor }; }); weighted.sort((a, b) => b.weight - a.weight); return weighted.map(x => x.coord); }
  function endgameTypeBonus(b) { let wPieces = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 }; let bPieces = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 }; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue;
      if (p === p.toUpperCase()) wPieces[p]++; else bPieces[p.toUpperCase()]++; }
    let wExtra = wPieces.Q + wPieces.R + wPieces.B + wPieces.N; let bExtra = bPieces.Q + bPieces.R + bPieces.B + bPieces.N; let score = 0; if (wPieces.Q >= 1 && wExtra === wPieces.Q && bExtra === 0) { score += 80; }
    if (bPieces.Q >= 1 && bExtra === bPieces.Q && wExtra === 0) { score -= 80; }
    if (wPieces.R >= 1 && wExtra === wPieces.R && bExtra === 0) { score += 60; }
    if (bPieces.R >= 1 && bExtra === bPieces.R && wExtra === 0) { score -= 60; }
    if (wPieces.B >= 2 && wExtra === wPieces.B && bExtra === 0) { score += 70; }
    if (bPieces.B >= 2 && bExtra === bPieces.B && wExtra === 0) { score -= 70; }
    if (wPieces.N >= 2 && wExtra === wPieces.N && bExtra === 0 && wPieces.P === 0) { score -= 20; }
    if (bPieces.N >= 2 && bExtra === bPieces.N && wExtra === 0 && bPieces.P === 0) { score += 20; }
    if (wPieces.P >= 1 && wExtra === 0 && bExtra === 0) { let bestRank = 7; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { if (b[r][c] === "P") bestRank = Math.min(bestRank, r); }
      score += (6 - bestRank) * 10; }
    if (bPieces.P >= 1 && wExtra === 0 && bExtra === 0) { let bestRank = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { if (b[r][c] === "p") bestRank = Math.max(bestRank, r); }
      score -= (bestRank - 1) * 10; }
    return score; }
  function findMoveByCoords(targetCoord) { const moves = genAllLegalMoves(board, turn, castling, enPassant, true); for (const m of moves) { const coord = FILES[m.fc] + RANKS[m.fr] + FILES[m.mv.c] + RANKS[m.mv.r];
      if (coord === targetCoord) return m; }
    return null; }
  function makeMoveInPlace(b, fr, fc, mv) { const state = { fr: fr, fc: fc, mv: mv, movedPiece: b[fr][fc], capturedPiece: null, wasEnPassantCapture: false }; if (mv.enPassant) { state.wasEnPassantCapture = true;
      const dir = (mv.r < fr) ? 1 : -1; const capturedRow = mv.r + dir; state.capturedPiece = b[capturedRow][mv.c]; b[capturedRow][mv.c] = ""; b[mv.r][mv.c] = state.movedPiece; b[fr][fc] = ""; } else if (mv.castle) { const row = fr;
      if (mv.castle === "k") { b[row][6] = b[row][4]; b[row][4] = ""; b[row][5] = b[row][7]; b[row][7] = ""; } else { b[row][2] = b[row][4]; b[row][4] = ""; b[row][3] = b[row][0]; b[row][0] = ""; } } else {
      state.capturedPiece = b[mv.r][mv.c]; b[mv.r][mv.c] = b[fr][fc]; b[fr][fc] = ""; if (mv.promote) { const pt = typeof mv.promote === "string" ? mv.promote : "Q"; const isWhitePiece = isWhite(state.movedPiece);
        b[mv.r][mv.c] = isWhitePiece ? pt : pt.toLowerCase(); } }
    return state; }
  function unmakeMoveInPlace(b, state) { if (state.wasEnPassantCapture) { const dir = (state.fr > state.mv.r) ? 1 : -1; const capturedRow = state.mv.r + dir; b[state.fr][state.fc] = state.movedPiece;
      b[capturedRow][state.mv.c] = state.capturedPiece; b[state.mv.r][state.mv.c] = ""; } else if (state.mv.castle) { const row = state.fr; if (state.mv.castle === "k") { b[row][4] = b[row][6]; b[row][6] = ""; b[row][7] = b[row][5];
        b[row][5] = ""; } else { b[row][4] = b[row][2]; b[row][2] = ""; b[row][0] = b[row][3]; b[row][3] = ""; } } else { b[state.fr][state.fc] = state.movedPiece; b[state.mv.r][state.mv.c] = state.capturedPiece; } }

  /* ================= chessAI 封装 ================= */
let lastEvalOverlay = null; let evalOverlayEnabled = false; const chessAI = (function buildChessAI() { function coreAnalyze(b, sideToMove) { return evaluateDetailed(b, sideToMove || turn); }
    function coreEvaluate(b, sideToMove) { return evaluate(b, sideToMove || turn); }
    function coreFindBestMove(b, side, rights, ep, opts) { const cfg = opts || {}; const preset = (cfg.difficulty !== undefined && cfg.difficulty !== null)
        ? (OPPONENT_CONFIG[cfg.difficulty] || null) : null; const depth = cfg.depth || (preset ? preset.depth : 5); const timeMs = cfg.timeMs || (preset ? preset.timeMs : 3000); const drawCtx = cfg.drawCtx || null;
      const searchOpts = Object.assign({}, cfg); if (preset) { searchOpts.difficulty = cfg.difficulty; if (cfg.persona) { if (searchOpts.blunderRate === undefined) searchOpts.blunderRate = preset.blunderRate || 0;
          if (searchOpts.evalNoise === undefined) searchOpts.evalNoise = preset.evalNoise || 0; if (searchOpts.pickTopN === undefined) searchOpts.pickTopN = preset.pickTopN || 1; } }
      return iterativeDeepening(clone(b), side, rights, ep, depth, timeMs, drawCtx, searchOpts); }
    function coreGenLegalMoves(b, side, rights, ep) { return genAllLegalMoves(clone(b), side, rights || { white: { k: false, q: false }, black: { k: false, q: false } }, ep || null, true); }
    function coreIsInCheck(b, side) { return quickInCheck(b, side); }
    const OPPONENT_CONFIG = { 0: { depth: 2, timeMs: 300, label: "入门", blunderRate: 0.28, evalNoise: 120, pickTopN: 3, bookWidth: 1 }, 1: { depth: 3, timeMs: 500, label: "简单", blunderRate: 0.14, evalNoise: 60, pickTopN: 3, bookWidth: 2 },
      2: { depth: 5, timeMs: 3000, label: "普通", blunderRate: 0.04, evalNoise: 20, pickTopN: 2, bookWidth: 0 }, 3: { depth: 14, timeMs: 8000, label: "困难", blunderRate: 0, evalNoise: 0, pickTopN: 1, bookWidth: 0 },
      4: { depth: 20, timeMs: 12000, label: "大师", blunderRate: 0, evalNoise: 0, pickTopN: 1, bookWidth: 0 } }; function opponentAdaptiveTime(baseMs, b, side, moveCount) { let timeLimit = baseMs;
      const evalScore = Math.abs(coreEvaluate(b, side)); const endgame = isEndgame(b); if (moveCount < 10) { timeLimit = Math.floor(timeLimit * 0.5); } else if (endgame) { if (evalScore > 800) { timeLimit = Math.floor(timeLimit * 0.6);
        } else if (evalScore < 300) { timeLimit = Math.floor(timeLimit * 1.3); } } else { if (evalScore > 1000) { timeLimit = Math.floor(timeLimit * 0.7); } else if (evalScore < 200) { timeLimit = Math.floor(timeLimit * 1.2); } }
      return Math.max(timeLimit, 200); }
    function opponentGetBookMove(b, moveHistory, side, rights, ep, maxMoves, width) { const limit = maxMoves || 30; if (moveHistory.length >= limit) return null; const key = moveHistory.map(h => {
        if (typeof h === "string") return h;
        if (h.from && h.to) return FILES[h.from.c] + RANKS[h.from.r] + FILES[h.to.c] + RANKS[h.to.r];
        if (h.mv) return FILES[h.fc] + RANKS[h.fr] + FILES[h.mv.c] + RANKS[h.mv.r];
        return "";
      }).join(" "); const bookMoves = OPENING_BOOK[key]; if (!bookMoves || bookMoves.length === 0) return null; const legalMoves = coreGenLegalMoves(b, side, rights, ep); const ordered = weightedBookMoveOrder(bookMoves, key, side);
      const pickList = (width && width > 0) ? ordered.slice(0, width) : ordered; for (const coord of pickList) { for (const m of legalMoves) { const mc = FILES[m.fc] + RANKS[m.fr] + FILES[m.mv.c] + RANKS[m.mv.r]; if (mc === coord) return m;
        } }
      return null; }
    function opponentPickMove(b, side, rights, ep, difficulty, moveHistory, drawCtx) { const config = OPPONENT_CONFIG[difficulty] || OPPONENT_CONFIG[2]; const egProbe = endgameProbe(b, side); if (egProbe) { return {
          move: egProbe.move, fromBook: false, fromEndgame: true, endgameType: egProbe.type, endgameMateIn: egProbe.mateIn, timeMs: 0, searchResult: null, pv: [egProbe.move] }; }
      const bookMove = opponentGetBookMove(b, moveHistory || [], side, rights, ep, 30, config.bookWidth || 0); if (bookMove) { return { move: bookMove, fromBook: true, timeMs: 0, searchResult: null, pv: [bookMove] }; }
      const timeLimit = opponentAdaptiveTime(config.timeMs, b, side, (moveHistory || []).length); const result = coreFindBestMove(b, side, rights, ep, { depth: config.depth, timeMs: timeLimit, drawCtx, difficulty, persona: true,
        blunderRate: config.blunderRate || 0, evalNoise: config.evalNoise || 0, pickTopN: config.pickTopN || 1 }); return { move: result.bestMove, fromBook: false, timeMs: timeLimit, searchResult: result, pv: result.pv }; }
    function analysisGetVerdict(totalScore) { const s = totalScore / 100; if (Math.abs(s) < 0.3) return { text: "均势", level: "equal" }; if (s > 0) { if (s >= 3) return { text: "白方胜势", level: "white-winning" };
        if (s >= 1) return { text: "白方明显优势", level: "white-adv" }; return { text: "白方略优", level: "white-adv" }; } else { if (s <= -3) return { text: "黑方胜势", level: "black-winning" };
        if (s <= -1) return { text: "黑方明显优势", level: "black-adv" }; return { text: "黑方略优", level: "black-adv" }; } }
    function analysisGetItemDisplay(score) { const whiteScore = score; const blackScore = -score; const whiteDisplay = whiteScore >= 0
        ? `+${(whiteScore / 100).toFixed(1)}`
        : (whiteScore / 100).toFixed(1); const blackDisplay = blackScore >= 0
        ? `+${(blackScore / 100).toFixed(1)}`
        : (blackScore / 100).toFixed(1); const normalized = score / 100; let whitePct = 50 + normalized * 5; whitePct = Math.max(5, Math.min(95, whitePct)); return { whiteDisplay, blackDisplay, whitePercent: whitePct,
        blackPercent: 100 - whitePct }; }
    function analysisGetReport(b, opts) { const a = coreAnalyze(b); const normalized = a.total / 100; const verdict = analysisGetVerdict(a.total); let whitePct = 50 + normalized * 2; whitePct = Math.max(5, Math.min(95, whitePct));
      const scoreDisplay = normalized >= 0
        ? `+${normalized.toFixed(1)}`
        : normalized.toFixed(1); const items = { material: analysisGetItemDisplay(a.material), position: analysisGetItemDisplay(a.position), pawnStructure: analysisGetItemDisplay(a.pawnStructure),
        kingSafety: analysisGetItemDisplay(a.kingSafety), initiative: analysisGetItemDisplay(a.initiative) }; return { total: a.total, normalizedScore: normalized, verdict, bar: { whitePercent: whitePct, blackPercent: 100 - whitePct },
        scoreDisplay, material: a.material, position: a.position, pawnStructure: a.pawnStructure, kingSafety: a.kingSafety, initiative: a.initiative, items, breakdown: a.breakdown, endgame: a.breakdown.endgame }; }
    function hintMoveToSAN(b, fr, fc, mv) { const piece = b[fr][fc] || "?"; const captured = b[mv.r][mv.c] || (mv.enPassant ? "P" : ""); return buildSAN(piece, fr, fc, mv, captured, mv.promote ? "q" : null) ||
        (FILES[fc] + RANKS[fr] + "-" + FILES[mv.c] + RANKS[mv.r]); }
    function hintGenerateReason(before, after, side) { const sign = side === "white" ? 1 : -1; const diff = (key) => Math.round((after[key] - before[key]) * sign); const dMat = diff("material"); const dPos = diff("position");
      const dPawn = diff("pawnStructure"); const dKing = diff("kingSafety"); const dInit = diff("initiative"); const reasons = [];
      if (dMat > 50) reasons.push(`吃子得 +${(dMat / 100).toFixed(1)} 兵`);
      else if (dMat < -50) reasons.push(`损失 ${(Math.abs(dMat) / 100).toFixed(1)} 兵`);
      if (dPos > 30) reasons.push("改善子力位置"); else if (dPos < -30) reasons.push("子力位置退步"); if (dPawn > 20) reasons.push("加强兵结构"); if (dKing > 30) reasons.push("提升王安全"); else if (dKing < -30) reasons.push("王安全下降");
      if (dInit > 30) reasons.push("增强主动权"); else if (dInit < -30) reasons.push("主动权减弱"); if (reasons.length === 0) reasons.push("维持局面均衡，稳中求进"); const dims = [ { label: "子力", val: dMat }, { label: "位置", val: dPos },
        { label: "兵结构", val: dPawn }, { label: "王安全", val: dKing }, { label: "主动权", val: dInit } ]; return { reason: reasons.join("、"), dims }; }
    function hintGetRecommendation(b, side, rights, ep, opts) { const cfg = opts || {}; const depth = cfg.depth || 3; const timeMs = cfg.timeMs || 800; const result = coreFindBestMove(b, side, rights, ep, { depth, timeMs });
      if (!result || !result.bestMove) { return { move: null, sanText: "", reason: "当前局面无合法走法", dims: [], beforeAnalysis: null, afterAnalysis: null, searchResult: result, error: "no-moves" }; }
      const best = result.bestMove; const before = coreAnalyze(b, side); const afterBoard = _simulateMove(b, best.fr, best.fc, best.mv); const after = coreAnalyze(afterBoard, other(side));
      const { reason, dims } = hintGenerateReason(before, after, side); const sanText = hintMoveToSAN(b, best.fr, best.fc, best.mv); return { move: best, sanText, reason, dims, beforeAnalysis: before, afterAnalysis: after,
        searchResult: result, error: null }; }
    function _simulateMove(b, fr, fc, mv) { const nb = clone(b); const piece = nb[fr][fc]; if (mv.castle) { const row = fr; if (mv.castle === "k") { nb[row][6] = piece; nb[row][4] = ""; nb[row][5] = nb[row][7]; nb[row][7] = ""; } else {
          nb[row][2] = piece; nb[row][4] = ""; nb[row][3] = nb[row][0]; nb[row][0] = ""; } } else if (mv.enPassant) { nb[mv.r][mv.c] = piece; nb[fr][fc] = ""; nb[fr][mv.c] = ""; } else { nb[mv.r][mv.c] = piece; nb[fr][fc] = ""; }
      if (mv.promote) { nb[mv.r][mv.c] = isWhite(piece) ? "Q" : "q"; }
      return nb; }
    const EG_NO_RIGHTS = { white: { k: false, q: false }, black: { k: false, q: false } }; const EG_MATE = 1000000; const EG_STALEMATE = 500000; const egPositionHistory = new Map(); let egLastType = null; function egBoardKey(b, side) {
      let s = ''; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) s += (b[r][c] || '.'); return s + side; }
    function egResetHistory() { egPositionHistory.clear(); egLastType = null; }
    function egRecord(b, side) { const k = egBoardKey(b, side); egPositionHistory.set(k, (egPositionHistory.get(k) || 0) + 1); }
    function endgameDetect(b) { const w = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 }; const k = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0 }; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue;
        const t = p.toUpperCase(); if (isWhite(p)) w[t]++; else k[t]++; }
      const onlyWhiteExtras = w.R + w.B + w.N + w.P; const onlyBlackExtras = k.R + k.B + k.N + k.P; const onlyWhiteHeavy = w.Q + w.R + w.B + w.N + w.P; const onlyBlackHeavy = k.Q + k.R + k.B + k.N + k.P;
      if (w.K === 1 && w.Q === 1 && k.K === 1 && onlyWhiteExtras === 0 && onlyBlackHeavy === 0)
        return { type: "KQK", strongSide: "white" }; if (k.K === 1 && k.Q === 1 && w.K === 1 && k.R + k.B + k.N + k.P === 0 && onlyWhiteHeavy === 0)
        return { type: "KQK", strongSide: "black" }; if (w.K === 1 && w.R === 1 && k.K === 1 && w.Q + w.B + w.N + w.P === 0 && onlyBlackHeavy === 0)
        return { type: "KRK", strongSide: "white" }; if (k.K === 1 && k.R === 1 && w.K === 1 && k.Q + k.B + k.N + k.P === 0 && onlyWhiteHeavy === 0)
        return { type: "KRK", strongSide: "black" }; if (w.K === 1 && w.B === 2 && k.K === 1 && w.Q + w.R + w.N + w.P === 0 && onlyBlackHeavy === 0) { const colors = [];
        for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (b[r][c] === "B") colors.push((r + c) % 2); if (colors.length === 2 && colors[0] !== colors[1])
          return { type: "KBBK", strongSide: "white" }; }
      if (k.K === 1 && k.B === 2 && w.K === 1 && k.Q + k.R + k.N + k.P === 0 && onlyWhiteHeavy === 0) { const colors = []; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (b[r][c] === "b") colors.push((r + c) % 2);
        if (colors.length === 2 && colors[0] !== colors[1])
          return { type: "KBBK", strongSide: "black" }; }
      return null; }
    function endgameFindPieces(b, strongSide, type) { const strongK = strongSide === "white" ? "K" : "k"; const weakK = strongSide === "white" ? "k" : "K"; let wk = null, sk = null, strong = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (!p) continue; if (p === strongK) sk = { r, c }; else if (p === weakK) wk = { r, c }; else strong.push({ t: p.toUpperCase(), r, c }); }
      return { wk, sk, strong }; }
    function endgameStrongScore(nb, strongSide, type) { const weak = strongSide === "white" ? "black" : "white"; const weakMoves = genAllLegalMoves(nb, weak, EG_NO_RIGHTS, null, true); const inCheck = quickInCheck(nb, weak);
      if (weakMoves.length === 0) { return inCheck ? EG_MATE : -EG_STALEMATE; }
      const { wk, sk, strong } = endgameFindPieces(nb, strongSide, type); if (!wk || !sk) return 0; let score = 0; const edgeDist = Math.min(wk.r, wk.c, 7 - wk.r, 7 - wk.c); score += [100, 50, 20, 0][edgeDist] || 0;
      const onCorner = (wk.r === 0 || wk.r === 7) && (wk.c === 0 || wk.c === 7); if (onCorner) score += 60; const cheb = Math.max(Math.abs(sk.r - wk.r), Math.abs(sk.c - wk.c)); if (cheb === 2) score += 320; else if (cheb === 3) score += 200;
      else if (cheb === 4) score += 70; else if (cheb === 5) score -= 90; else if (cheb >= 6) score -= 220; else if (cheb <= 1) score -= 60; score += Math.max(0, 8 - weakMoves.length) * 12; if (type === "KRK" || type === "KQK") {
        let bestBox = 64; for (const piece of strong) { if (piece.t !== "Q" && piece.t !== "R") continue; const defended = Math.abs(sk.r - piece.r) <= 1 && Math.abs(sk.c - piece.c) <= 1;
          const attackedByKing = Math.abs(wk.r - piece.r) <= 1 && Math.abs(wk.c - piece.c) <= 1; if (attackedByKing && !defended) continue; let rows = 8; if (piece.r !== wk.r) rows = piece.r < wk.r ? (7 - piece.r) : piece.r; let cols = 8;
          if (piece.c !== wk.c) cols = piece.c < wk.c ? (7 - piece.c) : piece.c; const area = Math.max(1, rows) * Math.max(1, cols); if (area < bestBox) bestBox = area; }
        score += (64 - bestBox) * 1.5; }
      for (const piece of strong) { const defended = Math.abs(sk.r - piece.r) <= 1 && Math.abs(sk.c - piece.c) <= 1; const attackedByKing = Math.abs(wk.r - piece.r) <= 1 && Math.abs(wk.c - piece.c) <= 1; if (attackedByKing && !defended) {
          const val = piece.t === "Q" ? 900 : piece.t === "R" ? 500 : 330; score -= val; } }
      for (const piece of strong) { const pd = Math.max(Math.abs(piece.r - wk.r), Math.abs(piece.c - wk.c)); if (piece.t === "Q") { if (pd <= 3) score += 15; if (piece.r === wk.r || piece.c === wk.c) score += 8; } else if (piece.t === "R") {
          if (piece.r === wk.r || piece.c === wk.c) score += 25; else if (pd <= 3) score += 6; } else if (piece.t === "B") { const sameDiag = (piece.r + piece.c) % 2 === (wk.r + wk.c) % 2; if (pd <= 4) score += sameDiag ? 14 : 6; } }
      if (type === "KBBK") { const cornerDist = Math.min( Math.max(wk.r, wk.c), Math.max(wk.r, 7 - wk.c), Math.max(7 - wk.r, wk.c), Math.max(7 - wk.r, 7 - wk.c) ); score += (3 - cornerDist) * 25; }
      return score; }
    function endgameMateSearch(b, strongSide, type, maxPly, timeLimitMs) { const startTime = Date.now(); const weak = strongSide === "white" ? "black" : "white"; let nodes = 0; const NODE_BUDGET = 400000;
      function negamax(nb, side, depth, alpha, beta, ply) { nodes++; if (nodes > NODE_BUDGET) return 0; if (Date.now() - startTime > timeLimitMs) return 0; const enemy = side === "white" ? "black" : "white";
        const moves = genAllLegalMoves(nb, side, EG_NO_RIGHTS, null, true); if (moves.length === 0) { const inChk = quickInCheck(nb, side); if (inChk) return -(EG_MATE - ply); return -EG_STALEMATE; }
        if (depth <= 0) { if (side === strongSide) return endgameStrongScore(nb, strongSide, type); return -endgameStrongScore(nb, strongSide, type); }
        moves.sort((x, y) => (y.mv.capture ? 1 : 0) - (x.mv.capture ? 1 : 0)); let best = -Infinity; for (const m of moves) { const val = -negamax(m.boardAfter, enemy, depth - 1, -beta, -alpha, ply + 1); if (val > best) best = val;
          if (best > alpha) alpha = best; if (alpha >= beta) break; }
        return best; }
      let bestMove = null; let bestMate = null; const rootMoves = genAllLegalMoves(b, strongSide, EG_NO_RIGHTS, null, true); rootMoves.sort((x, y) => (y.mv.capture ? 1 : 0) - (x.mv.capture ? 1 : 0));
      for (let depth = 1; depth <= maxPly; depth += 2) { if (Date.now() - startTime > timeLimitMs) break; let curBest = null, curBestVal = -Infinity, curMate = null; let alpha = -Infinity, beta = Infinity; for (const m of rootMoves) {
          const val = -negamax(m.boardAfter, weak, depth - 1, -beta, -alpha, 1); if (val > curBestVal) { curBestVal = val; curBest = m; }
          if (val > alpha) alpha = val; }
        if (curBest) { bestMove = curBest; }
        if (curBestVal >= EG_MATE - 1000) { bestMate = Math.ceil((EG_MATE - curBestVal) / 2); bestMove = curBest; break; }
        if (nodes > NODE_BUDGET) break; }
      if (bestMove && bestMate != null) { return { move: bestMove, mateIn: bestMate }; }
      return null; }
    function endgameHeuristicMove(b, strongSide, type) { const moves = genAllLegalMoves(b, strongSide, EG_NO_RIGHTS, null, true); if (moves.length === 0) return null; const weakK = strongSide === "white" ? "k" : "K";
      const strongK = strongSide === "white" ? "K" : "k"; const weak = strongSide === "white" ? "black" : "white"; let wk0 = null, sk0 = null; for (let r = 0; r < 8 && (!wk0 || !sk0); r++)
        for (let c = 0; c < 8; c++) { if (b[r][c] === weakK) wk0 = { r, c }; else if (b[r][c] === strongK) sk0 = { r, c }; }
      let best = null, bestScore = -Infinity; for (const m of moves) { let s = endgameStrongScore(m.boardAfter, strongSide, type); const afterKey = egBoardKey(m.boardAfter, weak); const visitCount = egPositionHistory.get(afterKey) || 0;
        if (visitCount >= 2) s -= 100000; else if (visitCount === 1) s -= 3000; let tie = 0; if (wk0 && sk0) { const skAfter = m.mv.castle ? sk0 : (b[m.fr][m.fc] === strongK ? { r: m.mv.r, c: m.mv.c } : sk0);
          tie = -(Math.abs(skAfter.r - wk0.r) + Math.abs(skAfter.c - wk0.c)) * 2; }
        const total = s + tie; if (total > bestScore) { bestScore = total; best = m; } }
      return best; }
    function endgameProbe(b, side) { const det = endgameDetect(b); if (!det) { if (egLastType !== null) { egPositionHistory.clear(); egLastType = null; }
        return null; }
      if (det.strongSide !== side) return null; if (det.type !== egLastType) { egPositionHistory.clear(); egLastType = det.type; }
      const maxPly = det.type === "KQK" ? 9 : det.type === "KRK" ? 7 : 5; const mate = endgameMateSearch(b, side, det.type, maxPly, 400); if (mate) { egRecord(mate.move.boardAfter, side === "white" ? "black" : "white");
        return { move: mate.move, type: det.type, mateIn: mate.mateIn }; }
      const mv = endgameHeuristicMove(b, side, det.type); if (mv) { egRecord(mv.boardAfter, side === "white" ? "black" : "white"); }
      return mv ? { move: mv, type: det.type, mateIn: null } : null; }
    function endgamePresetFEN(type) { const presets = { KQK: "8/8/8/4k3/8/8/4Q3/4K3 w - - 0 1", KRK: "8/8/8/4k3/8/8/8/R3K3 w - - 0 1", KBBK: "8/8/4k3/8/8/8/4K3/2B2B2 w - - 0 1" }; return presets[type] || presets.KQK; }
    return { evaluate: coreEvaluate, analyze: coreAnalyze, findBestMove: coreFindBestMove, genLegalMoves: coreGenLegalMoves, isInCheck: coreIsInCheck, opponent: { config: OPPONENT_CONFIG, pickMove: opponentPickMove,
        getBookMove: opponentGetBookMove, adaptiveTime: opponentAdaptiveTime }, analysis: { getReport: analysisGetReport, getVerdict: analysisGetVerdict, getItemDisplay: analysisGetItemDisplay }, hint: {
        getRecommendation: hintGetRecommendation, generateReason: hintGenerateReason, moveToSAN: hintMoveToSAN, simulateMove: _simulateMove }, endgame: { probe: endgameProbe, detect: endgameDetect, getPresetFEN: endgamePresetFEN,
        resetHistory: egResetHistory } }; })();
  /* ================= R4 记谱 / 评级工具（原样抽取） ================= */
function buildSAN(piece, fr, fc, mv, captured, promoteTo) { const t = piece.toUpperCase(); const to = squareName(mv.r, mv.c); if (t === "P") { let s = ""; if (captured) s += FILES[fc] + "x"; s += to;
      if (promoteTo) s += "=" + promoteTo.toUpperCase(); return s; }
    if (mv.castle === "k") return "O-O"; if (mv.castle === "q") return "O-O-O"; return t + (captured ? "x" : "") + to; }function formatNumber(n) { if (n >= 1000000) return (n / 1000000).toFixed(2) + "M"; if (n >= 1000) return (n / 1000).toFixed(1) + "k"; return String(n); }
  function formatEvalScore(score) { const s = Number(score) || 0; const a = Math.abs(s); const sign = (s >= 0) ? "+" : "-"; if (a > 89000 && a <= 90000) { const plies = 90000 - a; return sign + "M" + Math.max(1, Math.ceil(plies / 2)); }
    if (a > 90000) return sign + "绝杀"; return sign + (a / 100).toFixed(2); }
  function formatPV(pv) { if (!pv || pv.length === 0) return ""; return pv.slice(0, 8).map(m => { if (!m) return "?"; return FILES[m.fc] + RANKS[m.fr] + FILES[m.mv.c] + RANKS[m.mv.r]; }).join(" "); }
function classifyMove(evalDrop, side, isBookMove, isBrilliant, isMissedWin) { if (isBookMove) return { label: "开局", cls: "book", desc: "开局库走法" }; if (isMissedWin) return { label: "漏着", cls: "missed", desc: "错失获胜或扩大优势的良机" };
    if (isBrilliant) return { label: "妙手", cls: "brilliant", desc: "超越 AI 推荐的精妙走法" }; const absDrop = Math.abs(evalDrop);
    if (absDrop > 300) return { label: "失误", cls: "blunder", desc: `严重失误，损失约 ${absDrop}cp` };
    if (absDrop > 150) return { label: "错着", cls: "mistake", desc: `明显错着，损失约 ${absDrop}cp` };
    if (absDrop > 50) return { label: "不精确", cls: "inaccuracy", desc: "不够精确" }; if (absDrop > 15) return { label: "好着", cls: "good", desc: "不错的走法" }; return { label: "佳着", cls: "excellent", desc: "优秀走法" }; }
  function moveToSAN(move, piece, b) { if (!move) return "-"; if (move.castle) { return move.castle === "k" ? "O-O" : "O-O-O"; }
    const files = "abcdefgh"; const from = files[move.fc] + (8 - move.fr); const mv = move.mv || move; const to = files[mv.c] + (8 - mv.r); let san = (piece && piece.toUpperCase() === "P") ? "" : (piece ? piece.toUpperCase() : "?");
    if (mv.promote) san += "=" + mv.promote.toUpperCase(); san += from; if (mv.capture || move.capture) san += "x"; san += to; return san; }
  function detectOpening(moves) { if (!moves || moves.length === 0) return "未知"; const moveStr = moves.map(m => m.san).join(" "); const openers = [ { pattern: "e4 e5 Nf3 Bc5", name: "意大利开局", eco: "C50" },
      { pattern: "e4 e5 Nf3 Nc6 Bb5", name: "西班牙开局", eco: "C60" }, { pattern: "e4 e5 Nf3 Nc6 d4", name: "苏格兰开局", eco: "C44" }, { pattern: "e4 e5 Nf3 Nc6 Bc4 Bc5", name: "意大利双象局", eco: "C53" },
      { pattern: "e4 e5 Nf3 Nf6", name: "彼得罗夫防御", eco: "C42" }, { pattern: "e4 e5 Nc3", name: "维也纳开局", eco: "C25" }, { pattern: "e4 e5 f4", name: "王翼弃兵", eco: "C30" }, { pattern: "e4 e5 d4", name: "中心开局", eco: "C21" },
      { pattern: "e4 e5 Nf3 Nc6 Bc4", name: "意大利开局", eco: "C50" }, { pattern: "e4 e5 Nf3 Nc6", name: "王马开局", eco: "C40" }, { pattern: "e4 c5", name: "西西里防御", eco: "B20" }, { pattern: "e4 c5 Nf3 d6", name: "西西里防御·古典变例", eco: "B50" },
      { pattern: "e4 c5 Nf3 Nc6", name: "西西里防御·经典西西里", eco: "B30" }, { pattern: "e4 c5 Nf3 e6", name: "西西里防御·泰马诺夫变例", eco: "B40" }, { pattern: "e4 c5 c3", name: "西西里防御·阿拉斯金变例", eco: "B22" },
      { pattern: "e4 c5 Nc3", name: "西西里防御·封闭西西里", eco: "B23" }, { pattern: "e4 e6", name: "法兰西防御", eco: "C00" }, { pattern: "e4 c6", name: "卡罗康防御", eco: "B10" }, { pattern: "e4 d6", name: "皮尔茨防御", eco: "B07" },
      { pattern: "e4 g6", name: "现代防御", eco: "B06" }, { pattern: "e4 Nf6", name: "阿廖欣防御", eco: "B02" }, { pattern: "e4 d5", name: "斯堪的纳维亚防御", eco: "B01" }, { pattern: "e4 b6", name: "英国式开局(1...b6)", eco: "B00" },
      { pattern: "d4 d5", name: "后翼弃兵", eco: "D06" }, { pattern: "d4 d5 c4", name: "后翼弃兵", eco: "D06" }, { pattern: "d4 d5 c4 e6", name: "拒绝后翼弃兵", eco: "D30" }, { pattern: "d4 d5 c4 dxc4", name: "接受后翼弃兵", eco: "D20" },
      { pattern: "d4 d5 c4 c6", name: "斯拉夫防御", eco: "D10" }, { pattern: "d4 d5 Nf3 Nf6 c4", name: "后翼弃兵", eco: "D06" }, { pattern: "d4 Nf6 c4 g6", name: "王翼印度防御", eco: "E60" }, { pattern: "d4 Nf6 c4 g6 Nc3 Bg7", name: "王翼印度防御", eco: "E60" },
      { pattern: "d4 Nf6 c4 e6", name: "尼姆佐维奇防御/印度防御", eco: "E20" }, { pattern: "d4 Nf6 c4 e6 Nc3 Bb4", name: "尼姆佐维奇防御", eco: "E20" }, { pattern: "d4 Nf6 c4 g6 Nc3 Bg7 e4", name: "王翼印度防御·经典变例", eco: "E90" },
      { pattern: "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6", name: "王翼印度防御·经典变例", eco: "E90" }, { pattern: "d4 Nf6 c4 g6 Nf3 Bg7", name: "王翼印度防御·菲舍尔变例", eco: "E60" }, { pattern: "d4 Nf6 c4 g6 g3", name: "格林菲尔德防御·双象变例", eco: "E60" },
      { pattern: "d4 Nf6 g3", name: "卡塔兰开局", eco: "E00" }, { pattern: "d4 Nf6 c4 e6 g3", name: "卡塔兰开局", eco: "E00" }, { pattern: "d4 Nf6 Nf3 g6", name: "王翼印度攻击", eco: "E60" }, { pattern: "d4 Nf6 Bf4", name: "伦敦体系", eco: "D02" },
      { pattern: "d4 Nf6 Bg5", name: "托雷攻击/印度攻击", eco: "D02" }, { pattern: "d4 f5", name: "荷兰防御", eco: "A80" }, { pattern: "d4 d5 Nf3 Nf6 Bf4", name: "伦敦体系", eco: "D02" }, { pattern: "d4 d5 Nf3 Nf6 c4 e6 Bg5", name: "托雷攻击", eco: "D02" },
      { pattern: "c4", name: "英国开局", eco: "A00" }, { pattern: "c4 e5", name: "英国开局·顺相", eco: "A20" }, { pattern: "c4 Nf6", name: "英国开局·印度式", eco: "A15" }, { pattern: "c4 c5", name: "英国开局·对称变例", eco: "A30" },
      { pattern: "c4 e6 Nc3 Nf6", name: "英国开局·尼姆佐式", eco: "A16" }, { pattern: "b3", name: "列蒂开局(1.b3)", eco: "A01" }, { pattern: "Nf3", name: "列蒂开局(1.Nf3)", eco: "A04" }, { pattern: "Nf3 d5", name: "列蒂开局", eco: "A05" },
      { pattern: "Nf3 Nf6", name: "列蒂开局", eco: "A05" }, { pattern: "f4", name: "伯德开局", eco: "A02" }, { pattern: "g3", name: "匈牙利开局", eco: "A00" }, { pattern: "b4", name: "波兰开局(索科尔斯基)", eco: "A00" },
      { pattern: "Nc3", name: "范·盖特开局", eco: "A00" }, { pattern: "a3", name: "安德森开局", eco: "A00" }, { pattern: "h3", name: "克莱门斯开局", eco: "A00" }, { pattern: "g4", name: "格罗布攻击", eco: "A00" }, ]; for (const o of openers) {
      if (moveStr.startsWith(o.pattern)) return o.name + (o.eco ? " (" + o.eco + ")" : ""); }
    return moveStr.split(" ").slice(0, 3).join(" ") || "未知"; }
  /* ================= FEN 生成 ================= */
function generateFEN() { let fen = ""; for (let r = 0; r < 8; r++) { let empty = 0; for (let c = 0; c < 8; c++) { const p = board[r][c]; if (!p) { empty++; continue; }
        if (empty > 0) { fen += empty; empty = 0; }
        fen += p; }
      if (empty > 0) fen += empty; if (r < 7) fen += "/"; }
    fen += " " + turn.charAt(0); let castlingStr = ""; if (castling.white.k) castlingStr += "K"; if (castling.white.q) castlingStr += "Q"; if (castling.black.k) castlingStr += "k"; if (castling.black.q) castlingStr += "q";
    fen += " " + (castlingStr || "-"); if (enPassant) { const file = String.fromCharCode(97 + enPassant.c); const rank = 8 - enPassant.r; fen += " " + file + rank; } else { fen += " -"; }
    fen += " " + halfmoveClock + " " + fullmoveNumber; return fen; }
  
  /* ================= 单步分析 ================= */
function analyzeSingleMoveFast(preBoard, postBoard, side, move, piece, cfg) { try { const depth = cfg.depth || 2;
      const timeMs = cfg.timeMs || 800; const preserveState = cfg.preserveState === true; const preCastling = { white: { k: true, q: true }, black: { k: true, q: true } };
      const searchFn = (typeof chessAI !== "undefined" && chessAI.findBestMove)
        ? chessAI.findBestMove
        : (typeof coreFindBestMove !== "undefined" ? coreFindBestMove : null); if (!searchFn) { throw new Error("search function unavailable (chessAI.findBestMove/coreFindBestMove both missing)"); }
      if (typeof window !== "undefined" && window.__AI_DEBUG) { console.log("[analyzeFast] start search depth=" + depth + " side=" + side); }
      const preEval = searchFn(preBoard, side, preCastling, null, { depth, timeMs, preserveSearchState: preserveState, }); if (typeof window !== "undefined" && window.__AI_DEBUG) {
        console.log("[analyzeFast] search complete bestScore=" + preEval.bestScore + " move=" + (preEval.bestMove ? "ok" : "null")); }
      const bestScore = preEval.bestScore; const bestMove = preEval.bestMove; const MATE_CLAMP = 32000; function clampScore(s) { if (s > MATE_CLAMP) return MATE_CLAMP; if (s < -MATE_CLAMP) return -MATE_CLAMP; return s; }
      const staticPre = evaluate(preBoard, side); const clampedStaticPre = clampScore(staticPre); let clampedBest = clampScore(bestScore); const gap = Math.abs(clampedBest - clampedStaticPre); if (depth <= 2 && gap > 1500) {
        clampedBest = Math.round(clampedBest * 0.3 + clampedStaticPre * 0.7); } else if (depth <= 3 && gap > 2200) { clampedBest = Math.round(clampedBest * 0.5 + clampedStaticPre * 0.5); }
      const otherSide = side === "white" ? "black" : "white"; const staticPost = evaluate(postBoard, otherSide); const clampedPost = clampScore(-staticPost); let evalDrop = clampedBest - clampedPost;
      const DEPTH_BIAS = Math.max(0.05, 0.35 - (depth - 1) * 0.1); evalDrop = Math.sign(evalDrop) * Math.min(Math.abs(evalDrop), Math.abs(clampedBest) * 0.8 + 1200); evalDrop = Math.round(
        clampedBest - (clampedBest * (1 - DEPTH_BIAS) + clampedPost * DEPTH_BIAS) ); let isBestMoveMatch = false; if (bestMove && move) { const from = move.from; const to = move.to; if (from && to &&
          from.r === bestMove.fr && from.c === bestMove.fc && to.r === bestMove.mv.r && to.c === bestMove.mv.c) { isBestMoveMatch = true; } }
      if (isBestMoveMatch) { evalDrop = 0; }
      const san = moveToSAN( { fr: move.from.r, fc: move.from.c, mv: { r: move.to.r, c: move.to.c, capture: !!move.captured, promote: move.promote }, castle: move.castle, enPassant: move.enPassant }, piece, preBoard );
      const isBrilliantFast = (depth >= 2)
        && (evalDrop < -80)
        && (Math.abs(clampedBest) < MATE_CLAMP - 1000)
        && (Math.abs(clampedPost) < MATE_CLAMP - 1000)
        && (Math.abs(clampedBest) < 1500)
        && (clampedPost >= clampedBest - 40); const sideSignFast = side === "white" ? 1 : -1; const isMissedWinFast = (clampedBest * sideSignFast >= 400) && (evalDrop * sideSignFast > 150); return { san, preEval: clampedBest,
        postEval: clampedBest - evalDrop, evalDrop, bestMove, bestScore: clampedBest, classification: classifyMove(evalDrop, side, false, isBrilliantFast, isMissedWinFast), }; } catch (e) {
      if (typeof console !== "undefined" && console.error) { console.error("[analyzeSingleMoveFast] error:", e && e.message, "\n", e && e.stack); }
      return { san: "?", preEval: 0, postEval: 0, evalDrop: 0, bestMove: null, bestScore: 0, classification: { label: "分析失败", cls: "", desc: "" }, }; } }
  

  /* ================= 桥接层 API ================= */

  function otherSide(s) { return s === "white" ? "black" : "white"; }

  function emptyRights() { return { white: { k: false, q: false }, black: { k: false, q: false } }; }

  function initialState() {
    return {
      board: clone(INITIAL), turn: "white",
      castling: { white: { k: true, q: true }, black: { k: true, q: true } },
      enPassant: null, halfmoveClock: 0, fullmoveNumber: 1
    };
  }

  function legalMoves(st) {
    return genAllLegalMoves(st.board, st.turn, st.castling || emptyRights(), st.enPassant || null, true);
  }

  function moveByCoord(b, side, rights, ep, coord) {
    const moves = genAllLegalMoves(b, side, rights || emptyRights(), ep || null, true);
    for (const m of moves) {
      if ((FILES[m.fc] + RANKS[m.fr] + FILES[m.mv.c] + RANKS[m.mv.r]) === coord) return m;
    }
    return null;
  }

  // 执行一步棋：返回新状态（纯函数，不破坏入参）
  function applyMove(st, move) {
    const board2 = clone(st.board);
    const rights2 = updateCastle(board2, move.fr, move.fc, move.mv, st.castling || emptyRights());
    const piece = board2[move.fr][move.fc];
    const isPawn = (piece === "P" || piece === "p");
    const ep2 = (isPawn && Math.abs(move.mv.r - move.fr) === 2)
      ? { r: (move.fr + move.mv.r) / 2, c: move.fc } : null;
    const st2 = makeMoveInPlace(board2, move.fr, move.fc, move.mv);
    const half = (isPawn || st2.capturedPiece) ? 0 : (st.halfmoveClock || 0) + 1;
    const full = st.turn === "black" ? (st.fullmoveNumber || 1) + 1 : (st.fullmoveNumber || 1);
    return {
      board: board2, turn: otherSide(st.turn), castling: rights2, enPassant: ep2,
      halfmoveClock: half, fullmoveNumber: full,
      piece: piece, move: move
    };
  }

  function updateCastleSafe(b, move, rights) {
    return updateCastle(b, move.fr, move.fc, move.mv, rights || emptyRights());
  }

  // perft：用 make/unmake 递归
  function perft(b, side, rights, ep, depth) {
    const moves = genAllLegalMoves(b, side, rights || emptyRights(), ep || null, true);
    if (depth <= 1) return moves.length;
    let nodes = 0;
    for (const m of moves) {
      const piece = b[m.fr][m.fc];
      const isPawn = (piece === "P" || piece === "p");
      const nep = (isPawn && Math.abs(m.mv.r - m.fr) === 2) ? { r: (m.fr + m.mv.r) / 2, c: m.fc } : null;
      const nr = updateCastle(b, m.fr, m.fc, m.mv, rights || emptyRights());
      const state = makeMoveInPlace(b, m.fr, m.fc, m.mv);
      nodes += perft(b, otherSide(side), nr, nep, depth - 1);
      unmakeMoveInPlace(b, state);
    }
    return nodes;
  }

  function perftFromInitial(depth) {
    return perft(clone(INITIAL), "white", { white: { k: true, q: true }, black: { k: true, q: true } }, null, depth);
  }

  // 搜索：统一入口
  function search(req) {
    const r = req || {};
    const b = r.board ? clone(r.board) : clone(INITIAL);
    const side = r.side || "white";
    const rights = r.castling || emptyRights();
    const ep = r.enPassant || null;
    const opts = {};
    if (r.depth !== undefined) opts.depth = r.depth;
    if (r.timeMs !== undefined) opts.timeMs = r.timeMs;
    if (r.difficulty !== undefined) opts.difficulty = r.difficulty;
    if (r.drawCtx) opts.drawCtx = r.drawCtx;
    if (r.onProgress) { opts.onProgress = r.onProgress; opts.devProgress = true; }
    if (r.devProgress !== undefined) opts.devProgress = r.devProgress;
    return chessAI.findBestMove(b, side, rights, ep, opts);
  }

  // 对手（人机对战）走子：完全复刻 opponentPickMove 的决策顺序，且支持进度回调
  function opponentMove(req) {
    const r = req || {};
    const b = clone(r.board || INITIAL);
    const side = r.side || "black";
    const rights = r.castling || emptyRights();
    const ep = r.enPassant || null;
    const cfgAll = chessAI.opponent.config;
    const config = cfgAll[r.difficulty] || cfgAll[2];
    const eg = chessAI.endgame.probe(clone(b), side);
    if (eg) {
      return { move: eg.move, fromBook: false, fromEndgame: true, endgameType: eg.type,
        endgameMateIn: eg.mateIn, timeMs: 0, pv: [eg.move], searchResult: null };
    }
    const bookMove = chessAI.opponent.getBookMove(clone(b), r.moveHistory || [], side, rights, ep, 30, config.bookWidth || 0);
    if (bookMove) {
      return { move: bookMove, fromBook: true, fromEndgame: false, timeMs: 0, pv: [bookMove], searchResult: null };
    }
    const timeLimit = chessAI.opponent.adaptiveTime(config.timeMs, b, side, (r.moveHistory || []).length);
    const opts = { depth: config.depth, timeMs: timeLimit, drawCtx: r.drawCtx || null,
      difficulty: r.difficulty, persona: true, blunderRate: config.blunderRate || 0,
      evalNoise: config.evalNoise || 0, pickTopN: config.pickTopN || 1 };
    // NNUE 评估更准，低难度需额外降智才与难度标签匹配
    if (evalMode === "nnue" && nnueW) {
      const weaken = { 0: { depth: 1, blunderRate: 0.45, evalNoise: 250, pickTopN: 5 },
        1: { depth: 2, blunderRate: 0.3, evalNoise: 150, pickTopN: 4 },
        2: { depth: 4, blunderRate: 0.1, evalNoise: 60, pickTopN: 3 } }[r.difficulty];
      if (weaken) Object.assign(opts, weaken);
    }
    if (r.onProgress) { opts.onProgress = r.onProgress; opts.devProgress = true; }
    const res = chessAI.findBestMove(b, side, rights, ep, opts);
    return { move: res.bestMove, fromBook: false, fromEndgame: false, timeMs: timeLimit,
      searchResult: res, pv: res.pv, config: config };
  }

  function difficultyConfig(d) { return chessAI.opponent.config[d] || chessAI.opponent.config[2]; }

  // 局面 key（重复局面检测）
  function positionKey(st) {
    let key = "";
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = st.board[r][c];
        if (!p) { empty++; continue; }
        if (empty > 0) { key += empty; empty = 0; }
        key += p;
      }
      if (empty > 0) key += empty;
      if (r < 7) key += "/";
    }
    key += " " + st.turn.charAt(0);
    const cs = st.castling || emptyRights();
    let s = "";
    if (cs.white && cs.white.k) s += "K";
    if (cs.white && cs.white.q) s += "Q";
    if (cs.black && cs.black.k) s += "k";
    if (cs.black && cs.black.q) s += "q";
    return key + " " + (s || "-");
  }

  function fenFromState(st) {
    board = st.board; turn = st.turn; castling = st.castling || emptyRights();
    enPassant = st.enPassant || null; halfmoveClock = st.halfmoveClock || 0;
    fullmoveNumber = st.fullmoveNumber || 1;
    return generateFEN();
  }

  function stateFromFEN(fen) {
    const parts = String(fen || "").trim().split(/\s+/);
    if (parts.length < 2) return null;
    const rows = parts[0].split("/");
    if (rows.length !== 8) return null;
    const b = Array.from({ length: 8 }, () => Array(8).fill(""));
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (/\d/.test(ch)) { c += parseInt(ch, 10); continue; }
        if ("KQRBNPkqrbnp".includes(ch)) { b[r][c] = ch; c++; }
      }
      if (c !== 8) return null;
    }
    const cstr = parts[2] || "-";
    const st = {
      board: b, turn: parts[1] === "b" ? "black" : "white",
      castling: { white: { k: cstr.includes("K"), q: cstr.includes("Q") },
                  black: { k: cstr.includes("k"), q: cstr.includes("q") } },
      enPassant: null, halfmoveClock: 0, fullmoveNumber: 1
    };
    if (parts[3] && parts[3] !== "-") {
      st.enPassant = { r: 8 - parseInt(parts[3][1], 10), c: parts[3].charCodeAt(0) - 97 };
    }
    st.halfmoveClock = parts[4] ? parseInt(parts[4], 10) : 0;
    st.fullmoveNumber = parts[5] ? parseInt(parts[5], 10) : 1;
    return st;
  }

  // SAN：标准记谱 + 将军/将杀后缀（保留 +#）
  function sanForMove(b, move, wantSuffix) {
    if (!move) return "-";
    const piece = b[move.fr][move.fc];
    const captured = (b[move.mv.r] && b[move.mv.r][move.mv.c]) || (move.mv.enPassant ? "P" : "");
    const promo = move.mv.promote ? (typeof move.mv.promote === "string" ? move.mv.promote : "q") : null;
    let san = buildSAN(piece, move.fr, move.fc, move.mv, captured, promo);
    if (!san) san = FILES[move.fc] + RANKS[move.fr] + "-" + FILES[move.mv.c] + RANKS[move.mv.r];
    if (wantSuffix) {
      const b2 = clone(b);
      makeMoveInPlace(b2, move.fr, move.fc, move.mv);
      const enemy = otherSide(piece === piece.toUpperCase() ? "white" : "black");
      if (quickInCheck(b2, enemy)) {
        san += genAllLegalMoves(b2, enemy, emptyRights(), null, true).length === 0 ? "#" : "+";
      }
    }
    return san;
  }

  function normalizeSAN(s) {
    return String(s == null ? "" : s)
      .replace(/\u00a0/g, " ")
      .replace(/e\.p\.?$/i, "")
      .replace(/[+#]+$/, "")
      .replace(/[!?]+$/, "")
      .replace(/^0-0-0$/i, "O-O-O")
      .replace(/^0-0$/i, "O-O")
      .trim();
  }

  // 用 SAN 文本在指定局面中定位合法走法（导入 PGN 用；容忍 +#!?、e.p.、坐标式写法、缺省消歧）
  function findMoveBySAN(b, side, rights, ep, san) {
    const moves = genAllLegalMoves(b, side, rights || emptyRights(), ep || null, true);
    const target = normalizeSAN(san);
    if (!target) return null;
    for (const m of moves) {
      const piece = b[m.fr][m.fc];
      const captured = (b[m.mv.r] && b[m.mv.r][m.mv.c]) || (m.mv.enPassant ? "P" : "");
      const promo = m.mv.promote ? (typeof m.mv.promote === "string" ? m.mv.promote : "q") : null;
      const s1 = normalizeSAN(buildSAN(piece, m.fr, m.fc, m.mv, captured, promo));
      const s2 = normalizeSAN(moveToSAN(m, piece, b));
      if (s1 === target || s2 === target) return m;
    }
    // 坐标式 e2e4 / e2-e4
    const coord = target.replace(/[^a-h1-8]/g, "");
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(coord)) {
      for (const m of moves) {
        const c = FILES[m.fc] + RANKS[m.fr] + FILES[m.mv.c] + RANKS[m.mv.r];
        if (c === coord.toLowerCase()) return m;
      }
    }
    // 宽松匹配：棋子字母 + 目标格（覆盖消歧写法 Nbd2 / N1d2 与缺省消歧）
    const lm = target.match(/^([KQRBN])?([a-h1-8]*)x?([a-h][1-8])(=[QRBN])?$/);
    if (lm) {
      const pieceLetter = lm[1] || "P";
      const promoLetter = lm[4] ? lm[4].slice(1) : null;
      const promoSide = side === "white" ? 1 : -1;
      const cands = [];
      for (const m of moves) {
        const p = b[m.fr][m.fc];
        if (!p || p.toUpperCase() !== pieceLetter) continue;
        if (FILES[m.mv.c] + RANKS[m.mv.r] !== lm[3]) continue;
        if ((lm[2] || "").length >= 1) {
          const fromSq = FILES[m.fc] + RANKS[m.fr];
          if (!fromSq.includes(lm[2][lm[2].length - 1]) && fromSq !== lm[2]) continue;
        }
        const mp = m.mv.promote ? String(m.mv.promote).toUpperCase() : null;
        if (promoLetter && mp !== promoLetter) continue;
        if (!promoLetter && mp && promoSide !== 0 && p.toUpperCase() === "P" && !(m.mv.r === 0 || m.mv.r === 7)) continue;
        cands.push(m);
      }
      if (cands.length === 1) return cands[0];
    }
    return null;
  }

  // PGN 导出：records = [{move, board(执行前局面), san}]，meta = {result, white, black, date, event, site}
  function buildPGN(records, meta) {
    const m = meta || {};
    const result = m.result || "*";
    let pgn = `[Event "${m.event || "ykx-chess Game"}"]\n`;
    pgn += `[Site "${m.site || "ykx-chess Web"}"]\n`;
    pgn += `[Date "${m.date || new Date().toISOString().split("T")[0]}"]\n`;
    pgn += `[Round "${m.round || "-"}"]\n`;
    pgn += `[White "${m.white || "Player"}"]\n`;
    pgn += `[Black "${m.black || "Player"}"]\n`;
    pgn += `[Result "${result}"]\n`;
    if (m.fen) pgn += `[FEN "${m.fen}"]\n[SetUp "1"]\n`;
    pgn += "\n";
    let line = "";
    (records || []).forEach((rec, i) => {
      const san = rec.san || "?";
      if (i % 2 === 0) {
        line += (Math.floor(i / 2) + 1) + ". " + san;
      } else {
        line += " " + san + "\n";
      }
    });
    if ((records || []).length % 2 === 1) line += "\n";
    pgn += line;
    pgn += " " + result + "\n";
    return pgn;
  }

  // PGN 导入：返回 {headers, moves:[{san, coord, move}], result, finalState, error}
  function parsePGN(text) {
    const headers = {};
    const raw = String(text || "");
    const headerRe = /\[\s*(\w+)\s+"([^"]*)"\s*\]/g;
    let hm;
    while ((hm = headerRe.exec(raw)) !== null) headers[hm[1]] = hm[2];
    let body = raw.replace(headerRe, " ");
    body = body.replace(/\{[^}]*\}/g, " ");
    body = body.replace(/;[^\n]*/g, " ");
    // 去掉变例（括号）
    let prev = null;
    while (prev !== body) { prev = body; body = body.replace(/\([^()]*\)/g, " "); }
    const tokens = body.split(/\s+/).map(t => t.trim()).filter(Boolean);
    let st = headers.FEN ? stateFromFEN(headers.FEN) : initialState();
    if (!st) st = initialState();
    const moves = [];
    let result = headers.Result || "*";
    let error = null;
    for (const tk of tokens) {
      if (/^\d+\.+$/.test(tk)) continue;
      if (/^\d+\.\.\.$/.test(tk)) continue;
      if (/^\$\d+$/.test(tk)) continue;
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tk)) { result = tk; continue; }
      const sanTok = tk.replace(/^\d+\.+/, "");
      if (!sanTok) continue;
      const mv = findMoveBySAN(st.board, st.turn, st.castling, st.enPassant, sanTok);
      if (!mv) { error = "无法识别走法: " + sanTok; break; }
      const san = sanForMove(st.board, mv, true);
      const before = st.board;
      const nx = applyMove(st, mv);
      moves.push({ san: san, sanRaw: sanTok, coord: FILES[mv.fc] + RANKS[mv.fr] + FILES[mv.mv.c] + RANKS[mv.mv.r] , move: mv, board: before, side: st.turn, stateAfter: nx });
      st = nx;
    }
    return { headers: headers, moves: moves, result: result, finalState: st, error: error };
  }

  // 复盘：逐着评分（真实引擎计算）
  function analyzeGame(states, opts) {
    const o = opts || {};
    const depth = o.depth || 4;
    const timeMs = o.timeMs || 600;
    const out = [];
    for (let i = 0; i < states.length - 1; i++) {
      const before = states[i], after = states[i + 1];
      const pre = chessAI.evaluate(before.board, before.turn);
      const best = chessAI.findBestMove(clone(before.board), before.turn, before.castling, before.enPassant,
        { depth: depth, timeMs: timeMs });
      const played = after.move;
      let evalAfter = chessAI.evaluate(after.board, after.turn);
      const sign = before.turn === "white" ? 1 : -1;
      const drop = sign * (pre - evalAfter);
      const isBestMove = best && best.bestMove && played &&
        (FILES[played.fc] + RANKS[played.fr] + FILES[played.mv.c] + RANKS[played.mv.r]) ===
        (FILES[best.bestMove.fc] + RANKS[best.bestMove.fr] + FILES[best.bestMove.mv.c] + RANKS[best.bestMove.mv.r]);
      out.push({
        ply: i, side: before.turn,
        san: sanForMove(before.board, played, false),
        preEval: pre, postEval: evalAfter, drop: drop,
        bestMove: best ? best.bestMove : null,
        bestScore: best ? best.bestScore : 0,
        isBest: !!isBestMove,
        classification: classifyMove(drop, before.turn, false, false, false)
      });
    }
    return out;
  }

  function report(st) {
    return chessAI.analysis.getReport(st.board, st.turn);
  }

  function hint(st, opts) {
    const o = opts || {};
    return chessAI.hint.getRecommendation(st.board, st.turn, st.castling, st.enPassant,
      { depth: o.depth || 3, timeMs: o.timeMs || 800 });
  }

  function boardToText(st) {
    let s = "";
    for (let r = 0; r < 8; r++) {
      let line = "" + (8 - r) + " ";
      for (let c = 0; c < 8; c++) line += (st.board[r][c] || ".") + " ";
      s += line + "\n";
    }
    return s + "  a b c d e f g h";
  }

  // 5 档难度配置（含 index）
  function difficultyConfigs() {
    const cfg = chessAI.opponent.config;
    return [0, 1, 2, 3, 4].map(function (i) { return Object.assign({ index: i }, cfg[i]); });
  }

  // 残局预设
  function endgamePreset(type) { return chessAI.endgame.getPresetFEN(type || "KQK"); }

  const ENDGAME_PRESETS = [
    { type: "KQK", name: "单后对单王", desc: "最基础的将杀训练：用王与后配合，把黑王逼到边角将杀。", fen: "8/8/8/4k3/8/8/4Q3/4K3 w - - 0 1" },
    { type: "KRK", name: "单车对单王", desc: "经典的车王将杀：学会用王配合车封锁与推进。", fen: "8/8/8/4k3/8/8/8/R3K3 w - - 0 1" },
    { type: "KBBK", name: "双象对单王", desc: "双象配合把王逼入角落完成将杀，考验收束技巧。", fen: "8/8/4k3/8/8/8/4K3/2B2B2 w - - 0 1" }
  ];

  // 单步复盘评分
  function analyzeSingleMove(preBoard, postBoard, side, move, piece, cfg) {
    const c = cfg || {};
    return analyzeSingleMoveFast(clone(preBoard), clone(postBoard), side, move, piece, {
      depth: c.depth || 2,
      timeMs: c.timeMs || 800,
      preserveState: c.preserveState === true
    });
  }

  const API = {
    PROVENANCE: "ykx-chess engine (assets/js/engine.js)",
    INITIAL: INITIAL, FILES: FILES, RANKS: RANKS,
    clone: clone, isWhite: isWhite, colorOf: colorOf, other: otherSide,
    genAllLegalMoves: genAllLegalMoves, makeMoveInPlace: makeMoveInPlace,
    unmakeMoveInPlace: unmakeMoveInPlace, updateCastle: updateCastleSafe,
    quickInCheck: quickInCheck, evaluate: evaluate, evaluateDetailed: evaluateDetailed,
    setNNUEWeights: setNNUEWeights, setEvalMode: setEvalMode,
    getEvalMode: function () { return evalMode; },
    nnueReady: function () { return Boolean(nnueW); },
    nnueEvaluate: function (b, sideToMove) { return nnueW ? nnueEvaluate(b, sideToMove || turn) : null; },
    chessAI: chessAI,
    initialState: initialState, legalMoves: legalMoves, moveByCoord: moveByCoord,
    applyMove: applyMove, perft: perft, perftFromInitial: perftFromInitial,
    search: search, opponentMove: opponentMove, difficultyConfig: difficultyConfig,
    difficultyConfigs: difficultyConfigs, endgamePreset: endgamePreset,
    endgamePresets: ENDGAME_PRESETS, analyzeSingleMove: analyzeSingleMove,
    positionKey: positionKey, fenFromState: fenFromState, stateFromFEN: stateFromFEN,
    sanForMove: sanForMove, normalizeSAN: normalizeSAN, findMoveBySAN: findMoveBySAN,
    buildPGN: buildPGN, parsePGN: parsePGN, analyzeGame: analyzeGame,
    report: report, hint: hint, classifyMove: classifyMove, detectOpening: detectOpening,
    formatEvalScore: formatEvalScore, formatNumber: formatNumber, formatPV: formatPV,
    buildSAN: buildSAN, moveToSAN: moveToSAN, boardToText: boardToText
  };

  root.ChessEngine = API;
  if (typeof module !== "undefined" && module.exports) { module.exports = API; }

})(typeof globalThis !== "undefined" ? globalThis : this);
