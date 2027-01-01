self.window = self;
importScripts("engine.js?v=1.33.0");
self.onmessage = function (e) {
  var d = e.data || {};
  var api = self.ChessEngine;
  var out = { id: d.id };
  try {
    var fn = api[d.method];
    if (typeof fn !== "function") { throw new Error("unknown engine method: " + d.method); }
    out.result = fn.apply(api, d.params || []);
  } catch (err) {
    out.error = String((err && err.message) || err);
  }
  self.postMessage(out);
};
