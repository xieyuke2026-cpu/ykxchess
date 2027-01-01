// Puzzle bank + course data validation — run with: node --test tests/puzzles.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../assets/js/engine.js");
const appJs = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");

function extractArray(name) {
  const match = appJs.match(new RegExp("var " + name + " = (?:/\\*__COURSES__\\*/ )?(\\[[\\s\\S]*?\\]);"));
  assert.ok(match, name + " not found in app.js");
  return JSON.parse(match[1]);
}

const PUZZLES = extractArray("PUZZLES");
const COURSES = extractArray("COURSES");

function uciOf(move) {
  return E.FILES[move.fc] + E.RANKS[move.fr] + E.FILES[move.mv.c] + E.RANKS[move.mv.r] +
    (move.mv.promote ? String(move.mv.promote).toLowerCase() : "");
}
function moveByUci(state, uci) {
  return E.legalMoves(state).find((m) => uciOf(m) === uci) || null;
}
function isMateAfter(state, move) {
  const next = E.applyMove(state, move);
  return E.legalMoves(next).length === 0 && E.quickInCheck(next.board, next.turn);
}
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function material(board) {
  let score = 0;
  for (const row of board) {
    for (const piece of row) {
      if (!piece) continue;
      const v = VALUES[piece.toLowerCase()] || 0;
      score += piece === piece.toUpperCase() ? v : -v;
    }
  }
  return score;
}

test("puzzle bank has at least 99 puzzles with unique FENs", () => {
  assert.ok(PUZZLES.length >= 99, "only " + PUZZLES.length);
  assert.equal(new Set(PUZZLES.map((p) => p.fen)).size, PUZZLES.length);
});

test("every puzzle position is legal and white to move", () => {
  for (const p of PUZZLES) {
    const st = E.stateFromFEN(p.fen);
    assert.ok(st, "bad FEN: " + p.fen);
    assert.equal(st.turn, "white", p.fen);
    assert.equal(E.quickInCheck(st.board, "black"), false, "black in check: " + p.fen);
    assert.ok(E.legalMoves(st).length > 0, p.fen);
  }
});

test("mate-in-one puzzles have a mating move (unique when solution given)", () => {
  for (const p of PUZZLES) {
    if (p.goal && p.goal !== "mate1") continue;
    const st = E.stateFromFEN(p.fen);
    const mates = E.legalMoves(st).filter((m) => isMateAfter(st, m));
    assert.ok(mates.length >= 1, "no mate: " + p.fen);
    if (p.solution) {
      assert.equal(mates.length, 1, "mate not unique: " + p.fen);
      assert.equal(uciOf(mates[0]), p.solution[0], p.fen);
    }
  }
});

test("solution sequences are legal and reach their goal", () => {
  for (const p of PUZZLES) {
    if (!p.solution) continue;
    let st = E.stateFromFEN(p.fen);
    const before = material(st.board);
    p.solution.forEach((uci, ply) => {
      const move = moveByUci(st, uci);
      assert.ok(move, p.fen + " illegal solution move " + uci + " at ply " + ply);
      st = E.applyMove(st, move);
    });
    if (p.goal === "mate1" || p.goal === "mate2") {
      assert.equal(E.legalMoves(st).length, 0, "not mate: " + p.fen);
      assert.equal(E.quickInCheck(st.board, st.turn), true, p.fen);
    }
    if (p.goal === "tactic") {
      assert.ok(material(st.board) - before >= 5,
        "tactic wins too little: " + p.fen + " gain " + (material(st.board) - before));
    }
  }
});

test("mate-in-two keys force mate against every defense", () => {
  for (const p of PUZZLES) {
    if (p.goal !== "mate2") continue;
    const st = E.stateFromFEN(p.fen);
    assert.equal(E.legalMoves(st).filter((m) => isMateAfter(st, m)).length, 0,
      "already mate in one: " + p.fen);
    const key = moveByUci(st, p.solution[0]);
    const afterKey = E.applyMove(st, key);
    for (const defense of E.legalMoves(afterKey)) {
      const replyState = E.applyMove(afterKey, defense);
      const mates = E.legalMoves(replyState).filter((m) => isMateAfter(replyState, m));
      assert.ok(mates.length >= 1,
        "no mate after defense " + uciOf(defense) + " in " + p.fen);
    }
  }
});

test("course has 20 lessons with valid demo positions and practice themes", () => {
  assert.equal(COURSES.length, 20);
  COURSES.forEach((lesson, i) => {
    assert.equal(lesson.id, "lesson-" + (i + 1), "lesson ids must be sequential for unlock order");
  });
  const titles = new Set(PUZZLES.map((p) => p.title));
  for (const lesson of COURSES) {
    assert.ok(lesson.id && lesson.title && lesson.titleEn, JSON.stringify(lesson.id));
    assert.ok(Array.isArray(lesson.steps) && lesson.steps.length >= 3, lesson.id);
    for (const step of lesson.steps) {
      assert.ok(E.stateFromFEN(step.fen), lesson.id + " bad step FEN " + step.fen);
      assert.ok(step.text && step.textEn, lesson.id + " step text missing");
    }
    assert.ok(Array.isArray(lesson.puzzleThemes) && lesson.puzzleThemes.length >= 1, lesson.id);
    for (const theme of lesson.puzzleThemes) {
      assert.ok(titles.has(theme), lesson.id + " unknown theme " + theme);
    }
  }
});

test("chapter 2 lessons 11-20: bilingual steps and 4 reused puzzles each", () => {
  const chapter2 = COURSES.slice(10);
  assert.equal(chapter2.length, 10);
  const seenIdx = new Set();
  for (const lesson of chapter2) {
    assert.equal(lesson.chapter, 2, lesson.id);
    assert.ok(lesson.intro && lesson.introEn, lesson.id + " intro bilingual");
    assert.ok(lesson.steps.length >= 4 && lesson.steps.length <= 5,
      lesson.id + " steps " + lesson.steps.length);
    assert.ok(Array.isArray(lesson.puzzleIdxs), lesson.id + " puzzleIdxs");
    assert.equal(lesson.puzzleIdxs.length, 4, lesson.id + " practice count");
    assert.equal(new Set(lesson.puzzleIdxs).size, 4, lesson.id + " practice unique");
    const titles = [];
    for (const idx of lesson.puzzleIdxs) {
      assert.ok(Number.isInteger(idx) && PUZZLES[idx], lesson.id + " bad puzzle idx " + idx);
      assert.ok(!seenIdx.has(idx), "puzzle idx reused across chapter 2: " + idx);
      seenIdx.add(idx);
      if (!titles.includes(PUZZLES[idx].title)) titles.push(PUZZLES[idx].title);
      // reused practice must have a verifiable unique solution:
      // mate-in-one keys are the only mating move; mate2/tactic keys are
      // engine-checked by the solution tests above.
      const p = PUZZLES[idx];
      if (!p.goal || p.goal === "mate1") {
        const st = E.stateFromFEN(p.fen);
        const mates = E.legalMoves(st).filter((m) => isMateAfter(st, m));
        assert.equal(mates.length, 1, lesson.id + " puzzle " + idx + " mate not unique");
      } else {
        assert.ok(Array.isArray(p.solution) && p.solution.length >= 1,
          lesson.id + " puzzle " + idx + " missing solution");
      }
    }
    assert.deepEqual(lesson.puzzleThemes, titles, lesson.id + " themes match practice titles");
  }
  assert.equal(seenIdx.size, 40);
});

test("store accepts lesson-1..20 course progress and rejects others", () => {
  const storeJs = readFileSync(new URL("../assets/js/store.js", import.meta.url), "utf8");
  const regexes = [...storeJs.matchAll(/\/(\^lesson-[^/]+)\//g)].map((m) => new RegExp(m[1]));
  assert.ok(regexes.length >= 2, "lesson whitelist regexes in store.js");
  for (const re of regexes) {
    for (let n = 1; n <= 20; n++) assert.ok(re.test("lesson-" + n), re + " rejects lesson-" + n);
    for (const bad of ["lesson-0", "lesson-21", "lesson-100", "lesson-", "lesson-x", "xlesson-1"]) {
      assert.equal(re.test(bad), false, re + " accepts " + bad);
    }
  }
});
