/* ==========================================================================
   EngineClient：把自研引擎放到 Web Worker 中执行（真实计算，不阻塞界面）
   通过 engine-worker.js 加载引擎；file:// 等场景自动回退主线程。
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
        worker = new Worker("assets/js/engine-worker.js?v=1.32.2");
        worker.onmessage = onMessage;
        worker.onerror = onError;
        mode = "worker";
        return true;
      } catch (e) { worker = null; }
    }
    return false;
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
    call: call,

    perftFromInitial: function (depth) { return call("perftFromInitial", [depth], 120000); },
    search: function (req) { return call("search", [req], 120000); },
    opponentMove: function (req) { return call("opponentMove", [req], 120000); },
    hint: function (st, opts) { return call("hint", [st, opts || {}], 60000); },
    analyzeGame: function (states, opts) { return call("analyzeGame", [states, opts || {}], 600000); },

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
