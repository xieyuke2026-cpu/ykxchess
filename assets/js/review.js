/*!
 * ykx-chess — AI 复盘优化（纯函数层）
 * ------------------------------------------------------------------
 * 输入是引擎 analyzeGame(states, { depth, timeMs }) 的逐着结果数组，
 * 每项含 ply / side / san / preEval / postEval / drop / bestMove /
 * bestScore / isBest / classification。preEval、postEval 为白方视角
 * 的厘兵（cp，正数白优）；drop 为走棋方损失的 cp（正数 = 变差）。
 *
 * 本文件只做纯计算：分级、转折点、评分曲线、双语解说、整局总结、
 * 分析预算。不碰 DOM、不调引擎，浏览器（全局 Review）与 Node 测试
 * 共用，导出模式与 engine.js 一致。
 */

;(function (root) {
  "use strict";

  /* ================= 分级 ================= */

  // 阈值（cp）：与引擎 classifyMove 的旧阈值（>300/>150/>50）不同，
  // 这里按复盘口径取整：≥300 失误 / 150–299 错着 / 60–149 不精确 / <60 好着。
  var LABELS = {
    blunder:    { key: "blunder",    labelZh: "失误",   labelEn: "Blunder" },
    mistake:    { key: "mistake",    labelZh: "错着",   labelEn: "Mistake" },
    inaccuracy: { key: "inaccuracy", labelZh: "不精确", labelEn: "Inaccuracy" },
    good:       { key: "good",       labelZh: "好着",   labelEn: "Good" }
  };

  function classifyDrop(dropCp) {
    var d = Number(dropCp);
    if (!isFinite(d)) d = 0; // 缺失/异常按无损失处理，不误报失误
    if (d >= 300) return LABELS.blunder;
    if (d >= 150) return LABELS.mistake;
    if (d >= 60) return LABELS.inaccuracy;
    return LABELS.good; // 含负数（走完反而变好）
  }

  // 单步损失 cp：优先用引擎给的 drop，缺失时由 pre/post 差按走棋方推导。
  function moveDrop(item) {
    if (!item) return 0;
    var d = Number(item.drop);
    if (isFinite(d)) return d;
    var pre = Number(item.preEval), post = Number(item.postEval);
    if (isFinite(pre) && isFinite(post)) {
      return item.side === "black" ? post - pre : pre - post;
    }
    return 0;
  }

  /* ================= 转折点 ================= */

  // 评分摆动最大的 n 步（默认 3），按摆动降序、同摆动早步优先。
  // 摆动取 |drop|（含走出大优势的负 drop）；drop 缺失时退回 |post-pre|。
  // 返回项保留 side/bestMove/isBest，可直接喂给 explainMove。
  function turningPoints(analysis, n) {
    if (!Array.isArray(analysis) || analysis.length === 0) return [];
    var count = (n === undefined || n === null) ? 3 : Math.floor(Number(n));
    if (!isFinite(count) || count <= 0) return [];
    return analysis
      .map(function (item, idx) {
        var drop = moveDrop(item);
        var swing = Math.abs(drop);
        if (!isFinite(Number(item && item.drop))) {
          var pre = Number(item && item.preEval), post = Number(item && item.postEval);
          if (isFinite(pre) && isFinite(post)) swing = Math.abs(post - pre);
        }
        return {
          ply: (item && isFinite(Number(item.ply))) ? Number(item.ply) : idx,
          side: item && item.side === "black" ? "black" : "white",
          san: (item && item.san) || "",
          drop: drop,
          swing: swing,
          classification: classifyDrop(drop),
          bestMove: (item && item.bestMove) || null,
          bestSan: (item && item.bestSan) || null,
          isBest: !!(item && item.isBest)
        };
      })
      .sort(function (a, b) { return (b.swing - a.swing) || (a.ply - b.ply); })
      .slice(0, count);
  }

  /* ================= 评分曲线 ================= */

  // 每步走完后的白方视角 cp，clamp 到 ±1000（将杀分不会把曲线拉爆），
  // 数组含起始 0，长度 = 步数 + 1，可直接喂给折线图。
  // postEval 缺失时退回 preEval，再缺失则沿用上一点（曲线不断裂）。
  function scoreCurve(analysis) {
    var curve = [0];
    if (!Array.isArray(analysis)) return curve;
    var last = 0;
    for (var i = 0; i < analysis.length; i++) {
      var item = analysis[i] || {};
      var v = Number(item.postEval);
      if (!isFinite(v)) v = Number(item.preEval);
      if (isFinite(v)) last = Math.max(-1000, Math.min(1000, Math.round(v)));
      curve.push(last);
    }
    return curve;
  }

  /* ================= 解说 ================= */

  var FILES = "abcdefgh";

  // bestMove 可能是 SAN 字符串、{ san } 或引擎坐标对象 { fc, fr, mv:{c,r,promote} }。
  function bestMoveText(item) {
    if (!item) return "";
    if (item.bestSan) return String(item.bestSan);
    var bm = item.bestMove;
    if (!bm) return "";
    if (typeof bm === "string") return bm;
    if (bm.san) return String(bm.san);
    if (isFinite(bm.fc) && isFinite(bm.fr) && bm.mv && isFinite(bm.mv.c) && isFinite(bm.mv.r)) {
      var s = FILES[bm.fc] + (8 - bm.fr) + FILES[bm.mv.c] + (8 - bm.mv.r);
      if (bm.mv.promote) s += String(bm.mv.promote).toLowerCase();
      return s;
    }
    return "";
  }

  function moveLabel(item) {
    var ply = isFinite(Number(item && item.ply)) ? Number(item.ply) : 0;
    var num = Math.floor(ply / 2) + 1;
    return num + (item && item.side === "black" ? "…" : ".");
  }

  // 每类多套句式，按 ply 取模轮换，同一局里相邻步不重样、结果可复现。
  // 占位符：{move} 步号 {san} 走法 {side} 方名 {pawns} 损失兵数
  var TEMPLATES = {
    zh: {
      best: [
        "{move} {san} 正是引擎首选，{side}找得很准。",
        "{move} {san} 和引擎想到一块去了，这步没毛病。",
        "{move} {san} 是局面里的最佳解，{side}算到了。"
      ],
      gain: [
        "{move} {san} 一下把局面扳了过来，{side}抓住机会了。",
        "{move} {san} 走完评估明显倒向{side}，这是转折的一手。",
        "{move} {san} 很有分量，对方接下来会很难受。"
      ],
      good: [
        "{move} {san} 走得很稳，局面没有被让出去。",
        "{move} {san} 是扎实的一着，评估基本保持住了。",
        "{move} {san} 处理得不错，没给对方留下明显机会。"
      ],
      inaccuracy: [
        "{move} {san} 稍欠精确，局面悄悄滑走了一点（约 {pawns} 个兵）。",
        "{move} {san} 不算错，但{side}本可以压得更紧一些。",
        "{move} {san} 让优势松动了一点，约 {pawns} 个兵的差距。"
      ],
      mistake: [
        "{move} {san} 是个明显错着，{side}一下丢了约 {pawns} 个兵的局面。",
        "{move} {san} 走偏了，评估掉得有点多（约 {pawns} 个兵）。",
        "{move} {san} 给了对方反扑的机会，{side}要开始补救了。"
      ],
      blunder: [
        "{move} {san} 是严重失误，{side}的局面一下崩了约 {pawns} 个兵。",
        "{move} {san} 这步太伤了，评估直接跳水（约 {pawns} 个兵）。",
        "{move} {san} 几乎把整局送了出去，{side}后面只能苦撑。"
      ],
      hint: [
        "这里引擎更推荐 {best}。",
        "换成 {best} 会稳得多，值得回头看看。"
      ]
    },
    en: {
      best: [
        "{move} {san} is exactly the engine's top choice — well found by {side}.",
        "{move} {san} matches the engine's pick; nothing to fault here.",
        "{move} {san} is the best move in the position, and {side} spotted it."
      ],
      gain: [
        "{move} {san} swings the game toward {side} — a real turning point.",
        "{move} {san} grabs the initiative; the evaluation jumps for {side}.",
        "{move} {san} is a heavy blow, and the opponent will feel it."
      ],
      good: [
        "{move} {san} is solid and gives nothing away.",
        "{move} {san} keeps the evaluation where it was — a steady move.",
        "{move} {san} is handled well, with no clear chances conceded."
      ],
      inaccuracy: [
        "{move} {san} is slightly imprecise, letting about {pawns} pawns slip.",
        "{move} {san} is not wrong, but {side} could have pressed harder.",
        "{move} {san} loosens the grip a little, roughly {pawns} pawns' worth."
      ],
      mistake: [
        "{move} {san} is a clear mistake, costing {side} about {pawns} pawns.",
        "{move} {san} goes astray and the evaluation drops by roughly {pawns} pawns.",
        "{move} {san} hands the opponent counterplay; {side} has repairs to make."
      ],
      blunder: [
        "{move} {san} is a serious blunder — {side}'s position collapses by about {pawns} pawns.",
        "{move} {san} is very costly, with the evaluation plunging roughly {pawns} pawns.",
        "{move} {san} nearly throws the game away; {side} is left hanging on."
      ],
      hint: [
        "The engine preferred {best} here.",
        "{best} would have been much safer — worth a second look."
      ]
    }
  };

  function pick(list, ply) {
    var i = ((Math.floor(Number(ply)) || 0) % list.length + list.length) % list.length;
    return list[i];
  }

  function explainMove(item, lang) {
    if (!item) return "";
    var en = typeof lang === "string" && lang.toLowerCase().indexOf("en") === 0;
    var t = en ? TEMPLATES.en : TEMPLATES.zh;
    var drop = moveDrop(item);
    var key = classifyDrop(drop).key;
    var kind = item.isBest ? "best" : (drop <= -100 ? "gain" : key);
    var side = item.side === "black"
      ? (en ? "Black" : "黑方")
      : (en ? "White" : "白方");
    var text = pick(t[kind], item.ply)
      .replace("{move}", moveLabel(item))
      .replace("{san}", item.san || "?")
      .replace(/\{side\}/g, side)
      .replace("{pawns}", (Math.max(0, drop) / 100).toFixed(1));
    var best = bestMoveText(item);
    if (best && !item.isBest) {
      text += (en ? " " : "") + pick(t.hint, item.ply).replace("{best}", best);
    }
    return text;
  }

  /* ================= 整局总结 ================= */

  // 准确率估算：单步分 = 100·e^(−max(0,drop)/350)，取平均。
  // drop 0→100、60→84、150→65、300→42；只作相对参考，不是棋力评级。
  function moveAccuracy(drop) {
    return 100 * Math.exp(-Math.max(0, drop) / 350);
  }

  function summarize(analysis, lang) {
    var en = typeof lang === "string" && lang.toLowerCase().indexOf("en") === 0;
    var sides = {
      white: { moves: 0, counts: { blunder: 0, mistake: 0, inaccuracy: 0, good: 0 }, accuracy: null, averageDrop: 0 },
      black: { moves: 0, counts: { blunder: 0, mistake: 0, inaccuracy: 0, good: 0 }, accuracy: null, averageDrop: 0 }
    };
    var accSum = { white: 0, black: 0 }, dropSum = { white: 0, black: 0 };
    var list = Array.isArray(analysis) ? analysis : [];
    list.forEach(function (item) {
      var side = item && item.side === "black" ? "black" : "white";
      var drop = moveDrop(item);
      sides[side].moves++;
      sides[side].counts[classifyDrop(drop).key]++;
      accSum[side] += moveAccuracy(drop);
      dropSum[side] += Math.max(0, drop);
    });
    ["white", "black"].forEach(function (side) {
      if (sides[side].moves > 0) {
        sides[side].accuracy = Math.round((accSum[side] / sides[side].moves) * 10) / 10;
        sides[side].averageDrop = Math.round(dropSum[side] / sides[side].moves);
      }
    });

    var points = turningPoints(list, 3).map(function (tp) {
      return {
        ply: tp.ply, side: tp.side, san: tp.san, drop: tp.drop,
        classification: tp.classification,
        explanation: explainMove(tp, lang)
      };
    });

    function sideLine(side) {
      var s = sides[side], c = s.counts;
      if (en) {
        return (side === "white" ? "White" : "Black") + ": accuracy ~" +
          (s.accuracy === null ? "—" : s.accuracy + "%") +
          " (blunders " + c.blunder + ", mistakes " + c.mistake +
          ", inaccuracies " + c.inaccuracy + ", good " + c.good + ")";
      }
      return (side === "white" ? "白方" : "黑方") + "准确率约 " +
        (s.accuracy === null ? "—" : s.accuracy + "%") +
        "（失误 " + c.blunder + " · 错着 " + c.mistake +
        " · 不精确 " + c.inaccuracy + " · 好着 " + c.good + "）";
    }

    var lines = [sideLine("white"), sideLine("black")];
    if (points.length) {
      lines.push(en ? "Turning points:" : "转折点：");
      points.forEach(function (p) { lines.push(p.explanation); });
    }

    return {
      white: sides.white,
      black: sides.black,
      turningPoints: points,
      text: lines.join("\n")
    };
  }

  /* ================= 分析预算 ================= */

  // 深度/时间自适应：步数越多、核越少，预算越低，护低端设备不卡死。
  // 上限对齐现有复盘（depth 4 / 800ms），下限 depth 2 保证结论可用。
  // hardwareConcurrency 缺失（部分浏览器不提供）时按 4 核估。
  function analysisBudget(plies, hardwareConcurrency) {
    var p = Math.max(0, Math.floor(Number(plies)) || 0);
    var cores = Math.floor(Number(hardwareConcurrency));
    if (!isFinite(cores) || cores <= 0) cores = 4;

    var depth, timeMs;
    if (p <= 30)      { depth = 4; timeMs = 600; }
    else if (p <= 60) { depth = 4; timeMs = 400; }
    else if (p <= 100){ depth = 3; timeMs = 300; }
    else              { depth = 3; timeMs = 200; }

    if (cores <= 2) {
      depth = Math.max(2, depth - 1);
      timeMs = Math.round(timeMs * 0.6 / 50) * 50;
    } else if (cores >= 8) {
      timeMs = Math.min(800, Math.round(timeMs * 1.25 / 50) * 50);
    }
    return { depth: depth, timeMs: Math.max(100, timeMs) };
  }

  var API = {
    classifyDrop: classifyDrop,
    turningPoints: turningPoints,
    scoreCurve: scoreCurve,
    explainMove: explainMove,
    summarize: summarize,
    analysisBudget: analysisBudget,
    bestMoveText: bestMoveText
  };

  root.Review = API;
  if (typeof module !== "undefined" && module.exports) { module.exports = API; }

})(typeof globalThis !== "undefined" ? globalThis : this);
