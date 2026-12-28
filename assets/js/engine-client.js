/* ==========================================================================
   EngineClient：把自研引擎放到 Web Worker 中执行（真实计算，不阻塞界面）
   引擎源码来自 assets/js/engine-src.js 暴露的 window.__ENGINE_SRC__，
   通过 Blob 生成 Worker —— 因此在 file:// 双击打开的场景下同样可用。
   ========================================================================== */
(function () {
  "use strict";

  var worker = null;
  var mode = "main";           // worker | main
  var seq = 0;
  var pending = {};
  var queue = [];
  var busy = false;

  function boot() {
    if (typeof Worker === "undefined") { return false; }
    if (window.location.protocol !== "file:") {
      try {
        worker = new Worker("assets/js/engine-worker.js?v=1.28.1");
        worker.onmessage = onMessage;
        worker.onerror = onError;
        mode = "worker";
        return true;
      } catch (e) { worker = null; }
    }
    var src = window.__ENGINE_SRC__;
    if (!src) { return false; }
    try {
      var body =
        "self.window = self;\n" + src + "\n" +
        ";self.onmessage = function (e) {\n" +
        "  var d = e.data || {};\n" +
        "  var api = self.ChessEngine;\n" +
        "  var out = { id: d.id };\n" +
        "  try {\n" +
        "    var fn = api[d.method];\n" +
        "    if (typeof fn !== 'function') { throw new Error('未知引擎方法: ' + d.method); }\n" +
        "    out.result = fn.apply(api, d.params || []);\n" +
        "  } catch (err) {\n" +
        "    out.error = String((err && err.message) || err);\n" +
        "  }\n" +
        "  self.postMessage(out);\n" +
        "};";
      var url = URL.createObjectURL(new Blob([body], { type: "application/javascript" }));
      worker = new Worker(url);
      worker.onmessage = onMessage;
      worker.onerror = onError;
      mode = "worker";
      return true;
    } catch (e) {
      worker = null;
      mode = "main";
      return false;
    }
  }

  function onMessage(e) {
    var d = e.data || {};
    var job = pending[d.id];
    if (!job) { return; }
    delete pending[d.id];
    if (d.error) { job.reject(new Error(d.error)); }
    else { job.resolve(d.result); }
    pump();
  }

  function onError(e) {
    var err = new Error("引擎 Worker 异常：" + (e && (e.message || e.type) || "unknown"));
    Object.keys(pending).forEach(function (id) { pending[id].reject(err); delete pending[id]; });
    busy = false;
    // 退回到主线程执行，功能不中断
    try { worker.terminate(); } catch (e2) { /* ignore */ }
    worker = null;
    mode = "main";
    pump();
  }

  function pump() {
    if (busy || queue.length === 0) { return; }
    var job = queue.shift();
    busy = true;
    if (mode === "worker" && worker) {
      pending[job.id] = job;
      worker.postMessage({ id: job.id, method: job.method, params: job.params });
      if (job.timeoutMs) {
        job.timer = setTimeout(function () {
          if (pending[job.id]) {
            delete pending[job.id];
            busy = false;
            job.reject(new Error("引擎计算超时（" + job.timeoutMs + "ms）：" + job.method));
            pump();
          }
        }, job.timeoutMs);
      }
      var origResolve = job.resolve, origReject = job.reject;
      job.resolve = function (v) { clearTimeout(job.timer); busy = false; origResolve(v); };
      job.reject = function (er) { clearTimeout(job.timer); busy = false; origReject(er); };
    } else {
      // 主线程兜底：延后一拍，避免与渲染争抢
      setTimeout(function () {
        try {
          var api = window.ChessEngine;
          if (!api || typeof api[job.method] !== "function") { throw new Error("主线程引擎不可用: " + job.method); }
          var r = api[job.method].apply(api, job.params);
          job.resolve(r);
        } catch (err) {
          job.reject(err);
        }
        busy = false;
        pump();
      }, 0);
    }
  }

  function call(method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      queue.push({
        id: "j" + (++seq),
        method: method,
        params: params || [],
        resolve: resolve,
        reject: reject,
        timeoutMs: timeoutMs || 0
      });
      pump();
    });
  }

  /* ---------------- 便捷封装 ---------------- */

  var EngineClient = {
    get mode() { return mode; },
    init: function () { return boot(); },
    call: call,
    isReady: function () { return !!(mode === "worker" || (window.ChessEngine && window.ChessEngine.initialState)); },

    initialState: function () { return call("initialState"); },
    legalMoves: function (st) { return call("legalMoves", [st]); },
    applyMove: function (st, mv) { return call("applyMove", [st, mv]); },
    sanForMove: function (board, mv, checkSuffix) { return call("sanForMove", [board, mv, checkSuffix !== false]); },
    normalizeSAN: function (san) { return call("normalizeSAN", [san]); },
    moveByCoord: function (b, side, rights, ep, coord) { return call("moveByCoord", [b, side, rights, ep, coord]); },
    perftFromInitial: function (depth) { return call("perftFromInitial", [depth], 120000); },
    perft: function (b, side, rights, ep, depth) { return call("perft", [b, side, rights, ep, depth], 120000); },
    search: function (req) { return call("search", [req], 120000); },
    opponentMove: function (req) { return call("opponentMove", [req], 120000); },
    report: function (st) { return call("report", [st]); },
    hint: function (st, opts) { return call("hint", [st, opts || {}], 60000); },
    analyzeSingleMove: function (preBoard, postBoard, side, move, piece, cfg) {
      return call("analyzeSingleMove", [preBoard, postBoard, side, move, piece, cfg || {}], 120000);
    },
    analyzeGame: function (states, opts) { return call("analyzeGame", [states, opts || {}], 600000); },
    stateFromFEN: function (fen) { return call("stateFromFEN", [fen]); },
    fenFromState: function (st) { return call("fenFromState", [st]); },
    positionKey: function (st) { return call("positionKey", [st]); },
    buildPGN: function (records, meta) { return call("buildPGN", [records, meta || {}]); },
    parsePGN: function (text) { return call("parsePGN", [text]); },
    classifyMove: function (drop, side, isBest, brilliant, missed) { return call("classifyMove", [drop, side, isBest, brilliant, missed]); },
    formatEvalScore: function (cp) { return call("formatEvalScore", [cp]); },
    detectOpening: function (records) { return call("detectOpening", [records]); },
    difficultyConfigs: function () { return call("difficultyConfigs", []); },
    endgamePresets: function () { return Promise.resolve(window.ChessEngine ? window.ChessEngine.endgamePresets : []); },
    boardToText: function (st) { return call("boardToText", [st]); },
    STATIC: {
      get initial() { return window.ChessEngine ? window.ChessEngine.INITIAL : null; },
      get engine() { return window.ChessEngine; }
    },

    /** 引擎自检：perft 基线 d1-4 必须完全一致 */
    selfTest: function () {
      var baseline = [20, 400, 8902, 197281];
      var out = [];
      var chain = Promise.resolve();
      baseline.forEach(function (want, i) {
        chain = chain.then(function () {
          return EngineClient.perftFromInitial(i + 1).then(function (got) {
            out.push({ depth: i + 1, want: want, got: got, ok: got === want });
          });
        });
      });
      return chain.then(function () {
        return { mode: mode, results: out, ok: out.every(function (r) { return r.ok; }) };
      });
    }
  };

  window.EngineClient = EngineClient;
  boot();
})();
