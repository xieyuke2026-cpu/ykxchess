/* 探针：在 Node 中加载 store.js，校验 SHA-256 实现与设置/账号/热迁移逻辑 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "assets/js/store.js"), "utf8");

const attrs = {};
const styleVars = {};
global.window = {
  localStorage: (() => {
    const m = {};
    return {
      getItem: (k) => (k in m ? m[k] : null),
      setItem: (k, v) => { m[k] = String(v); },
      removeItem: (k) => { delete m[k]; }
    };
  })()
};
global.document = {
  documentElement: {
    setAttribute: (k, v) => { attrs[k] = v; },
    style: { setProperty: (k, v) => { styleVars[k] = v; } }
  }
};

eval(src);

const cases = ["", "abc", "chessmarvis$salt$abc", "密码测试123", "a".repeat(200), "emojis🔥🧠"];
let bad = 0;
for (const c of cases) {
  const got = window.Store.sha256(c);
  const want = crypto.createHash("sha256").update(c, "utf8").digest("hex");
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? "OK  " : "FAIL") + " sha256 len=" + c.length + " got=" + got.slice(0, 16) + " want=" + want.slice(0, 16));
}

// 账号流程
const S = window.Store;
console.log("register:", JSON.stringify(S.register("ryan", "abcd1234", "abcd1234", "Ryan")));
console.log("dup:", JSON.stringify(S.register("ryan", "abcd1234", "abcd1234")));
console.log("badPass:", JSON.stringify(S.login("ryan", "wrong")));
console.log("login:", S.login("ryan", "abcd1234").ok);
console.log("elo:", JSON.stringify(S.applyResult("1-0", "ai", 2)));
console.log("user:", JSON.stringify(S.currentUser()));

// 设置与主题
S.setSetting("theme", "midnight");
S.setSetting("darkMode", true);
console.log("theme attrs:", JSON.stringify(attrs));
console.log("vars sample:", JSON.stringify({
  texBoard: styleVars["--tex-board"], texPanel: styleVars["--tex-panel"],
  panel: styleVars["--panel"], light: styleVars["--board-light"], boardTexO: styleVars["--board-tex-o"]
}));

// 热迁移
S.recordHeat("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
S.recordHeat("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
console.log("heatCount:", S.heatCount());

// 持久化 + 重新读取
const saved = global.window.localStorage.getItem("chessmarvis.web.v1");
console.log("persisted bytes:", saved ? saved.length : 0, "hasUser:", /"users":\[/.test(saved || ""));

// 对局库
S.addGame({ mode: "ai", difficulty: 2, result: "1-0", pgn: "1. e4 e5" });
console.log("gameLib:", S.gameLib.length, S.gameLib[0].id);

// 导出
const exp = JSON.parse(S.exportSettings());
console.log("export users masked:", exp.users[0].pass === "***", "settingsDeclared:", !!exp.settings);
console.log("import:", JSON.stringify(S.importSettings(JSON.stringify({ settings: { theme: "classic" }, gameLib: [] }))));
console.log("theme after import:", S.settings.theme);

console.log(bad === 0 ? "SHA256_ALL_PASS" : "SHA256_HAS_FAILURES(" + bad + ")");
