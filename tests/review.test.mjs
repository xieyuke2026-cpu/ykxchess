// Review tests — run with: node --test tests/review.test.mjs
// review.js is a classic script with a CommonJS export for Node (like engine.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const R = require("../assets/js/review.js");

// 一局带转折的样本分析（白方视角 cp，drop = 走棋方损失）
const GAME = [
  { ply: 0, side: "white", san: "e4",   preEval: 20,   postEval: 30,   drop: 0,    bestMove: "e4",   isBest: true },
  { ply: 1, side: "black", san: "e5",   preEval: 30,   postEval: 25,   drop: 5,    bestMove: "c5",   isBest: false },
  { ply: 2, side: "white", san: "Nf3",  preEval: 25,   postEval: 40,   drop: -15,  bestMove: "Nf3",  isBest: true },
  { ply: 3, side: "black", san: "d6",   preEval: 40,   postEval: 120,  drop: 80,   bestMove: "Nc6",  isBest: false },
  { ply: 4, side: "white", san: "d4",   preEval: 120,  postEval: 150,  drop: -30,  bestMove: "Bc4",  isBest: false },
  { ply: 5, side: "black", san: "exd4", preEval: 150,  postEval: 320,  drop: 170,  bestMove: "Nf6",  isBest: false },
  { ply: 6, side: "white", san: "Qxd4", preEval: 320,  postEval: -450, drop: 770,  bestMove: "Nxd4", isBest: false },
  { ply: 7, side: "black", san: "Nc6",  preEval: -450, postEval: -480, drop: 30,   bestMove: "Nc6",  isBest: true },
];

test("classifyDrop thresholds and bilingual labels", () => {
  assert.equal(R.classifyDrop(300).key, "blunder");
  assert.equal(R.classifyDrop(9999).key, "blunder");
  assert.equal(R.classifyDrop(299).key, "mistake");
  assert.equal(R.classifyDrop(150).key, "mistake");
  assert.equal(R.classifyDrop(149).key, "inaccuracy");
  assert.equal(R.classifyDrop(60).key, "inaccuracy");
  assert.equal(R.classifyDrop(59).key, "good");
  assert.equal(R.classifyDrop(0).key, "good");
  assert.equal(R.classifyDrop(-200).key, "good"); // 走完变好不是失误
  assert.equal(R.classifyDrop(NaN).key, "good");
  assert.equal(R.classifyDrop(undefined).key, "good");
  for (const drop of [400, 200, 100, 10]) {
    const c = R.classifyDrop(drop);
    assert.ok(c.labelZh && c.labelEn, "both labels present");
  }
  assert.equal(R.classifyDrop(400).labelZh, "失误");
  assert.equal(R.classifyDrop(400).labelEn, "Blunder");
});

test("turningPoints picks largest swings, sorted, with classification", () => {
  const tp = R.turningPoints(GAME);
  assert.equal(tp.length, 3); // default n=3
  assert.deepEqual(tp.map((t) => t.ply), [6, 5, 3]);
  assert.equal(tp[0].san, "Qxd4");
  assert.equal(tp[0].drop, 770);
  assert.equal(tp[0].classification.key, "blunder");
  assert.equal(tp[1].classification.key, "mistake");
  assert.equal(tp[2].classification.key, "inaccuracy");

  assert.equal(R.turningPoints(GAME, 1).length, 1);
  assert.equal(R.turningPoints(GAME, 99).length, GAME.length);
  assert.deepEqual(R.turningPoints(GAME, 0), []);
  assert.deepEqual(R.turningPoints([], 3), []);
  assert.deepEqual(R.turningPoints(null), []);
});

test("turningPoints falls back to pre/post diff and breaks ties by earlier ply", () => {
  const noDrop = [
    { ply: 0, side: "white", san: "a3", preEval: 0, postEval: -200 },   // 白丢 200
    { ply: 1, side: "black", san: "a6", preEval: -200, postEval: 0 },   // 黑丢 200
    { ply: 2, side: "white", san: "b3", preEval: 0, postEval: 50 },
  ];
  const tp = R.turningPoints(noDrop, 2);
  assert.deepEqual(tp.map((t) => t.ply), [0, 1]); // 同摆动早步优先
  assert.equal(tp[0].drop, 200);
  assert.equal(tp[1].drop, 200);
  // 负 drop（走出大优势）也是转折点
  const gain = R.turningPoints([{ ply: 4, side: "white", san: "Qh5", drop: -500 }], 1);
  assert.equal(gain[0].swing, 500);
  assert.equal(gain[0].classification.key, "good");
});

test("turningPoints does not mutate the input", () => {
  const copy = GAME.map((g) => ({ ...g }));
  R.turningPoints(GAME, 3);
  assert.deepEqual(GAME, copy);
});

test("scoreCurve starts at 0 and clamps to ±1000", () => {
  assert.deepEqual(R.scoreCurve([]), [0]);
  assert.deepEqual(R.scoreCurve(null), [0]);
  const curve = R.scoreCurve(GAME);
  assert.equal(curve.length, GAME.length + 1);
  assert.equal(curve[0], 0);
  assert.equal(curve[1], 30);
  assert.equal(curve[7], -450);
  const mate = R.scoreCurve([
    { postEval: 89995 }, { postEval: -89995 }, { postEval: 123.6 },
  ]);
  assert.deepEqual(mate, [0, 1000, -1000, 124]);
  // 缺失 postEval 时沿用上一点，曲线不断裂
  assert.deepEqual(R.scoreCurve([{ postEval: 80 }, {}, { preEval: -40 }]), [0, 80, 80, -40]);
});

test("explainMove gives bilingual rotating commentary with best-move hint", () => {
  const blunder = GAME[6];
  const zh = R.explainMove(blunder, "zh");
  assert.match(zh, /4\. Qxd4/);
  assert.match(zh, /Nxd4/); // 最佳着提示
  const en = R.explainMove(blunder, "en");
  assert.match(en, /4\. Qxd4/);
  assert.match(en, /Nxd4/);
  assert.notEqual(zh, en);
  assert.equal(R.explainMove(blunder), zh); // 默认中文
  assert.equal(R.explainMove(blunder, "en-US"), en);

  // 句式按 ply 轮换：同类失误、不同 ply 不重样
  const variants = [0, 1, 2].map((ply) =>
    R.explainMove({ ply, side: "white", san: "Qxd4", drop: 500 }, "zh"));
  assert.equal(new Set(variants).size, 3);
  // 同一 ply 结果可复现
  assert.equal(R.explainMove(blunder, "zh"), zh);

  // isBest 时不给最佳着提示；黑方步号带 …
  const best = R.explainMove(GAME[7], "zh");
  assert.match(best, /4… Nc6/);
  assert.doesNotMatch(best, /推荐|换成/);
  // 负 drop 大幅变好走 gain 句式
  assert.match(R.explainMove({ ply: 8, side: "white", san: "Qh5", drop: -400 }, "en"), /5\. Qh5/);
  assert.equal(R.explainMove(null, "zh"), "");
});

test("explainMove formats engine coordinate bestMove objects", () => {
  const item = {
    ply: 2, side: "white", san: "Qh5", drop: 400,
    bestMove: { fc: 6, fr: 7, mv: { c: 5, r: 5 } }, // g1f3
  };
  assert.match(R.explainMove(item, "zh"), /g1f3/);
  const promo = { ...item, bestMove: { fc: 4, fr: 1, mv: { c: 4, r: 0, promote: "Q" } } };
  assert.match(R.explainMove(promo, "en"), /e7e8q/);
  assert.equal(R.bestMoveText({ bestSan: "Nf3", bestMove: "g1f3" }), "Nf3");
  assert.equal(R.bestMoveText({}), "");
});

test("summarize counts per side, estimates accuracy, explains turning points", () => {
  const s = R.summarize(GAME, "zh");
  assert.equal(s.white.moves, 4);
  assert.equal(s.black.moves, 4);
  assert.deepEqual(s.white.counts, { blunder: 1, mistake: 0, inaccuracy: 0, good: 3 });
  assert.deepEqual(s.black.counts, { blunder: 0, mistake: 1, inaccuracy: 1, good: 2 });
  // 白方一个大失误，准确率应低于黑方
  assert.ok(s.white.accuracy < s.black.accuracy);
  assert.ok(s.white.accuracy > 0 && s.black.accuracy <= 100);
  assert.equal(s.turningPoints.length, 3);
  assert.equal(s.turningPoints[0].san, "Qxd4");
  assert.match(s.turningPoints[0].explanation, /Qxd4/);
  assert.match(s.text, /白方准确率约/);
  assert.match(s.text, /黑方准确率约/);
  assert.match(s.text, /转折点/);
  assert.match(s.text, /Qxd4/);

  const en = R.summarize(GAME, "en");
  assert.match(en.text, /White: accuracy/);
  assert.match(en.text, /Turning points:/);

  // 全好着准确率接近满分；空对局不崩
  const clean = R.summarize([{ ply: 0, side: "white", san: "e4", drop: 0 }], "zh");
  assert.equal(clean.white.accuracy, 100);
  assert.equal(clean.black.accuracy, null);
  const empty = R.summarize([], "zh");
  assert.equal(empty.white.moves, 0);
  assert.deepEqual(empty.turningPoints, []);
  assert.ok(empty.text.length > 0);
});

test("analysisBudget adapts depth/time to game length and cores", () => {
  // 短局 + 常规核数：满预算
  assert.deepEqual(R.analysisBudget(20, 4), { depth: 4, timeMs: 600 });
  // 步数多降深度与时间
  const long = R.analysisBudget(120, 4);
  assert.ok(long.depth < 4 && long.timeMs < 600);
  // 核少降深度
  const lowCore = R.analysisBudget(20, 2);
  assert.ok(lowCore.depth < 4 && lowCore.timeMs < 600);
  assert.ok(R.analysisBudget(120, 1).depth >= 2); // 下限保底
  // 多核只加时间、不超现有上限
  const many = R.analysisBudget(20, 16);
  assert.equal(many.depth, 4);
  assert.ok(many.timeMs > 600 && many.timeMs <= 800);
  // 核数缺失按 4 核估
  assert.deepEqual(R.analysisBudget(20, undefined), R.analysisBudget(20, 4));
  assert.deepEqual(R.analysisBudget(20, NaN), R.analysisBudget(20, 4));
  // 单调性：步数越多预算不增；核越少预算不增
  let prev = Infinity;
  for (const plies of [0, 30, 31, 60, 61, 100, 101, 300]) {
    const b = R.analysisBudget(plies, 4);
    assert.ok(b.depth * 10000 + b.timeMs <= prev, `plies=${plies}`);
    prev = b.depth * 10000 + b.timeMs;
  }
  prev = -Infinity;
  for (const cores of [1, 2, 4, 8, 16]) {
    const b = R.analysisBudget(50, cores);
    assert.ok(b.depth * 10000 + b.timeMs >= prev, `cores=${cores}`);
    prev = b.depth * 10000 + b.timeMs;
  }
  // 异常输入不崩
  assert.ok(R.analysisBudget(-5, 0).depth >= 2);
  assert.ok(R.analysisBudget("x", "y").timeMs >= 100);
});
