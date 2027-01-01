/* ==========================================================================
   Store：设置 / 账号 / 对局库 / 开局热迁移记录
   说明：数据先保存在本机浏览器（localStorage）；登录云端账号后由 cloud.js
   同步到 Cloudflare D1。未登录云端时账号为本地模拟账号，不联网。
   ========================================================================== */
(function () {
  "use strict";

  /* ---------------- 素材表（棋盘主题 / 棋子套装 / 头像） ---------------- */

  var BOARD_THEMES = [
    { id: "wood", label: "木纹", detail: "ambientCG 橡木贴图", light: "#e4c79a", dark: "#9c6b3c", accent: "#d08b3f", tex: "tex_wood092", texOp: 0.72, panel: "tex_wood062" },
    { id: "marble", label: "大理石", detail: "ambientCG 大理石贴图", light: "#e9e9e6", dark: "#767b82", accent: "#8d9aa6", tex: "tex_marble016", texOp: 0.55, panel: "tex_marble006" },
    { id: "leather", label: "皮革", detail: "ambientCG 皮革贴图", light: "#d6c2a6", dark: "#5b3d28", accent: "#b07a4a", tex: "tex_leather008", texOp: 0.70, panel: "tex_leather008" },
    { id: "midnight", label: "午夜", detail: "织物贴图 · 冷调", light: "#7d9bb5", dark: "#34556b", accent: "#5a8bb0", tex: "tex_fabric066", texOp: 0.42, panel: "tex_fabric066" },
    { id: "classic", label: "经典", detail: "原版经典双色", light: "#f0d9b5", dark: "#b58863", accent: "#b58863", tex: null, texOp: 0, panel: "tex_marble016" }
  ];

  var PIECE_SETS = [
    { id: "chessnut", label: "Chessnut", license: "Apache-2.0" },
    { id: "rhosgfx", label: "RhosGFX", license: "CC0" },
    { id: "fantasy", label: "Fantasy", license: "MIT" },
    { id: "kiwensuwi", label: "Kiwen Suwi", license: "CC BY 4.0" },
    { id: "celtic", label: "Celtic", license: "MIT" },
    { id: "spatial", label: "Spatial", license: "MIT" },
    { id: "firi", label: "Firi", license: "CC BY 4.0" }
  ];

  var AVATAR_CODEPOINTS = ["1F916", "1F9E0", "1F525", "1F4A1", "1F9EA", "1F4CA", "1F3C6", "1F40E", "1F3AF", "265F"];

  var TIME_OPTIONS = [
    { minutes: 0, label: "不限时", sub: "自由思考" },
    { minutes: 3, label: "3 分钟", sub: "快棋" },
    { minutes: 5, label: "5 分钟", sub: "快棋" },
    { minutes: 10, label: "10 分钟", sub: "常规" },
    { minutes: 15, label: "15 分钟", sub: "慢棋" },
    { minutes: 30, label: "30 分钟", sub: "长考" }
  ];

  /* ---------------- 安全存储 ---------------- */

  var memory = {};
  var LS = (function () {
    try {
      var k = "__ykx_chess_probe__";
      window.localStorage.setItem(k, "1");
      window.localStorage.removeItem(k);
      return window.localStorage;
    } catch (e) {
      return {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null; },
        setItem: function (k, v) { memory[k] = String(v); },
        removeItem: function (k) { delete memory[k]; }
      };
    }
  })();

  var KEY = "ykx-chess.web.v1";
  // 首次访问判定：脚本加载时本机是否已有使用痕迹（无障碍引导只给新访客）
  var HAD_LOCAL_DATA = Boolean(LS.getItem(KEY) || LS.getItem("ykx-chess.lang") ||
    LS.getItem("ykx-chess.onboarded") || LS.getItem("ykx-chess.cloud.token"));

  /* ---------------- SHA-256（纯 JS，兼容 file:// 无 SubtleCrypto 的环境） ---------------- */

  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  var SHA_H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function utf8Bytes(str) {
    var out = [], i, c, c2, cp;
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      if (c < 0x80) { out.push(c); }
      else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length && str.charCodeAt(i + 1) >= 0xDC00 && str.charCodeAt(i + 1) <= 0xDFFF) {
        c2 = str.charCodeAt(i + 1);
        cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        i++;
      } else {
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
    }
    return out;
  }

  /** SHA-256（纯 JS 实现，兼容无 SubtleCrypto 的 file:// 环境） */
  function sha256(input) {
    var bytes = utf8Bytes(String(input));
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) { bytes.push(0); }
    var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

    var h = SHA_H0.slice(0), w = new Array(64), t, off;
    for (off = 0; off < bytes.length; off += 64) {
      for (t = 0; t < 16; t++) {
        w[t] = (bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) | (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3];
      }
      for (t = 16; t < 64; t++) {
        var x = w[t - 15], y = w[t - 2];
        var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        var s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }

    var result = "";
    for (t = 0; t < 8; t++) {
      var part = (h[t] >>> 0).toString(16);
      while (part.length < 8) { part = "0" + part; }
      result += part;
    }
    return result;
  }

  function hashPassword(password, salt) {
    return sha256("ykx-chess$" + salt + "$" + password);
  }

  /* ---------------- 设置 ---------------- */

  var DEFAULT_SETTINGS = {
    darkMode: true,
    theme: "wood",
    pieceSet: "chessnut",
    panelOpacity: 0.94,
    animationsEnabled: true,
    fontScale: 1,
    soundEnabled: false,
    showLegalMoves: true,
    showCoords: true,
    showThinkingBar: true,
    boardFlip: false,
    difficulty: 2,
    timeMinutes: 0,
    analysisDepth: 6,
    analysisTimeMs: 2000,
    openingHeatEnabled: true,
    avatarIndex: 0,
    a11yKeyboard: false,
    a11yScreenReader: false,
    a11yHighContrast: false,
    a11yColorblind: false,
    blockStrangerDms: false
  };

  // 导入/云快照的数值字段强转，防脏数据进 innerHTML
  function sanitizeSettings(st) {
    if (!st || typeof st !== "object") { return st; }
    var num = function (v, d, lo, hi) {
      var n = Number(v);
      return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
    };
    st.panelOpacity = num(st.panelOpacity, 0.94, 0.3, 1);
    st.fontScale = num(st.fontScale, 1, 0.7, 1.6);
    st.difficulty = Math.round(num(st.difficulty, 2, 0, 4));
    st.timeMinutes = Math.round(num(st.timeMinutes, 0, 0, 180));
    st.analysisDepth = Math.round(num(st.analysisDepth, 6, 1, 30));
    st.analysisTimeMs = Math.round(num(st.analysisTimeMs, 2000, 100, 60000));
    st.avatarIndex = Math.round(num(st.avatarIndex, 0, 0, 99));
    ["a11yKeyboard", "a11yScreenReader", "a11yHighContrast", "a11yColorblind", "blockStrangerDms"].forEach(function (k) {
      st[k] = st[k] === true;
    });
    return st;
  }
  function sanitizeStats(stats) {
    if (!stats || typeof stats !== "object") { return stats; }
    ["games", "wins", "losses", "draws"].forEach(function (k) {
      var n = Number(stats[k]);
      stats[k] = isFinite(n) && n > 0 ? Math.floor(n) : 0;
    });
    return stats;
  }
  function sanitizeGameLib(list) {
    if (!Array.isArray(list)) { return list; }
    return list.filter(function (g) { return g && typeof g === "object"; })
      .map(function (g) {
        var m = Number(g.moves); g.moves = isFinite(m) && m > 0 ? Math.floor(m) : 0;
        var at = Number(g.at); g.at = isFinite(at) ? at : 0;
        return g;
      });
  }

  var state = {
    settings: Object.assign({}, DEFAULT_SETTINGS),
    users: [],
    currentUser: null,
    gameLib: [],
    heat: {},
    course: { completed: [], solved: {} }
  };

  // v1.27 深色改版：老用户切深色一次（新标记键，云端快照覆盖后也要生效）
  function migrateDark(fromSnapshot) {
    try {
      var flag = LS.getItem("ykx-chess.darkV3");
      if (!flag) {
        state.settings.darkMode = true;
        LS.setItem("ykx-chess.darkV3", fromSnapshot ? "done" : "pending");
      } else if (flag === "pending" && fromSnapshot) {
        state.settings.darkMode = true;
        LS.setItem("ykx-chess.darkV3", "done");
      }
    } catch (e) { /* ignore */ }
  }

  function readAll() {
    var raw = LS.getItem(KEY);
    if (!raw) { return; }
    var data;
    try { data = JSON.parse(raw); } catch (e) { return; }
    if (!data || typeof data !== "object") { return; }
    state.settings = sanitizeSettings(Object.assign({}, DEFAULT_SETTINGS, data.settings || {}));
    migrateDark();
    state.users = Array.isArray(data.users) ? data.users : [];
    state.currentUser = data.currentUser || null;
    state.gameLib = Array.isArray(data.gameLib) ? data.gameLib : [];
    state.heat = data.heat && typeof data.heat === "object" ? data.heat : {};
    state.course = sanitizeCourse(data.course);
  }

  function sanitizeCourse(course) {
    var out = { completed: [], solved: {} };
    if (!course || typeof course !== "object") { return out; }
    if (Array.isArray(course.completed)) {
      course.completed.forEach(function (id) {
        if (typeof id === "string" && /^lesson-([1-9]|1[0-9]|20)$/.test(id) && out.completed.indexOf(id) < 0) { out.completed.push(id); }
      });
    }
    if (course.solved && typeof course.solved === "object") {
      Object.keys(course.solved).forEach(function (id) {
        if (!/^lesson-([1-9]|1[0-9]|20)$/.test(id) || !Array.isArray(course.solved[id])) { return; }
        out.solved[id] = [];
        course.solved[id].forEach(function (idx) {
          var n = Math.floor(Number(idx));
          if (isFinite(n) && n >= 0 && out.solved[id].indexOf(n) < 0) { out.solved[id].push(n); }
        });
      });
    }
    return out;
  }

  var persistHook = null;

  function persist() {
    try {
      LS.setItem(KEY, JSON.stringify({
        settings: state.settings,
        users: state.users,
        currentUser: state.currentUser,
        gameLib: state.gameLib.slice(0, 60),
        heat: state.heat,
        course: state.course
      }));
    } catch (e) { /* 配额或隐私模式：忽略，仅内存生效 */ }
    if (persistHook) { persistHook(); }
  }

  function themeById(id) {
    for (var i = 0; i < BOARD_THEMES.length; i++) { if (BOARD_THEMES[i].id === id) { return BOARD_THEMES[i]; } }
    return BOARD_THEMES[0];
  }

  function hexToRgba(hex, alpha) {
    var h = String(hex).replace("#", "");
    var r = parseInt(h.substring(0, 2), 16), g = parseInt(h.substring(2, 4), 16), b = parseInt(h.substring(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
  }

  function applyTheme() {
    var s = state.settings;
    var root = document.documentElement;
    var th = themeById(s.theme);
    root.setAttribute("data-theme", s.darkMode ? "dark" : "light");
    root.setAttribute("data-board", th.id);
    root.setAttribute("data-motion", s.animationsEnabled ? "on" : "off");
    root.setAttribute("data-a11y-contrast", s.a11yHighContrast ? "on" : "off");
    root.setAttribute("data-a11y-colorblind", s.a11yColorblind ? "on" : "off");
    root.style.setProperty("--panel-alpha", String(s.panelOpacity));
    root.style.setProperty("--font-scale", String(s.fontScale));
    root.style.setProperty("--panel-tex-o", s.darkMode ? "0.14" : "0.09");
    root.style.setProperty("--board-light", hexToRgba(th.light, th.tex ? 0.84 : 1));
    root.style.setProperty("--board-dark", hexToRgba(th.dark, th.tex ? 0.86 : 1));
    root.style.setProperty("--board-accent", th.accent);
    root.style.setProperty("--board-tex-o", String(th.texOp));
    root.style.setProperty("--tex-board", th.tex ? 'url("assets/textures/' + th.tex + '.jpg")' : "none");
    root.style.setProperty("--tex-panel", th.panel ? 'url("assets/textures/' + th.panel + '.jpg")' : "none");
    // 面板底色通透度（与贴图叠加，保持文字可读）
    root.style.setProperty("--panel", s.darkMode
      ? hexToRgba("#2a211a", s.panelOpacity)
      : hexToRgba("#ffffff", s.panelOpacity));
    if (s.a11yHighContrast) {
      root.style.setProperty("--panel", "#000000");
      root.style.setProperty("--board-light", "#ffffff");
      root.style.setProperty("--board-dark", "#5a5a5a");
      root.style.setProperty("--board-accent", "#ffff00");
      root.style.setProperty("--tex-board", "none");
      root.style.setProperty("--tex-panel", "none");
      root.style.setProperty("--panel-tex-o", "0");
      root.style.setProperty("--board-tex-o", "0");
    }
  }

  /* ---------------- 账号 ---------------- */

  function userByName(name) {
    var n = String(name || "").trim().toLowerCase();
    for (var i = 0; i < state.users.length; i++) {
      if (String(state.users[i].username).toLowerCase() === n) { return state.users[i]; }
    }
    return null;
  }

  function current() {
    if (!state.currentUser) { return null; }
    return userByName(state.currentUser);
  }

  function genSalt() {
    return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  }

  function register(username, password, confirm, nickname) {
    var name = String(username || "").trim();
    if (name.length < 2) { return { ok: false, error: "用户名至少 2 个字符" }; }
    if (name.length > 16) { return { ok: false, error: "用户名最多 16 个字符" }; }
    if (!/^[\u4e00-\u9fa5A-Za-z0-9_-]+$/.test(name)) { return { ok: false, error: "用户名仅支持中英文、数字、下划线与连字符" }; }
    if (String(password || "").length < 4) { return { ok: false, error: "密码至少 4 位" }; }
    if (password !== confirm) { return { ok: false, error: "两次输入的密码不一致" }; }
    if (userByName(name)) { return { ok: false, error: "该用户名已被注册" }; }
    var salt = genSalt();
    state.users.push({
      username: name,
      nickname: String(nickname || "").trim() || name,
      salt: salt,
      pass: hashPassword(password, salt),
      elo: 1200,
      avatarIndex: state.users.length % AVATAR_CODEPOINTS.length,
      createdAt: Date.now(),
      stats: { games: 0, wins: 0, losses: 0, draws: 0 }
    });
    state.currentUser = name;
    persist();
    return { ok: true, user: userByName(name) };
  }

  function login(username, password) {
    var u = userByName(username);
    if (!u) { return { ok: false, error: "账号不存在，请先注册" }; }
    if (u.pass === "cloud") { return { ok: false, error: "这是云端账号，当前连不上后端，稍后再试" }; }
    if (u.pass !== hashPassword(password, u.salt)) { return { ok: false, error: "密码错误" }; }
    state.currentUser = u.username;
    persist();
    return { ok: true, user: u };
  }

  function logout() {
    state.currentUser = null;
    persist();
  }

  /** 依据对局结果更新账号战绩与 ELO（本地模拟，K=24） */
  function applyResult(resultForWhite, mode, difficulty, playerSide) {
    var u = current();
    if (!u || mode === "pvp") { return null; }
    var aiElo = [900, 1100, 1350, 1700, 2100][Math.max(0, Math.min(4, difficulty || 0))];
    var whiteScore = resultForWhite === "1-0" ? 1 : (resultForWhite === "0-1" ? 0 : 0.5);
    var score = playerSide === "black" ? 1 - whiteScore : whiteScore;
    var expected = 1 / (1 + Math.pow(10, (aiElo - u.elo) / 400));
    var delta = Math.round(24 * (score - expected));
    u.elo = Math.max(400, u.elo + delta);
    u.stats.games += 1;
    if (score === 1) { u.stats.wins += 1; } else if (score === 0) { u.stats.losses += 1; } else { u.stats.draws += 1; }
    persist();
    return { delta: delta, elo: u.elo, aiElo: aiElo };
  }

  /* ---------------- 对局库 / 热迁移 ---------------- */

  function addGame(record) {
    record.id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    record.at = Date.now();
    state.gameLib.unshift(record);
    if (state.gameLib.length > 60) { state.gameLib.length = 60; }
    persist();
    return record;
  }

  function heatKey(fen) {
    if (!fen) { return null; }
    var parts = String(fen).split(" ");
    return parts.slice(0, 4).join(" ");
  }

  function recordHeat(fen) {
    if (!state.settings.openingHeatEnabled) { return; }
    var k = heatKey(fen);
    if (!k) { return; }
    state.heat[k] = (state.heat[k] || 0) + 1;
    var keys = Object.keys(state.heat);
    if (keys.length > 800) { delete state.heat[keys[0]]; }
    persist();
  }

  function heatCount() { return Object.keys(state.heat).length; }

  function clearLibrary() { state.gameLib = []; persist(); }

  function clearAll() {
    state.users = [];
    state.currentUser = null;
    state.gameLib = [];
    state.heat = {};
    state.course = { completed: [], solved: {} };
    persist();
  }

  function exportSettings() {
    return JSON.stringify({
      settings: state.settings,
      users: state.users.map(function (u) {
        var c = Object.assign({}, u); c.pass = "***"; c.salt = "***"; return c;
      }),
      currentUser: state.currentUser,
      gameLib: state.gameLib,
      heat: state.heat,
      course: state.course
    }, null, 2);
  }

  function importSettings(text) {
    if (typeof text !== "string" || text.length > 1024 * 1024) {
      return { ok: false, error: "导入文件太大了（上限 1MB）" };
    }
    var data;
    try { data = JSON.parse(text); } catch (e) { return { ok: false, error: "JSON 解析失败" }; }
    if (!data || typeof data !== "object") { return { ok: false, error: "内容格式不正确" }; }
    if (data.settings) { state.settings = sanitizeSettings(Object.assign({}, DEFAULT_SETTINGS, data.settings)); }
    if (Array.isArray(data.gameLib)) { state.gameLib = sanitizeGameLib(data.gameLib).slice(0, 60); }
    if (data.heat && typeof data.heat === "object") {
      state.heat = {};
      Object.keys(data.heat).slice(0, 800).forEach(function (k) {
        var n = Math.floor(Number(data.heat[k]));
        if (k.length <= 128 && isFinite(n) && n > 0) { state.heat[k] = Math.min(n, 100000); }
      });
    }
    if (data.course) { state.course = sanitizeCourse(data.course); }
    persist();
    applyTheme();
    return { ok: true };
  }

  /* ---------------- 云端同步快照（cloud.js 用） ---------------- */

  /** 打包当前账号的数据用于上传云端（不含任何密码信息） */
  function snapshot() {
    var u = current();
    return {
      settings: state.settings,
      profile: u ? {
        nickname: u.nickname,
        elo: u.elo,
        avatarIndex: u.avatarIndex,
        stats: u.stats
      } : null,
      gameLib: state.gameLib.slice(0, 60),
      heat: state.heat,
      course: state.course
    };
  }

  /** 把云端数据合并进本地：设置/战绩以云端为准，对局库按 id 取并集 */
  function applySnapshot(data) {
    if (!data || typeof data !== "object") { return; }
    if (data.settings) {
      var localDark = state.settings.darkMode;
      state.settings = sanitizeSettings(Object.assign({}, DEFAULT_SETTINGS, data.settings));
      migrateDark(true);
      // 深浅是设备本地偏好，云端快照不覆盖（迁移未完成时除外）
      try {
        if (LS.getItem("ykx-chess.darkV3") === "done") state.settings.darkMode = localDark;
      } catch (e) {}
    }
    var u = current();
    if (u && data.profile) {
      if (data.profile.nickname) { u.nickname = data.profile.nickname; }
      if (typeof data.profile.elo === "number") { u.elo = data.profile.elo; }
      if (typeof data.profile.avatarIndex === "number") { u.avatarIndex = data.profile.avatarIndex; }
      if (data.profile.stats) { u.stats = sanitizeStats(data.profile.stats); }
    }
    if (Array.isArray(data.gameLib)) {
      var seen = {};
      var merged = [];
      state.gameLib.concat(sanitizeGameLib(data.gameLib)).forEach(function (g) {
        var id = g && g.id ? g.id : null;
        if (id && seen[id]) { return; }
        if (id) { seen[id] = true; }
        merged.push(g);
      });
      merged.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      state.gameLib = merged.slice(0, 60);
    }
    if (data.heat && typeof data.heat === "object") {
      Object.keys(data.heat).forEach(function (k) {
        state.heat[k] = Math.max(state.heat[k] || 0, data.heat[k] || 0);
      });
    }
    if (data.course) {
      var remoteCourse = sanitizeCourse(data.course);
      remoteCourse.completed.forEach(function (id) {
        if (state.course.completed.indexOf(id) < 0) { state.course.completed.push(id); }
      });
      Object.keys(remoteCourse.solved).forEach(function (id) {
        if (!state.course.solved[id]) { state.course.solved[id] = []; }
        remoteCourse.solved[id].forEach(function (idx) {
          if (state.course.solved[id].indexOf(idx) < 0) { state.course.solved[id].push(idx); }
        });
      });
    }
    persist();
    applyTheme();
  }

  /** 云端登录后在本机建一个镜像账号记录（无本地密码，pass 标记为 cloud） */
  function ensureCloudUser(username, nickname, createdAt, role, member) {
    var u = userByName(username);
    if (!u) {
      u = {
        username: username,
        nickname: nickname || username,
        salt: "cloud",
        pass: "cloud",
        elo: 1200,
        avatarIndex: state.users.length % AVATAR_CODEPOINTS.length,
        createdAt: createdAt || Date.now(),
        stats: { games: 0, wins: 0, losses: 0, draws: 0 },
        role: role || "user",
        member: Boolean(member)
      };
      state.users.push(u);
    } else {
      if (nickname) { u.nickname = nickname; }
      if (role) { u.role = role; }
      u.member = Boolean(member);
    }
    state.currentUser = u.username;
    persist();
    return u;
  }

  /* ---------------- 导出 ---------------- */

  readAll();
  applyTheme();

  window.Store = {
    BOARD_THEMES: BOARD_THEMES,
    PIECE_SETS: PIECE_SETS,
    AVATAR_CODEPOINTS: AVATAR_CODEPOINTS,
    TIME_OPTIONS: TIME_OPTIONS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    hadLocalData: HAD_LOCAL_DATA,
    get settings() { return state.settings; },
    get users() { return state.users; },
    get gameLib() { return state.gameLib; },
    get heat() { return state.heat; },
    get course() { return state.course; },
    markCoursePuzzle: function (lessonId, puzzleIdx, lessonPuzzleIdxs) {
      if (!state.course.solved[lessonId]) { state.course.solved[lessonId] = []; }
      if (state.course.solved[lessonId].indexOf(puzzleIdx) < 0) {
        state.course.solved[lessonId].push(puzzleIdx);
      }
      var allDone = Array.isArray(lessonPuzzleIdxs) && lessonPuzzleIdxs.length > 0 &&
        lessonPuzzleIdxs.every(function (idx) {
          return state.course.solved[lessonId].indexOf(idx) >= 0;
        });
      if (allDone && state.course.completed.indexOf(lessonId) < 0) {
        state.course.completed.push(lessonId);
      }
      persist();
      return allDone;
    },
    themeById: themeById,
    pieceSetLabel: function (id) {
      for (var i = 0; i < PIECE_SETS.length; i++) { if (PIECE_SETS[i].id === id) { return PIECE_SETS[i].label; } }
      return id;
    },
    avatarSrc: function (index) {
      var cp = AVATAR_CODEPOINTS[Math.abs(index | 0) % AVATAR_CODEPOINTS.length];
      return "assets/avatars/avatar_" + cp + ".svg";
    },
    pieceSrc: function (set, code) {
      var valid = false;
      for (var i = 0; i < PIECE_SETS.length; i++) { if (PIECE_SETS[i].id === set) { valid = true; } }
      if (!valid) { set = "chessnut"; }
      return "assets/pieces/" + set + "/" + code + ".svg";
    },
    applyTheme: applyTheme,
    save: persist,
    setSetting: function (key, value, silent) {
      state.settings[key] = value;
      if (key === "darkMode") { try { LS.setItem("ykx-chess.darkV3", "done"); } catch (e) {} }
      persist();
      if (!silent) { applyTheme(); }
      return state.settings[key];
    },
    updateSettings: function (patch) {
      Object.assign(state.settings, patch);
      persist();
      applyTheme();
    },
    currentUser: current,
    register: register,
    login: login,
    logout: logout,
    applyResult: applyResult,
    addGame: addGame,
    recordHeat: recordHeat,
    heatCount: heatCount,
    clearLibrary: clearLibrary,
    clearAll: clearAll,
    exportSettings: exportSettings,
    importSettings: importSettings,
    snapshot: snapshot,
    applySnapshot: applySnapshot,
    ensureCloudUser: ensureCloudUser,
    setPersistHook: function (fn) { persistHook = fn; },
    sha256: sha256
  };
})();
