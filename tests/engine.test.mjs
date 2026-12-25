// Engine tests — run with: node --test tests/
// The engine is a classic script with a CommonJS export for Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../assets/js/engine.js");

const INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

test("perft from the initial position matches known node counts", () => {
  assert.equal(E.perftFromInitial(1), 20);
  assert.equal(E.perftFromInitial(2), 400);
  assert.equal(E.perftFromInitial(3), 8902);
});

test("perft on Kiwipete (castling / pins / promotions nearby)", () => {
  const st = E.stateFromFEN(
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1"
  );
  assert.ok(st);
  assert.equal(E.perft(st.board, st.turn, st.castling, st.enPassant, 1), 48);
  assert.equal(E.perft(st.board, st.turn, st.castling, st.enPassant, 2), 2039);
});

test("FEN round-trips", () => {
  const st = E.initialState();
  assert.equal(E.fenFromState(st), INITIAL_FEN);
  const parsed = E.stateFromFEN(INITIAL_FEN);
  assert.equal(E.fenFromState(parsed), INITIAL_FEN);
  assert.equal(E.stateFromFEN("not a fen"), null);
});

test("legal moves, SAN and applyMove agree on e2e4", () => {
  const st = E.initialState();
  assert.equal(E.legalMoves(st).length, 20);
  const mv = E.moveByCoord(st.board, "white", st.castling, null, "e2e4");
  assert.ok(mv);
  assert.equal(E.sanForMove(st.board, mv, true), "e4");
  const next = E.applyMove(st, mv);
  assert.equal(next.turn, "black");
  assert.equal(
    E.fenFromState(next),
    "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"
  );
  // applyMove must not mutate the input state
  assert.equal(E.fenFromState(st), INITIAL_FEN);
});

test("castling and promotion are generated", () => {
  const castle = E.stateFromFEN("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  const castles = E.legalMoves(castle).filter((m) => m.mv.castle);
  assert.equal(castles.length, 2);

  const promo = E.stateFromFEN("8/P7/8/8/8/8/k6K/8 w - - 0 1");
  const promos = E.legalMoves(promo).filter((m) => m.mv.promote);
  assert.equal(promos.length, 4);
});

test("checkmate position has no legal moves and is in check", () => {
  // Fool's mate final position, white to move and checkmated.
  const st = E.stateFromFEN(
    "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"
  );
  assert.equal(E.legalMoves(st).length, 0);
  assert.equal(E.quickInCheck(st.board, "white"), true);
});

test("search finds the mate in one (Scholar's mate pattern)", () => {
  const st = E.stateFromFEN(
    "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1"
  );
  const res = E.search({
    board: st.board,
    side: "white",
    castling: st.castling,
    enPassant: null,
    depth: 3,
    timeMs: 3000,
  });
  assert.ok(res.bestMove);
  assert.equal(E.sanForMove(st.board, res.bestMove, true), "Qxf7#");
});

test("opponentMove accepts SAN-string and coordinate history", () => {
  const st = E.initialState();
  const e4 = E.moveByCoord(st.board, "white", st.castling, null, "e2e4");
  const after = E.applyMove(st, e4);
  for (const history of [
    ["e2e4"],
    [{ from: { r: 6, c: 4 }, to: { r: 4, c: 4 } }],
    [e4],
    [],
  ]) {
    const res = E.opponentMove({
      board: after.board,
      side: "black",
      castling: after.castling,
      enPassant: after.enPassant,
      difficulty: 0,
      moveHistory: history,
    });
    assert.ok(res.move, `history form failed: ${JSON.stringify(history)}`);
  }
});

test("PGN build/parse round-trips a short game", () => {
  const parsed = E.parsePGN("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *");
  assert.equal(parsed.error, null);
  assert.deepEqual(
    parsed.moves.map((m) => m.san),
    ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"]
  );
  assert.equal(parsed.moves[0].coord, "e2e4");
  const pgn = E.buildPGN(parsed.moves, { result: "*" });
  assert.match(pgn, /\[Event "ykx-chess Game"\]/);
  assert.match(pgn, /1\. e4 e5/);
});

test("difficulty configs cover five levels", () => {
  const list = E.difficultyConfigs();
  assert.equal(list.length, 5);
  assert.deepEqual(
    list.map((d) => d.label),
    ["入门", "简单", "普通", "困难", "大师"]
  );
  for (const d of list) {
    assert.ok(d.depth >= 1 && d.timeMs >= 100);
  }
});

test("endgame presets are valid FEN with white to move", () => {
  assert.equal(E.endgamePresets.length, 3);
  for (const preset of E.endgamePresets) {
    const st = E.stateFromFEN(preset.fen);
    assert.ok(st, preset.type);
    assert.equal(st.turn, "white");
    assert.ok(E.legalMoves(st).length > 0);
  }
});
