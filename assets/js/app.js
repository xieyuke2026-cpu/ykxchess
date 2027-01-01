/* ==========================================================================
   ykx-chess · 应用主逻辑
   页面：首页 / 对局 / 残局训练 / AI 算法说明 / AI 测试台 / 设置 / 账号
   依赖（经典脚本，按 index.html 顺序加载）：
     icons.js（window.ICONS）、content.js（window.AIINFO_MD）、
     engine.js（window.ChessEngine）、
     store.js（window.Store）、engine-client.js（window.EngineClient）、
     ui.js（window.UI）
   引擎计算走 Web Worker（EngineClient），合法走法等轻量判断走主线程。
   ========================================================================== */
(function () {
  "use strict";
  window.__APP_VERSION = "1.34.2";
  var vf=document.getElementById("versionFoot"); if(vf) vf.textContent="ykx-chess v"+window.__APP_VERSION;

  var E = window.ChessEngine;
  var EC = window.EngineClient;
  var Store = window.Store;
  var UI = window.UI;
  if (!E || !EC || !Store || !UI) { return; }

  var esc = UI.esc;
  var icon = UI.icon;
  var INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  var ROUTES = [
    { id: "home", label: "首页", ico: "house" },
    { id: "game", label: "对局", ico: "swords" },
    { id: "online", label: "联机对战", ico: "zap" },
    { id: "announcements", label: "公告", ico: "bell" },
    { id: "activities", label: "活动", ico: "medal" },
    { id: "friends", label: "好友", ico: "users" },
    { id: "course", label: "课程", ico: "list-ordered" },
    { id: "puzzle", label: "谜题题库", ico: "puzzle" },
    { id: "endgame", label: "残局训练", ico: "target" },
    { id: "aiinfo", label: "AI 算法说明", ico: "brain" },
    { id: "aitest", label: "AI 测试台", ico: "flask-conical" },
    { id: "settings", label: "设置", ico: "settings" },
    { id: "account", label: "账号", ico: "user-round" }
  ];

  var S = {
    route: "home",
    gameSeq: 0,
    game: null,
    setup: {
      mode: "pve",
      side: "white",
      difficulty: Store.settings.difficulty,
      timeMinutes: Store.settings.timeMinutes,
      evalEngine: "pesto"
    },
    aitest: { fen: INITIAL_FEN, depth: 4, timeMs: 1000, busy: false, stopSelfPlay: false },
    online: { side: "white", timeMinutes: 0, pollTimer: null, chatTimer: null, isPublic: true },
    audioCtx: null
  };

  /* ================= 通用小工具 ================= */

  function el(id) { return document.getElementById(id); }
  function other(side) { return side === "white" ? "black" : "white"; }
  function sideLabel(side) { return side === "white" ? "白方" : "黑方"; }
  function settings() { return Store.settings; }
  function difficultyList() { return E.difficultyConfigs(); }
  function difficultyLabel(i) {
    var list = difficultyList();
    var d = list[Math.max(0, Math.min(list.length - 1, i | 0))];
    return d ? d.label : "普通";
  }
  /* NNUE 评估：权重懒加载（选了才下载），每日局数由后端扣额度 */
  var nnueState = { loaded: false, loading: null, quota: null };
  function applyEvalMode(mode) {
    var m = mode === "nnue" ? "nnue" : "pesto";
    if (E.setEvalMode) { E.setEvalMode(m); }
    if (EC.call) { EC.call("setEvalMode", [m]).catch(function () {}); }
  }
  function ensureNNUELoaded() {
    if (nnueState.loaded) { return Promise.resolve(true); }
    if (nnueState.loading) { return nnueState.loading; }
    nnueState.loading = fetch("assets/nnue-weights.bin")
      .then(function (r) { if (!r.ok) { throw new Error("weights " + r.status); } return r.arrayBuffer(); })
      .then(function (buf) {
        var u8 = new Uint8Array(buf);
        if (!E.setNNUEWeights(u8)) { throw new Error("weights invalid"); }
        return EC.call("setNNUEWeights", [u8]).then(function (ok) {
          if (!ok) { throw new Error("worker weights invalid"); }
          nnueState.loaded = true;
          return true;
        });
      })
      .catch(function (err) { nnueState.loading = null; throw err; });
    return nnueState.loading;
  }
  function nnueQuotaText(q) {
    if (!q) { return ""; }
    if (q.limit === null || q.limit === undefined) { return "NNUE 今日不限局数（开发者）"; }
    return "NNUE 今日剩余 " + q.remaining + " / " + q.limit + " 局（普通用户每日 2 局，会员每日 5 局）";
  }
  function refreshNnueQuota() {
    if (!window.Cloud || !Cloud.loggedIn) { return Promise.resolve(null); }
    return Cloud.api("/api/nnue/quota").then(function (d) {
      if (d && d.ok) { nnueState.quota = d; }
      return nnueState.quota;
    }).catch(function () { return null; });
  }
  /* 开始一局 NNUE 对局前：登录校验 → 加载权重 → 后端扣额度。成功 resolve(true) */
  function claimNnueGame() {
    if (!window.Cloud || !Cloud.loggedIn) {
      UI.toast("NNUE 评估需要登录后使用（普通用户每日 2 局，会员每日 5 局）");
      return Promise.resolve(false);
    }
    return ensureNNUELoaded().then(function () {
      return Cloud.api("/api/nnue/use", "POST", {});
    }).then(function (d) {
      if (d && d.ok) {
        nnueState.quota = d;
        UI.toast(nnueQuotaText(d));
        return true;
      }
      UI.toast((d && d.error) || "NNUE 额度不足");
      return false;
    }).catch(function () {
      UI.toast("NNUE 加载失败，请检查网络后重试");
      return false;
    });
  }
  function coordOf(move) {
    return E.FILES[move.fc] + E.RANKS[move.fr] + E.FILES[move.mv.c] + E.RANKS[move.mv.r];
  }
  function isHumanTurn(g) {
    if (!g || g.result) { return false; }
    if (g.mode === "pvp") { return true; }
    return g.states[g.states.length - 1].turn === g.playerSide;
  }
  function currentState(g) { return g.states[g.states.length - 1]; }
  function viewState(g) {
    if (g.viewPly === null || g.viewPly === undefined) { return currentState(g); }
    return g.states[Math.max(0, Math.min(g.states.length - 1, g.viewPly))];
  }
  function hydrate() { UI.hydrate(document.body); }

  function beep(freq, ms) {
    if (!settings().soundEnabled) { return; }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { return; }
      if (!S.audioCtx) { S.audioCtx = new AC(); }
      var ctx = S.audioCtx;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.frequency.value = freq || 520;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (ms || 90) / 1000);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + (ms || 90) / 1000);
    } catch (e) { /* 音效失败不影响对局 */ }
  }

  /* ================= 终局判定 ================= */

  function insufficientMaterial(board) {
    var pieces = [];
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var p = board[r][c];
        if (p && p.toUpperCase() !== "K") { pieces.push(p); }
      }
    }
    if (pieces.length === 0) { return true; }
    if (pieces.length === 1 && "BN".indexOf(pieces[0].toUpperCase()) >= 0) { return true; }
    return false;
  }

  function statusOf(g) {
    var st = currentState(g);
    var legal = E.legalMoves(st);
    if (legal.length === 0) {
      if (E.quickInCheck(st.board, st.turn)) {
        return { over: true, result: st.turn === "white" ? "0-1" : "1-0", reason: "将杀" };
      }
      return { over: true, result: "1/2-1/2", reason: "逼和" };
    }
    if (insufficientMaterial(st.board)) {
      return { over: true, result: "1/2-1/2", reason: "子力不足判和" };
    }
    if ((st.halfmoveClock || 0) >= 100) {
      return { over: true, result: "1/2-1/2", reason: "50 步规则判和" };
    }
    var key = E.positionKey(st);
    var count = 0;
    g.states.forEach(function (s) { if (E.positionKey(s) === key) { count++; } });
    if (count >= 3) {
      return { over: true, result: "1/2-1/2", reason: "三次重复局面判和" };
    }
    return { over: false };
  }

  /* ================= 对局生命周期 ================= */

  function newGame(opts) {
    var o = opts || {};
    stopClock();
    var mode = o.mode || S.setup.mode;
    var playerSide = o.side || S.setup.side;
    if (playerSide === "random") { playerSide = Math.random() < 0.5 ? "white" : "black"; }
    if (mode === "endgame") { playerSide = "white"; }
    var startState = o.fen ? E.stateFromFEN(o.fen) : E.initialState();
    if (!startState) { UI.toast("FEN 无法识别，已使用初始局面"); startState = E.initialState(); }
    var minutes = o.timeMinutes !== undefined ? o.timeMinutes : S.setup.timeMinutes;
    S.game = {
      id: ++S.gameSeq,
      mode: mode,
      playerSide: playerSide,
      difficulty: o.difficulty !== undefined ? o.difficulty : S.setup.difficulty,
      evalEngine: o.evalEngine === "nnue" ? "nnue" : "pesto",
      timeMinutes: minutes,
      endgameType: o.endgameType || null,
      startFen: o.fen || null,
      states: [startState],
      records: [],
      result: null,
      reason: "",
      selected: null,
      targets: [],
      hint: null,
      viewPly: null,
      aiBusy: false,
      saved: false,
      analysis: null,
      note: "",
      clocks: minutes > 0 ? { white: minutes * 60, black: minutes * 60 } : null,
      lastTick: null,
      timerId: null,
      startedAt: Date.now()
    };
    applyEvalMode(S.game.evalEngine);
    Store.setSetting("difficulty", S.game.difficulty, true);
    Store.setSetting("timeMinutes", minutes, true);
    renderGame();
    startClock();
    maybeAiMove();
  }

  function finishGame(result, reason) {
    var g = S.game;
    if (!g || g.result) { return; }
    if (window.Cloud && Cloud.loggedIn) {
      if (g.puzzleIdx !== undefined && result === "1-0") {
        Cloud.api("/api/activity/progress", "POST", { type: "puzzle", puzzleIdx: g.puzzleIdx }).catch(function () {});
      } else if (g.mode === "pve" && g.puzzleIdx === undefined) {
        Cloud.api("/api/activity/progress", "POST", { type: "ai_game", moves: g.records.length }).catch(function () {});
      }
    }
    if (g.puzzleIdx !== undefined && result === "1-0") {
      if (typeof PUZZLES !== "undefined" && PUZZLES[g.puzzleIdx] === dailyPuzzle()) {
        recordPuzzleStreak();
      }
      try {
        var solved = JSON.parse(localStorage.getItem("ykx-chess.puzzleSolved") || "[]");
        if (solved.indexOf(g.puzzleIdx) < 0) {
          solved.push(g.puzzleIdx);
          localStorage.setItem("ykx-chess.puzzleSolved", JSON.stringify(solved));
        }
      } catch (e) { /* ignore */ }
      if (g.course) {
        var lessonDone = Store.markCoursePuzzle(g.course.lessonId, g.puzzleIdx, g.course.puzzleIdxs);
        if (lessonDone) { UI.toast("本节通关，下一节已解锁！"); }
      }
    }
    if (g.mode === "online") {
      g.result = result;
      g.reason = reason || "";
      g.roomStatus = "finished";
      g.selected = null;
      g.targets = [];
      stopClock();
      stopOnlinePoll();
      beep(result === "1/2-1/2" ? 440 : 660, 160);
      if (!g.saved && g.records.length > 0) {
        g.saved = true;
        Store.addGame({
          mode: "online", difficulty: g.difficulty, playerSide: g.playerSide,
          result: result, reason: g.reason, moves: g.records.length,
          opening: E.detectOpening(g.records), pgn: buildPgnText(g),
          fen: E.fenFromState(currentState(g))
        });
      }
      renderGame();
      return;
    }
    g.result = result;
    g.reason = reason || "";
    g.selected = null;
    g.targets = [];
    stopClock();
    beep(result === "1/2-1/2" ? 440 : 660, 160);
    if (!g.saved && g.records.length > 0 && g.puzzleIdx === undefined) {
      g.saved = true;
      var pgn = buildPgnText(g);
      Store.addGame({
        mode: g.mode,
        difficulty: g.difficulty,
        playerSide: g.playerSide,
        result: result,
        reason: g.reason,
        moves: g.records.length,
        opening: E.detectOpening(g.records),
        pgn: pgn,
        fen: E.fenFromState(currentState(g))
      });
      var eloInfo = Store.applyResult(result, g.mode === "endgame" ? "pve" : g.mode, g.difficulty, g.playerSide);
      if (eloInfo) {
        g.note = "本地 ELO " + (eloInfo.delta >= 0 ? "+" : "") + eloInfo.delta + " → " + eloInfo.elo;
      }
    }
    renderGame();
    if (g.course && result === "1-0") {
      var courseGameId = g.id;
      setTimeout(function () {
        if (S.game && S.game.id === courseGameId && S.route === "game") { go("course"); }
      }, 1800);
    }
  }

  function buildPgnText(g) {
    var user = Store.currentUser();
    var playerName = user ? user.nickname : "Player";
    var aiName = "ykx-chess AI (" + difficultyLabel(g.difficulty) + ")";
    var oppName = g.mode === "online" ? (g.opponentName || "Opponent") : aiName;
    var white = g.mode === "pvp" ? "White" : (g.playerSide === "white" ? playerName : oppName);
    var black = g.mode === "pvp" ? "Black" : (g.playerSide === "black" ? playerName : oppName);
    return E.buildPGN(g.records, {
      result: g.result || "*",
      white: white,
      black: black,
      event: g.mode === "endgame" ? "ykx-chess Endgame Training" : "ykx-chess Game",
      site: "ykx-chess Web",
      fen: g.startFen || undefined
    });
  }

  function applyRecord(move, fromAi, aiInfo) {
    var g = S.game;
    if (!g || g.result) { return; }
    if (!fromAi && g.puzzleSolution) {
      var expected = g.puzzleSolution[g.records.length];
      var uci = coordOf(move) + (move.mv.promote ? String(move.mv.promote).toLowerCase() : "");
      if (expected && uci !== expected) {
        g.selected = null;
        g.targets = [];
        UI.toast("这步不对，再想想");
        renderBoardOnly();
        return;
      }
    }
    var st = currentState(g);
    var san = E.sanForMove(st.board, move, true);
    var next = E.applyMove(st, move);
    g.records.push({
      san: san,
      move: move,
      side: st.turn,
      board: st.board,
      coord: coordOf(move),
      fromBook: !!(aiInfo && aiInfo.fromBook),
      fromEndgame: !!(aiInfo && aiInfo.fromEndgame)
    });
    g.states.push(next);
    g.selected = null;
    g.targets = [];
    g.hint = null;
    g.viewPly = null;
    g.analysis = null;
    Store.recordHeat(E.fenFromState(next));
    beep(move.mv.capture ? 380 : 520, 80);
    var status = statusOf(g);
    if (status.over) {
      finishGame(status.result, status.reason);
      return;
    }
    if (g.puzzleSolution && g.records.length >= g.puzzleSolution.length) {
      finishGame("1-0", "谜题完成");
      return;
    }
    renderGame();
    if (!fromAi) { maybeAiMove(); }
  }

  function maybeAiMove() {
    var g = S.game;
    if (!g || g.result || g.mode === "pvp" || g.mode === "online" || g.aiBusy) { return; }
    var st = currentState(g);
    if (st.turn === g.playerSide) { return; }
    if (g.puzzleSolution) {
      var replyUci = g.puzzleSolution[g.records.length];
      if (!replyUci) { return; }
      g.aiBusy = true;
      renderBoardOnly();
      var puzzleGameId = g.id;
      setTimeout(function () {
        if (!S.game || S.game.id !== puzzleGameId || S.game.result) { return; }
        S.game.aiBusy = false;
        var cur = currentState(S.game);
        var reply = E.legalMoves(cur).filter(function (m) {
          return coordOf(m) + (m.mv.promote ? String(m.mv.promote).toLowerCase() : "") === replyUci;
        })[0] || null;
        if (reply) { applyRecord(reply, true); }
        else { renderGame(); }
      }, 550);
      return;
    }
    g.aiBusy = true;
    applyEvalMode(g.evalEngine);
    var gameId = g.id;
    var plyAtStart = g.records.length;
    setThinking(true, "AI 思考中 · " + difficultyLabel(g.difficulty));
    renderBoardOnly();
    var thinkStart = Date.now();
    var minThink = [900, 1100, 1300, 600, 400][g.difficulty] || 800;
    minThink += Math.random() * 700;
    EC.opponentMove({
      board: st.board,
      side: st.turn,
      castling: st.castling,
      enPassant: st.enPassant,
      difficulty: g.difficulty,
      moveHistory: g.records.map(function (r) {
        return { from: { r: r.move.fr, c: r.move.fc }, to: { r: r.move.mv.r, c: r.move.mv.c } };
      })
    }).then(function (res) {
      var wait = Math.max(0, minThink - (Date.now() - thinkStart));
      return new Promise(function (resolve) { setTimeout(function () { resolve(res); }, wait); });
    }).then(function (res) {
      if (!S.game || S.game.id !== gameId) { return; }
      S.game.aiBusy = false;
      setThinking(false);
      if (S.game.records.length !== plyAtStart || S.game.result) { renderGame(); return; }
      if (res && res.move) {
        if (res.fromBook) { S.game.note = "开局库走法"; }
        else if (res.fromEndgame) { S.game.note = "残局知识走法"; }
        else if (res.searchResult) {
          S.game.note = "深度 " + (res.searchResult.depth || "-") +
            " · 评分 " + E.formatEvalScore(res.searchResult.bestScore || 0);
        }
        applyRecord(res.move, true, res);
      } else {
        renderGame();
      }
    }).catch(function (err) {
      if (!S.game || S.game.id !== gameId) { return; }
      S.game.aiBusy = false;
      setThinking(false);
      UI.toast("AI 计算失败：" + err.message);
      renderGame();
    });
  }

  /* ================= 时钟 ================= */

  function startClock() {
    var g = S.game;
    if (!g || !g.clocks || g.timerId) { return; }
    g.lastTick = Date.now();
    g.timerId = setInterval(function () {
      if (!S.game || S.game.result || !S.game.clocks) { return; }
      var now = Date.now();
      var dt = (now - S.game.lastTick) / 1000;
      S.game.lastTick = now;
      if (S.game.records.length === 0 && S.game.mode !== "pvp" &&
          !(S.game.mode === "online" && S.game.roomStatus === "active")) { return; }
      var turn = currentState(S.game).turn;
      S.game.clocks[turn] -= dt;
      if (S.game.clocks[turn] <= 0) {
        S.game.clocks[turn] = 0;
        var winner = other(turn);
        var onlyKing = insufficientMaterial(currentState(S.game).board);
        finishGame(onlyKing ? "1/2-1/2" : (winner === "white" ? "1-0" : "0-1"),
          sideLabel(turn) + "超时");
        return;
      }
      renderStatusBar();
    }, 250);
  }

  function stopClock() {
    if (S.game && S.game.timerId) {
      clearInterval(S.game.timerId);
      S.game.timerId = null;
    }
  }

  /* ================= 渲染：顶栏 / 菜单 / 路由 ================= */

  function renderAcctChip() {
    var chip = el("acctChip");
    if (!chip) { return; }
    var user = Store.currentUser();
    if (user) {
      chip.innerHTML = '<button class="user-pill" id="acctPill">' +
        '<span class="avatar"><img src="' + esc(Store.avatarSrc(user.avatarIndex)) + '" alt="" /></span>' +
        "<span>" + esc(user.nickname) + '</span><span class="elo">' + user.elo + "</span></button>";
      el("acctPill").addEventListener("click", function () { go("account"); });
    } else {
      chip.innerHTML = '<button class="btn primary login-btn" id="acctLogin">' + icon("log-in") +
        '<span class="txt">登录</span></button>';
      el("acctLogin").addEventListener("click", function () { go("account"); });
    }
    hydrate();
  }

  function renderMenu() {
    var nav = el("sideMenuNav");
    nav.innerHTML = ROUTES.map(function (r) {
      return '<button class="menu-item' + (S.route === r.id ? " active" : "") +
        '" data-route="' + r.id + '">' + icon(r.ico) + "<span>" + esc(r.label) + "</span></button>";
    }).join("");
    var user = Store.currentUser();
    el("sideMenuFoot").innerHTML = (user
      ? '<button class="side-user" data-route="account"><span class="avatar"><img src="' +
        esc(Store.avatarSrc(user.avatarIndex)) + '" alt="" /></span><span class="side-user-meta"><strong>' +
        esc(user.nickname) + '</strong><span>ELO ' + user.elo + "</span></span></button>"
      : '<button class="btn primary block" data-route="account">登录 / 注册</button>') +
      '<div class="side-version">ykx-chess v' + window.__APP_VERSION + "</div>";
    hydrate();
  }

  function wideLayout() { return window.matchMedia("(min-width: 900px)").matches; }
  function openMenu(open) {
    if (wideLayout()) {
      el("sideMenu").hidden = false;
      el("menuOverlay").hidden = true;
      renderMenu();
      return;
    }
    el("sideMenu").hidden = !open;
    el("menuOverlay").hidden = !open;
    if (open) { renderMenu(); }
  }
  window.addEventListener("resize", function () { openMenu(false); });

  function cancelMatchmakingOnExit() {
    var g = S.game;
    if (g && g.mode === "online" && g.isMatchmaking && g.roomStatus === "waiting" && !g.spectator) {
      var code = g.roomCode;
      S.game = null;
      onlineApi("/api/rooms/" + code + "/cancel", "POST", {}).catch(function () { /* 已退出，忽略 */ });
      UI.toast("已退出快速匹配，房间取消");
    }
  }

  function go(route) {
    if (route !== "game" && S.route === "game") { cancelMatchmakingOnExit(); }
    if (route === "game" && !S.game) { route = "setup"; }
    S.route = route;
    UI.qsa(".page").forEach(function (p) {
      p.classList.toggle("active", p.getAttribute("data-page") === route);
    });
    openMenu(false);
    if (route === "home") { renderHome(); }
    if (route === "setup") { renderSetup(); }
    if (route === "online") { renderOnline(); }
    if (route !== "game") { stopOnlinePoll(); }
    if (route === "game") { renderGame(); }
    if (route === "endgame") { renderEndgame(); }
    if (route === "puzzle") { renderPuzzles(); }
    if (route === "course") { renderCourse(); }
    if (route === "friends") { renderFriends(); }
    if (route === "announcements") { renderAnnouncements(); }
    if (route === "activities") { renderActivities(); }
    if (route === "aiinfo") { renderAiInfo(); }
    if (route === "aitest") { renderAiTest(); }
    if (route === "settings") { renderSettings(); }
    if (route === "account") { renderAccount(); }
    var pushBtn = el("enablePushBtn");
    if (pushBtn) {
      pushBtn.addEventListener("click", function () {
        pushBtn.disabled = true;
        pushBtn.textContent = "开启中…";
        Cloud.enablePush().then(function (res) {
          pushBtn.disabled = false;
          pushBtn.textContent = res.ok ? "推送已开启" : "开启推送通知";
          UI.toast(res.ok ? "推送已开启" : res.error);
        });
      });
    }
    renderAcctChip();
    window.scrollTo(0, 0);
  }

  /* ================= 渲染：首页 ================= */


  var deferredInstall = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferredInstall = e; if (S.route === "home") renderInstallHint(); });
  function renderInstallHint() {
    var box = el("installHint"); if (!box) return;
    var standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (standalone || localStorage.getItem("ykx-chess.installHintDismissed")) { box.innerHTML = ""; return; }
    var ua = navigator.userAgent || "";
    var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    var html = "";
    if (deferredInstall) {
      html = '<div class="install-hint"><div><b>安装 ykx-chess</b><p>装到主屏幕，像 App 一样打开，还能收推送通知。</p></div>' +
        '<button class="btn primary" id="installBtn">安装</button><button class="btn ghost" id="installDismiss">不用了</button></div>';
    } else if (isIOS) {
      html = '<div class="install-hint"><div><b>把 ykx-chess 装到主屏幕</b>' +
        '<p>iPhone / iPad 没有安装按钮，这样装：用 <b>Safari</b> 打开本页 → 点底部<b>分享按钮</b>（方框加箭头）→ 下滑选<b>「添加到主屏幕」</b>→ 点「添加」。装好后像 App 一样打开，还能开启推送通知。</p></div>' +
        '<button class="btn ghost" id="installDismiss">知道了</button></div>';
    }
    box.innerHTML = html;
    var ib = el("installBtn");
    if (ib) ib.addEventListener("click", function () { deferredInstall.prompt(); });
    var db = el("installDismiss");
    if (db) db.addEventListener("click", function () { localStorage.setItem("ykx-chess.installHintDismissed", "1"); box.innerHTML = ""; });
  }

  function miniBoard(fen) {
    var rows = String(fen || "").split(" ")[0].split("/");
    var html = '<span class="mini-board" aria-hidden="true">';
    for (var r = 0; r < 8; r++) {
      var row = rows[r] || "";
      var c = 0;
      for (var i = 0; i < row.length && c < 8; i++) {
        var ch = row[i];
        if (/\d/.test(ch)) {
          for (var k = 0; k < Number(ch) && c < 8; k++, c++) {
            html += '<span class="mb-sq ' + ((r + c) % 2 ? "d" : "l") + '"></span>';
          }
        } else {
          var code = (ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase();
          html += '<span class="mb-sq ' + ((r + c) % 2 ? "d" : "l") + '"><img src="' +
            esc(Store.pieceSrc(settings().pieceSet, code)) + '" alt="" /></span>';
          c++;
        }
      }
      while (c < 8) { html += '<span class="mb-sq ' + ((r + c) % 2 ? "d" : "l") + '"></span>'; c++; }
    }
    return html + "</span>";
  }

  function renderHome() {
    var user = Store.currentUser();
    var lib = Store.gameLib;
    var streak = { streak: 0, best: 0 };
    try { streak = JSON.parse(localStorage.getItem("ykx-chess.puzzleStreak") || "null") || streak; } catch (e) { }
    var daily = null;
    try { daily = dailyPuzzle(); } catch (e) { }
    el("homeHero").innerHTML =
      '<button class="home-banner" data-route="activities">' +
      '<span class="home-banner-knight" aria-hidden="true">♞</span>' +
      '<span class="home-banner-txt"><strong>限时活动进行中</strong>' +
      '<span>早鸟 · 邀请好友 · 每日打卡，领会员天数和专属头衔</span></span>' +
      '<span class="home-banner-cta">去看看</span></button>' +
      '<div class="home-user-row">' +
      (user
        ? '<span class="avatar lg"><img src="' + esc(Store.avatarSrc(user.avatarIndex)) + '" alt="" /></span>' +
          '<span class="home-user-meta"><strong>' + esc(user.nickname) + '</strong>' +
          '<span>ELO ' + user.elo + "</span></span>"
        : '<span class="home-user-meta"><strong>欢迎来到 ykx-chess</strong>' +
          '<span>登录后同步战绩、联机对弈、参加活动</span></span>' +
          '<button class="btn primary" data-route="account">登录 / 注册</button>') +
      '<span class="spacer"></span>' +
      '<span class="streak-pill">🔥 谜题连胜 ' + (streak.streak || 0) + " 天</span></div>";
    renderInstallHint();
    var times = [10, 5, 3, 0];
    var timeLabel = function (t) { return t === 0 ? "不限时" : t + " 分钟"; };
    var cards = [
      { route: "course", ico: "list-ordered", title: "入门课程", tag: "10 节", desc: "一节一节学，刷题通关解锁下一节。" },
      { route: "game", mode: "pvp", ico: "users", title: "双人对战", tag: "同屏", desc: "两个人轮流在同一块棋盘上走子。" },
      { route: "endgame", ico: "target", title: "残局训练", tag: "KQK / KRK / KBBK", desc: "经典基础残局，引擎最优应招。" },
      { route: "aitest", ico: "flask-conical", title: "AI 测试台", tag: "perft / FEN", desc: "装载局面、跑搜索、做引擎自测。" },
      { route: "aiinfo", ico: "brain", title: "AI 算法说明", tag: "原理", desc: "搜索、评估、开局库与难度设计。" },
      { route: "settings", ico: "palette", title: "外观与设置", tag: Store.pieceSetLabel(settings().pieceSet), desc: "棋盘材质、棋子套装、深色模式。" }
    ];
    el("homeCards").innerHTML =
      '<div class="home-grid">' +
      '<div class="home-card quick-card"><div class="home-card-title">在线下棋</div>' +
      '<div class="quick-times">' + times.map(function (t) {
        return '<button class="quick-time' + (S.setup.timeMinutes === t ? " active" : "") +
          '" data-quick-time="' + t + '">' + timeLabel(t) + "</button>";
      }).join("") + "</div>" +
      '<button class="btn play-big" id="quickPlayBtn">开始对局</button>' +
      '<button class="btn home-wide-btn" data-route="online">' + icon("zap") + " 联机对战</button>" +
      '<button class="btn home-wide-btn" id="quickAiBtn">' + icon("cpu") + " 和 AI 下棋 · " + esc(difficultyLabel(settings().difficulty)) + "</button>" +
      '<button class="btn home-wide-btn" data-route="friends">' + icon("users") + " 和朋友下棋</button></div>" +
      '<button class="home-card board-card" data-route="puzzle">' + miniBoard(daily ? daily.fen : INITIAL_FEN) +
      '<span class="home-card-foot"><span class="home-card-name">今日谜题</span>' +
      '<span class="home-card-sub">' + puzzleGoalText(daily) + ' · 🔥 连胜 ' + (streak.streak || 0) + " 天</span>" +
      '<span class="btn home-card-btn">解决谜题</span></span></button>' +
      '<button class="home-card board-card" id="nnueCard">' + miniBoard(INITIAL_FEN) +
      '<span class="home-card-foot"><span class="home-card-name">NNUE 挑战</span>' +
      '<span class="home-card-sub">自研神经网络评估，浏览器本地运行</span>' +
      '<span class="btn home-card-btn">挑战 NNUE</span></span></button>' +
      '<button class="home-card board-card" data-route="activities">' +
      '<span class="home-act-art"><span class="home-act-knight" aria-hidden="true">♞</span></span>' +
      '<span class="home-card-foot"><span class="home-card-name">限时活动</span>' +
      '<span class="home-card-sub">领会员天数和专属头衔</span>' +
      '<span class="btn home-card-btn">参加活动</span></span></button>' +
      "</div>" +
      '<div class="section-label">更多玩法</div>' +
      '<div class="card-grid">' + cards.map(function (c, i) {
        return '<button class="entry-card" data-home-card="' + i + '">' +
          '<span class="entry-top"><span class="entry-ico">' + icon(c.ico) + '</span>' +
          '<span class="entry-tag">' + esc(c.tag) + "</span></span>" +
          '<span class="entry-title">' + esc(c.title) + "</span>" +
          '<span class="entry-desc">' + esc(c.desc) + "</span></button>";
      }).join("") + "</div>";
    UI.qsa("[data-quick-time]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        S.setup.timeMinutes = Number(btn.getAttribute("data-quick-time"));
        renderHome();
      });
    });
    el("quickPlayBtn").addEventListener("click", function () { S.setup.mode = "pve"; go("setup"); });
    el("quickAiBtn").addEventListener("click", function () { S.setup.mode = "pve"; go("setup"); });
    el("nnueCard").addEventListener("click", function () {
      S.setup.mode = "pve"; S.setup.evalEngine = "nnue"; go("setup");
    });
    UI.qsa("[data-home-card]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var c = cards[Number(btn.getAttribute("data-home-card"))];
        if (c.mode) { S.setup.mode = c.mode; go("setup"); return; }
        go(c.route);
      });
    });
    var wins = lib.filter(function (g) {
      return (g.playerSide === "white" && g.result === "1-0") ||
             (g.playerSide === "black" && g.result === "0-1");
    }).length;
    el("homeStats").innerHTML = [
      { k: "账号", v: user ? user.nickname : "未登录", d: user ? "ELO " + user.elo : "登录后记录战绩" },
      { k: "已存对局", v: String(lib.length), d: "胜 " + wins + " 局（对局库）" },
      { k: "开局热记录", v: String(Store.heatCount()), d: "局面访问计数" },
      { k: "引擎模式", v: EC.mode === "worker" ? "Worker" : "主线程", d: "计算不阻塞界面" }
    ].map(function (s) {
      return '<div class="stat-card"><div class="k">' + esc(s.k) + '</div><div class="v">' +
        esc(s.v) + '</div><div class="d">' + esc(s.d) + "</div></div>";
    }).join("");
    hydrate();
  }

  /* ================= 渲染：对局 ================= */

  function renderSetup() {
    var mode = S.setup.mode;
    var nnueDepth = { 0: 1, 1: 2, 2: 4 };
    var diffItems = difficultyList().map(function (d) {
      var depth = (S.setup.evalEngine === "nnue" && nnueDepth[d.index]) ? nnueDepth[d.index] : d.depth;
      return { id: d.index, label: d.label, sub: "深度 " + depth };
    });
    var html =
      '<div class="setup-title">' + (mode === "pvp" ? "双人对战" : "人机对战") + "</div>" +
      '<div class="setup-sub">' +
      (mode === "pvp"
        ? "两个人轮流在同一块棋盘上走子，选好时限后开始。"
        : "选好执子、难度与时限，点「开始对局」进入棋盘。") +
      "</div>" +
      '<div class="setup-grid setup-grid-single">' +
      '<div><div class="field-label">模式</div>' + UI.chipRow("mode", [
        { id: "pve", label: "人机对战" }, { id: "pvp", label: "双人对战" }
      ], mode) + "</div>";
    if (mode === "pve") {
      html +=
        '<div><div class="field-label">执子</div>' + UI.chipRow("side", [
          { id: "white", label: "执白" }, { id: "black", label: "执黑" }, { id: "random", label: "随机" }
        ], S.setup.side) + "</div>" +
        '<div><div class="field-label">AI 难度</div>' + UI.chipRow("difficulty", diffItems, S.setup.difficulty) + "</div>" +
        '<div><div class="field-label">评估引擎</div>' + UI.chipRow("evalEngine", [
          { id: "pesto", label: "PeSTO", sub: "经典评估" },
          { id: "nnue", label: "NNUE", sub: "神经网络 · 每日限额" }
        ], S.setup.evalEngine) +
        '<p class="dim" id="nnueQuotaNote" style="margin-top:6px">' +
        (S.setup.evalEngine === "nnue"
          ? (window.Cloud && Cloud.loggedIn
            ? esc(nnueQuotaText(nnueState.quota) || "NNUE 今日额度加载中…")
            : "NNUE 评估需要登录后使用（普通用户每日 2 局，会员每日 5 局）")
          : "PeSTO 为经典评估，不限局数；NNUE 为自研神经网络评估，登录后可用。") +
        "</p></div>";
    }
    html +=
      '<div><div class="field-label">时限</div>' + UI.chipRow("time", Store.TIME_OPTIONS, S.setup.timeMinutes) + "</div>" +
      "</div>" +
      '<button class="btn primary setup-start" id="startGameBtn">' + icon("play") +
      "<span>开始对局</span></button>" +
      '<div class="setup-foot"><button class="btn ghost" id="setupBackBtn">' + icon("arrow-left") +
      "<span>返回首页</span></button>" +
      "</div>";
    el("setupPanel").innerHTML = html;
    UI.qsa("[data-chip]", el("setupPanel")).forEach(function (chip) {
      chip.addEventListener("click", function () {
        var name = chip.getAttribute("data-chip");
        var value = chip.getAttribute("data-value");
        if (name === "mode") { S.setup.mode = value; }
        if (name === "side") { S.setup.side = value; }
        if (name === "difficulty") { S.setup.difficulty = Number(value); }
        if (name === "time") { S.setup.timeMinutes = Number(value); }
        if (name === "evalEngine") { S.setup.evalEngine = value; }
        renderSetup();
      });
    });
    if (mode === "pve" && S.setup.evalEngine === "nnue" && window.Cloud && Cloud.loggedIn) {
      refreshNnueQuota().then(function (q) {
        var note = el("nnueQuotaNote");
        if (note && q) { note.textContent = nnueQuotaText(q); }
      });
    }
    el("startGameBtn").addEventListener("click", function () {
      var start = function () {
        newGame({ mode: S.setup.mode, side: S.setup.side, difficulty: S.setup.difficulty,
          timeMinutes: S.setup.timeMinutes, evalEngine: S.setup.evalEngine });
        go("game");
      };
      if (S.setup.mode === "pve" && S.setup.evalEngine === "nnue") {
        var btn = el("startGameBtn");
        btn.disabled = true;
        btn.innerHTML = icon("loader") + "<span>加载 NNUE…</span>";
        hydrate();
        claimNnueGame().then(function (ok) {
          if (ok) { start(); } else { renderSetup(); }
        });
        return;
      }
      start();
    });
    el("setupBackBtn").addEventListener("click", function () { go("home"); });
    hydrate();
  }

  function restartGame() {
    var g = S.game;
    if (!g) { go("setup"); return; }
    if (g.puzzleIdx !== undefined) { startPuzzle(g.puzzleIdx, g.course); return; }
    var start = function () {
      newGame({
        mode: g.mode,
        side: g.playerSide,
        difficulty: g.difficulty,
        timeMinutes: g.timeMinutes,
        evalEngine: g.evalEngine,
        fen: g.startFen || undefined,
        endgameType: g.endgameType || undefined
      });
    };
    if (g.mode === "pve" && g.evalEngine === "nnue") {
      claimNnueGame().then(function (ok) { if (ok) { start(); } });
      return;
    }
    start();
  }

  function renderGameHead() {
    var g = S.game;
    var head = el("gameHead");
    if (!g || !head) { return; }
    var timeLabel = g.timeMinutes > 0 ? g.timeMinutes + " 分钟" : "不限时";
    var summary = g.mode === "online"
      ? "联机对战 · 房间 " + g.roomCode + " · " + timeLabel +
        (g.roomStatus === "waiting" ? " · 等待对手加入（5 分钟无人加入自动取消）" : "")
      : g.mode === "pvp"
      ? "双人对战 · " + timeLabel
      : g.mode === "endgame"
        ? "残局训练 · " + (g.endgameType || "")
        : "人机对战 · " + difficultyLabel(g.difficulty) +
          (g.evalEngine === "nnue" ? " · NNUE" : "") + " · 执" +
          (g.playerSide === "white" ? "白" : "黑") + " · " + timeLabel;
    if (g.mode === "online") {
      var drawBtns = "";
      if (g.drawOfferBy && g.drawOfferBy !== g.playerSide && g.roomStatus === "active") {
        drawBtns = '<button class="btn primary" id="headDrawAccept">接受和棋</button>' +
          '<button class="btn ghost" id="headDrawDecline">拒绝</button>';
      }
      head.innerHTML =
        '<span class="game-head-summary">' + esc(summary) + "</span>" +
        '<span class="game-head-actions">' + drawBtns +
        '<button class="btn ghost" id="headCopyCodeBtn">' + icon("copy") + "<span>复制邀请码</span></button>" +
        (g.roomStatus === "finished"
          ? '<button class="btn ghost" id="headRematchBtn">' + icon("refresh-cw") + "<span>再来一局</span></button>"
          : "") +
        (g.roomStatus === "waiting" && !g.spectator
          ? '<button class="btn primary" id="headAiBtn">' + icon("cpu") + "<span>先和 AI 练一局</span></button>" +
            '<button class="btn ghost" id="headCancelBtn">取消房间</button>'
          : "") +
        '<button class="btn ghost" id="headLobbyBtn">' + icon("arrow-left") + "<span>大厅</span></button>" +
        "</span>";
      el("headCopyCodeBtn").addEventListener("click", function () {
        UI.copyText(g.roomCode, "邀请码已复制：" + g.roomCode);
      });
      el("headLobbyBtn").addEventListener("click", function () { go("online"); });
      var rematchBtn = el("headRematchBtn");
      if (rematchBtn) {
        rematchBtn.addEventListener("click", function () {
          onlineApi("/api/rooms/" + g.roomCode + "/rematch", "POST", {}).then(function (data) {
            if (data.ok) { enterRoom(data.room); }
            else { UI.toast(data.error || "再来一局失败"); }
          }).catch(function () { UI.toast("连不上服务器"); });
        });
      }
      var aiBtn = el("headAiBtn");
      if (aiBtn) {
        aiBtn.addEventListener("click", function () {
          onlineApi("/api/rooms/" + g.roomCode + "/cancel", "POST", {}).catch(function () {});
          S.setup.mode = "pve";
          go("setup");
          UI.toast("已取消等待，来和 AI 练一局");
        });
        el("headCancelBtn").addEventListener("click", function () {
          onlineApi("/api/rooms/" + g.roomCode + "/cancel", "POST", {}).then(function (data) {
            if (data.ok) { UI.toast("房间已取消"); go("online"); }
            else { UI.toast(data.error || "取消失败"); }
          }).catch(function () { UI.toast("连不上服务器"); });
        });
      }
      var acceptBtn = el("headDrawAccept");
      if (acceptBtn) {
        acceptBtn.addEventListener("click", function () { onlineDraw("accept"); });
        el("headDrawDecline").addEventListener("click", function () { onlineDraw("decline"); });
      }
      hydrate();
      return;
    }
    head.innerHTML =
      '<span class="game-head-summary">' + esc(summary) + "</span>" +
      '<span class="game-head-actions">' +
      (g.puzzle
        ? '<button class="btn ghost" id="headPuzzleBtn">' + icon("arrow-left") + "<span>" +
          (g.course ? "返回课程" : "返回题库") + "</span></button>"
        : '<button class="btn ghost" id="headSetupBtn">' + icon("sliders-horizontal") + "<span>重新设置</span></button>") +
      '<button class="btn ghost" id="headRestartBtn">' + icon("refresh-cw") + "<span>再来一局</span></button>" +
      "</span>";
    var puzzleBtn = el("headPuzzleBtn");
    if (puzzleBtn) {
      puzzleBtn.addEventListener("click", function () { go(g.course ? "course" : "puzzle"); });
    }
    var setupBtn = el("headSetupBtn");
    if (setupBtn) setupBtn.addEventListener("click", function () {
      if (g.mode === "pve" || g.mode === "pvp") {
        S.setup.mode = g.mode;
        S.setup.side = g.playerSide;
        S.setup.difficulty = g.difficulty;
        S.setup.timeMinutes = g.timeMinutes;
      }
      go("setup");
    });
    el("headRestartBtn").addEventListener("click", restartGame);
    hydrate();
  }

  function playerInfo(g, side) {
    var user = Store.currentUser();
    if (g.mode === "pvp") {
      return { name: sideLabel(side), sub: "双人对战", avatar: Store.avatarSrc(side === "white" ? 9 : 0) };
    }
    if (g.mode === "online" && side !== g.playerSide) {
      return {
        name: g.opponentName || "等待对手…",
        sub: sideLabel(side) + " · 联机",
        avatar: Store.avatarSrc(0)
      };
    }
    if (side === g.playerSide) {
      return {
        name: user ? user.nickname : "你",
        sub: sideLabel(side) + (user ? " · ELO " + user.elo : ""),
        avatar: Store.avatarSrc(user ? user.avatarIndex : settings().avatarIndex)
      };
    }
    return {
      name: "ykx-chess AI",
      sub: sideLabel(side) + " · " + difficultyLabel(g.difficulty),
      avatar: Store.avatarSrc(0)
    };
  }

  function renderStatusBar() {
    var g = S.game;
    if (!g) { return; }
    var flip = boardFlipped(g);
    var topSide = flip ? "white" : "black";
    var botSide = other(topSide);
    [["sbTop", topSide], ["sbBot", botSide]].forEach(function (pair) {
      var info = playerInfo(g, pair[1]);
      el(pair[0] + "Avatar").src = info.avatar;
      el(pair[0] + "Name").textContent = info.name;
      el(pair[0] + "Meta").textContent = info.sub;
      var clock = el(pair[0] + "Clock");
      clock.textContent = g.clocks ? UI.formatClock(g.clocks[pair[1]]) : "∞";
      clock.classList.toggle("active", !g.result && currentState(g).turn === pair[1]);
      clock.classList.toggle("low", !!(g.clocks && g.clocks[pair[1]] < 30));
    });
    var st = currentState(g);
    el("sbTurn").innerHTML = g.result
      ? esc(g.result + " · " + g.reason)
      : '<span class="turn-dot' + (st.turn === "black" ? " black" : "") + '"></span>' +
        sideLabel(st.turn) + "行棋" + (E.quickInCheck(st.board, st.turn) ? " · 将军" : "");
    el("sbNote").textContent = g.viewPly !== null && g.viewPly !== undefined
      ? "复盘查看第 " + g.viewPly + " 步（点「回到实况」继续）"
      : (g.note || (g.records.length ? E.detectOpening(g.records) : "准备就绪"));
  }

  function setThinking(busy, text) {
    var bar = el("thinkingBar");
    if (!bar) { return; }
    bar.classList.toggle("busy", !!busy);
    bar.style.display = settings().showThinkingBar ? "" : "none";
    el("thinkingText").textContent = busy ? (text || "AI 思考中") : "引擎待机";
    el("thinkingMeta").textContent = busy ? (EC.mode === "worker" ? "Worker" : "主线程") : "—";
    var fill = el("thinkingFill");
    if (busy) {
      var start = Date.now();
      fill.style.width = "8%";
      if (setThinking.timer) { clearInterval(setThinking.timer); }
      setThinking.timer = setInterval(function () {
        var pct = Math.min(92, 8 + (Date.now() - start) / 90);
        fill.style.width = pct + "%";
      }, 120);
    } else {
      if (setThinking.timer) { clearInterval(setThinking.timer); setThinking.timer = null; }
      fill.style.width = "0%";
    }
  }

  function boardFlipped(g) {
    var flip = !!settings().boardFlip;
    if (g && g.mode !== "pvp" && g.playerSide === "black") { flip = !flip; }
    return flip;
  }

  function renderBoardOnly() {
    var g = S.game;
    if (!g) { return; }
    var st = viewState(g);
    var live = g.viewPly === null || g.viewPly === undefined;
    var lastRec = live
      ? g.records[g.records.length - 1]
      : g.records[(g.viewPly || 1) - 1];
    var checkSq = null;
    if (E.quickInCheck(st.board, st.turn)) {
      var king = st.turn === "white" ? "K" : "k";
      for (var r = 0; r < 8; r++) {
        for (var c = 0; c < 8; c++) {
          if (st.board[r][c] === king) { checkSq = { r: r, c: c }; }
        }
      }
    }
    UI.paintBoard(el("board"), {
      board: st.board,
      pieceSet: settings().pieceSet,
      flip: boardFlipped(g),
      selected: live ? g.selected : null,
      targets: live && settings().showLegalMoves ? g.targets : [],
      last: lastRec ? { fr: lastRec.move.fr, fc: lastRec.move.fc, tr: lastRec.move.mv.r, tc: lastRec.move.mv.c } : null,
      hintFrom: live && g.hint ? { r: g.hint.fr, c: g.hint.fc } : null,
      hintTo: live && g.hint ? { r: g.hint.mv.r, c: g.hint.mv.c } : null,
      check: checkSq,
      draggable: live && isHumanTurn(g) && !g.aiBusy
    });
    var showCoords = settings().showCoords;
    el("coordFiles").style.visibility = showCoords ? "" : "hidden";
    el("coordRanks").style.visibility = showCoords ? "" : "hidden";
    UI.paintCoords(el("coordFiles"), el("coordRanks"), boardFlipped(g));
  }

  function renderBanner() {
    var g = S.game;
    var banner = el("gameBanner");
    if (!g || !g.result) { banner.hidden = true; banner.textContent = ""; return; }
    var cls = "banner draw";
    var text = "和棋 · " + g.reason + "（" + g.result + "）";
    if (g.result !== "1/2-1/2") {
      var winner = g.result === "1-0" ? "white" : "black";
      text = sideLabel(winner) + "胜 · " + g.reason + "（" + g.result + "）";
      if (g.mode !== "pvp") { cls = winner === g.playerSide ? "banner win" : "banner lose"; }
      else { cls = "banner win"; }
    }
    banner.className = cls;
    banner.textContent = text + (g.note ? " · " + g.note : "");
    banner.hidden = false;
  }

  function renderActions() {
    var g = S.game;
    var live = g && (g.viewPly === null || g.viewPly === undefined);
    var buttons = [
      { id: "actNew", ico: "refresh-cw", label: "再来一局" },
      { id: "actUndo", ico: "undo-2", label: "悔棋", disabled: !g || g.records.length === 0 || g.aiBusy || g.mode === "online" },
      { id: "actHint", ico: "lightbulb", label: "提示", disabled: !g || !!g.result || g.aiBusy || !live || g.mode === "online" },
      { id: "actFlip", ico: "repeat-2", label: "翻转" },
      { id: "actDraw", ico: "message-circle", label: "求和", disabled: !g || !!g.result },
      { id: "actResign", ico: "flag", label: "认输", disabled: !g || !!g.result, cls: "danger" },
      { id: "actPgn", ico: "download", label: "导出 PGN", disabled: !g || g.records.length === 0 },
      { id: "actFen", ico: "copy", label: "复制 FEN", disabled: !g },
      { id: "actShare", ico: "send-horizontal", label: "分享对局", disabled: !g || g.records.length === 0 }
    ];
    if (g && !live) {
      buttons.unshift({ id: "actLive", ico: "play", label: "回到实况", cls: "primary" });
    }
    el("boardActions").innerHTML = buttons.map(function (b) {
      return '<button class="btn ' + (b.cls || "") + '" id="' + b.id + '"' +
        (b.disabled ? " disabled" : "") + ">" + icon(b.ico) + "<span>" + esc(b.label) + "</span></button>";
    }).join("");
    hydrate();
    function on(id, fn) { var n = el(id); if (n) { n.addEventListener("click", fn); } }
    on("actLive", function () { g.viewPly = null; renderGame(); });
    on("actNew", function () {
      if (g && g.mode === "online") { go("online"); return; }
      restartGame();
    });
    on("actUndo", undoMove);
    on("actHint", requestHint);
    on("actFlip", function () {
      Store.setSetting("boardFlip", !settings().boardFlip, true);
      renderGame();
    });
    on("actDraw", offerDraw);
    on("actResign", resignGame);
    on("actPgn", function () {
      UI.download("ykx-chess-game.pgn", buildPgnText(g));
      UI.toast("PGN 已导出");
    });
    on("actFen", function () { UI.copyText(E.fenFromState(viewState(g)), "FEN 已复制"); });
    on("actShare", function () {
      var text = "我在 ykx-chess 下了一局" + (g.result ? "（" + g.result + "）" : "") +
        "\nhttps://ykx-chess.pages.dev/\n\n" + buildPgnText(g);
      if (navigator.share) {
        navigator.share({ title: "ykx-chess 对局", text: text }).catch(function () {});
      } else {
        UI.copyText(text, "对局已复制，发给朋友吧");
      }
    });
  }

  function renderGame() {
    if (!S.game || S.game.mode !== "online") {
      var cp = el("chatPanel");
      if (cp) { cp.hidden = true; }
      stopChatPoll();
    }
    if (!S.game) { go("setup"); return; }
    renderGameHead();
    renderStatusBar();
    setThinking(S.game.aiBusy, S.game.aiBusy ? "AI 思考中" : null);
    renderBoardOnly();
    renderActions();
    renderBanner();
    renderTabs();
    hydrate();
  }

  /* ================= 渲染：右侧标签页 ================= */

  function dimRow(label, item) {
    var pct = item ? item.whitePercent : 50;
    var val = item ? item.whiteDisplay : "+0.0";
    var pos = pct >= 50;
    var left = pos ? 50 : pct;
    var width = Math.abs(pct - 50);
    return '<div class="dim-row"><span>' + esc(label) + '</span>' +
      '<span class="dim-track"><span class="mid"></span><span class="bar ' + (pos ? "pos" : "neg") +
      '" style="left:' + left + "%;width:" + width + '%"></span></span>' +
      '<span class="dim-val">' + esc(val) + "</span></div>";
  }

  function renderTabs() {
    var g = S.game;
    if (!g) { return; }
    var st = viewState(g);
    var report = E.report(st);
    el("tab-situation").innerHTML =
      UI.panelTitle("局面评估", "gauge") +
      '<div class="eval-bar"><div class="white" style="width:' + report.bar.whitePercent + '%"></div></div>' +
      '<div class="eval-row"><span>白方 ' + report.bar.whitePercent.toFixed(0) + '%</span>' +
      "<span>" + esc(report.verdict.text) + " · " + esc(report.scoreDisplay) + "</span>" +
      "<span>黑方 " + report.bar.blackPercent.toFixed(0) + "%</span></div>" +
      dimRow("子力", report.items.material) +
      dimRow("位置", report.items.position) +
      dimRow("兵结构", report.items.pawnStructure) +
      dimRow("王安全", report.items.kingSafety) +
      dimRow("主动权", report.items.initiative) +
      UI.kv("开局", esc(g.records.length ? E.detectOpening(g.records) : "—")) +
      UI.kv("步数", String(g.records.length)) +
      UI.kv("FEN", '<span class="mono">' + esc(E.fenFromState(st)) + "</span>");

    if (g.records.length === 0) {
      el("tab-moves").innerHTML = UI.empty("还没有走子，点击棋子开始。", "list-ordered");
    } else {
      var rows = "";
      for (var i = 0; i < g.records.length; i += 2) {
        rows += '<span class="idx">' + (i / 2 + 1) + ".</span>" +
          moveCell(g, i) + moveCell(g, i + 1);
      }
      el("tab-moves").innerHTML = '<div class="move-list">' + rows + "</div>" +
        '<p class="dim" style="margin-top:8px">点击任意一步可回看该局面。</p>';
      UI.qsa("[data-ply]", el("tab-moves")).forEach(function (node) {
        node.addEventListener("click", function () {
          g.viewPly = Number(node.getAttribute("data-ply"));
          renderGame();
        });
      });
    }

    renderReplayTab(g);
    renderEngineTab(g);
    hydrate();
  }

  function moveCell(g, i) {
    var rec = g.records[i];
    if (!rec) { return '<span class="mv empty"></span>'; }
    var activePly = (g.viewPly === null || g.viewPly === undefined) ? g.records.length : g.viewPly;
    return '<span class="mv' + (activePly === i + 1 ? " active" : "") + '" data-ply="' + (i + 1) + '">' +
      esc(rec.san) + (rec.fromBook ? ' <span class="tag book">库</span>' : "") + "</span>";
  }

  function renderReplayTab(g) {
    var ply = (g.viewPly === null || g.viewPly === undefined) ? g.records.length : g.viewPly;
    var html = UI.panelTitle("复盘", "list-ordered") +
      '<div class="btn-group">' +
      '<button class="btn" id="rpStart">⏮ 开局</button>' +
      '<button class="btn" id="rpPrev">◀ 上一步</button>' +
      '<button class="btn" id="rpNext">下一步 ▶</button>' +
      '<button class="btn" id="rpEnd">终局 ⏭</button></div>' +
      UI.kv("当前步", ply + " / " + g.records.length) +
      '<div class="btn-group" style="margin-top:8px">' +
      '<button class="btn primary" id="rpAnalyze"' + (g.records.length === 0 ? " disabled" : "") + ">" +
      icon("sparkles") + "<span>引擎复盘分析</span></button></div>" +
      '<div id="rpResult" style="margin-top:10px">';
    if (g.analysis) {
      html += g.analysis.map(function (a) {
        var cls = a.classification && a.classification.cls ? a.classification.cls : "neutral";
        var label = a.classification ? a.classification.label : "";
        return '<div class="q-row"><span class="ply">' + (Math.floor(a.ply / 2) + 1) +
          (a.side === "black" ? "…" : ".") + '</span><span class="san">' + esc(a.san) + "</span>" +
          '<span><span class="tag ' + esc(cls) + '">' + esc(label) + "</span> " +
          '<span class="dim">损失 ' + Math.max(0, Math.round(a.drop)) + "cp</span></span></div>";
      }).join("");
    } else {
      html += UI.empty("复盘分析会逐着给出评分与分类（好着 / 错着 / 漏着等）。", "sparkles");
    }
    html += "</div>";
    el("tab-replay").innerHTML = html;
    function setPly(p) {
      g.viewPly = Math.max(0, Math.min(g.records.length, p));
      if (g.viewPly === g.records.length) { g.viewPly = null; }
      renderGame();
    }
    el("rpStart").addEventListener("click", function () { setPly(0); });
    el("rpPrev").addEventListener("click", function () { setPly(ply - 1); });
    el("rpNext").addEventListener("click", function () { setPly(ply + 1); });
    el("rpEnd").addEventListener("click", function () { setPly(g.records.length); });
    var analyzeBtn = el("rpAnalyze");
    if (analyzeBtn) {
      analyzeBtn.addEventListener("click", function () {
        analyzeBtn.disabled = true;
        analyzeBtn.innerHTML = icon("loader") + "<span>分析中…</span>";
        hydrate();
        applyEvalMode("pesto");
        EC.analyzeGame(g.states, {
          depth: Math.min(4, settings().analysisDepth),
          timeMs: Math.min(800, settings().analysisTimeMs)
        }).then(function (out) {
          g.analysis = out;
          renderTabs();
        }).catch(function (err) {
          UI.toast("复盘分析失败：" + err.message);
          renderTabs();
        });
      });
    }
  }

  function renderEngineTab(g) {
    el("tab-engine").innerHTML =
      UI.panelTitle("引擎", "cpu") +
      UI.kv("运行模式", EC.mode === "worker" ? "Web Worker" : "主线程（兜底）") +
      UI.kv("分析深度", String(settings().analysisDepth)) +
      UI.kv("分析时限", settings().analysisTimeMs + " ms") +
      '<div class="btn-group" style="margin:8px 0">' +
      '<button class="btn primary" id="engSearch">' + icon("search-check") + "<span>分析当前局面</span></button>" +
      '<button class="btn" id="engSelfTest">' + icon("shield-check") + "<span>perft 自测</span></button></div>" +
      '<div id="engOut">' + UI.empty("分析结果会显示最佳走法、评分与主变例。", "cpu") + "</div>" +
      UI.panelTitle("导入 / 导出", "file-text") +
      '<div class="field"><div class="field-label">FEN</div>' +
      '<input class="input mono" id="fenInput" value="' + esc(E.fenFromState(viewState(g))) + '" /></div>' +
      '<div class="btn-group"><button class="btn" id="fenLoad">以此 FEN 开局</button>' +
      '<button class="btn" id="fenCopy">复制 FEN</button></div>' +
      '<div class="field" style="margin-top:12px"><div class="field-label">PGN</div>' +
      '<textarea class="textarea" id="pgnInput" placeholder="粘贴 PGN 后点导入，或点导出生成当前对局 PGN"></textarea></div>' +
      '<div class="btn-group"><button class="btn" id="pgnImport">导入 PGN</button>' +
      '<button class="btn" id="pgnExport">生成 PGN</button></div>';
    hydrate();

    el("engSearch").addEventListener("click", function () {
      var st = viewState(g);
      var out = el("engOut");
      out.innerHTML = UI.empty("引擎计算中…", "loader");
      hydrate();
      EC.search({
        board: st.board, side: st.turn, castling: st.castling, enPassant: st.enPassant,
        depth: settings().analysisDepth, timeMs: settings().analysisTimeMs
      }).then(function (res) {
        if (!res || !res.bestMove) {
          out.innerHTML = UI.empty("当前局面无合法走法。", "triangle-alert");
          hydrate();
          return;
        }
        var pvText = (res.pv || []).map(function (m) { return coordOf(m); }).join(" ");
        out.innerHTML =
          '<div class="best-move"><span class="san">' + esc(E.sanForMove(st.board, res.bestMove, true)) +
          '</span><span class="sc">' + esc(E.formatEvalScore(res.bestScore || 0)) + "</span></div>" +
          UI.kv("深度", String(res.depth || "-")) +
          UI.kv("节点", E.formatNumber ? E.formatNumber(res.nodes || 0) : String(res.nodes || 0)) +
          UI.kv("用时", (res.time || 0) + " ms") +
          '<div class="pv-line">PV: ' + esc(pvText || "—") + "</div>";
        hydrate();
      }).catch(function (err) {
        out.innerHTML = UI.empty("分析失败：" + err.message, "triangle-alert");
        hydrate();
      });
    });

    el("engSelfTest").addEventListener("click", function () {
      var out = el("engOut");
      out.innerHTML = UI.empty("perft 自测中（深度 1–4）…", "loader");
      hydrate();
      EC.selfTest().then(function (res) {
        out.innerHTML = res.results.map(function (r) {
          return UI.kv("perft(" + r.depth + ")",
            r.got + " / " + r.want + " " + (r.ok ? "✓" : "✗"));
        }).join("") + UI.kv("结论", res.ok ? "全部通过" : "存在偏差");
        hydrate();
      }).catch(function (err) {
        out.innerHTML = UI.empty("自测失败：" + err.message, "triangle-alert");
        hydrate();
      });
    });

    el("fenLoad").addEventListener("click", function () {
      var fen = el("fenInput").value.trim();
      if (!E.stateFromFEN(fen)) { UI.toast("FEN 无法识别"); return; }
      newGame({ mode: S.setup.mode, side: S.setup.side, difficulty: S.setup.difficulty, timeMinutes: S.setup.timeMinutes, fen: fen });
    });
    el("fenCopy").addEventListener("click", function () {
      UI.copyText(el("fenInput").value, "FEN 已复制");
    });
    el("pgnExport").addEventListener("click", function () {
      el("pgnInput").value = buildPgnText(g);
      UI.toast("PGN 已生成");
    });
    el("pgnImport").addEventListener("click", function () {
      var text = el("pgnInput").value.trim();
      if (!text) { UI.toast("先粘贴 PGN"); return; }
      var parsed = E.parsePGN(text);
      if (parsed.error) { UI.toast(parsed.error); return; }
      if (!parsed.moves.length) { UI.toast("PGN 里没有可识别的走法"); return; }
      var startFen = parsed.headers && parsed.headers.FEN ? parsed.headers.FEN : null;
      newGame({ mode: "pvp", difficulty: S.setup.difficulty, timeMinutes: 0, fen: startFen || undefined });
      parsed.moves.forEach(function (m) {
        var st = currentState(S.game);
        var legal = E.legalMoves(st);
        var match = null;
        legal.forEach(function (lm) {
          if (lm.fr === m.move.fr && lm.fc === m.move.fc && lm.mv.r === m.move.mv.r && lm.mv.c === m.move.mv.c) {
            if (!match || (m.move.mv.promote && lm.mv.promote === m.move.mv.promote)) { match = lm; }
          }
        });
        if (match && !S.game.result) {
          var san = E.sanForMove(st.board, match, true);
          S.game.records.push({ san: san, move: match, side: st.turn, board: st.board, coord: coordOf(match) });
          S.game.states.push(E.applyMove(st, match));
        }
      });
      var status = statusOf(S.game);
      if (status.over) { finishGame(status.result, status.reason); }
      else { renderGame(); }
      UI.toast("已导入 " + parsed.moves.length + " 步");
    });
  }

  /* ================= 棋盘交互 ================= */

  function legalFrom(g, r, c) {
    return E.legalMoves(currentState(g)).filter(function (m) { return m.fr === r && m.fc === c; });
  }

  function tryMoveTo(g, r, c) {
    if (!g.selected) { return false; }
    var candidates = legalFrom(g, g.selected.r, g.selected.c).filter(function (m) {
      return m.mv.r === r && m.mv.c === c;
    });
    if (!candidates.length) { return false; }
    if (candidates.length > 1 && candidates[0].mv.promote) {
      var side = currentState(g).turn;
      var names = { Q: "后", R: "车", B: "象", N: "马" };
      UI.openModal({
        title: "选择升变棋子",
        body: '<div class="promo-grid">' + candidates.map(function (m, i) {
          var code = (side === "white" ? "w" : "b") + String(m.mv.promote).toUpperCase();
          return '<button class="promo-btn" data-promo="' + i + '"><img src="' +
            esc(Store.pieceSrc(settings().pieceSet, code)) + '" alt="" /><span>' +
            esc(names[String(m.mv.promote).toUpperCase()] || m.mv.promote) + "</span></button>";
        }).join("") + "</div>",
        actions: [{ label: "取消", cls: "ghost" }],
        onMount: function (body) {
          UI.qsa("[data-promo]", body).forEach(function (btn) {
            btn.addEventListener("click", function () {
              UI.closeModal();
              var chosen = candidates[Number(btn.getAttribute("data-promo"))];
              if (g.mode === "online") { sendOnlineMove(chosen); }
              else { applyRecord(chosen, false); }
            });
          });
        }
      });
      return true;
    }
    if (g.mode === "online") { sendOnlineMove(candidates[0]); }
    else { applyRecord(candidates[0], false); }
    return true;
  }

  function onSquare(r, c) {
    var g = S.game;
    if (!g || g.result || g.aiBusy) { return; }
    if (g.viewPly !== null && g.viewPly !== undefined) {
      UI.toast("正在回看历史局面，点「回到实况」继续对局");
      return;
    }
    if (g.mode === "online" && g.spectator) {
      UI.toast("观战模式，不能走子");
      return;
    }
    if (g.mode === "online" && g.roomStatus !== "active") {
      UI.toast("等待对手加入，邀请码 " + g.roomCode);
      return;
    }
    if (!isHumanTurn(g)) { return; }
    if (g.selected && tryMoveTo(g, r, c)) { return; }
    var st = currentState(g);
    var piece = st.board[r][c];
    var mine = piece && ((st.turn === "white") === (piece === piece.toUpperCase()));
    if (mine) {
      g.selected = { r: r, c: c };
      g.targets = legalFrom(g, r, c).map(function (m) { return { r: m.mv.r, c: m.mv.c }; });
    } else {
      g.selected = null;
      g.targets = [];
    }
    renderBoardOnly();
  }

  function undoMove() {
    var g = S.game;
    if (!g || g.aiBusy || g.records.length === 0) { return; }
    var wasSaved = g.saved;
    if (g.mode === "pvp") {
      g.records.pop(); g.states.pop();
    } else {
      while (g.records.length > 0) {
        g.records.pop(); g.states.pop();
        if (currentState(g).turn === g.playerSide) { break; }
      }
    }
    g.result = null;
    g.reason = "";
    g.selected = null;
    g.targets = [];
    g.hint = null;
    g.viewPly = null;
    g.analysis = null;
    g.note = wasSaved ? "已记录的战绩不回滚" : "";
    if (g.clocks && !g.timerId) { startClock(); }
    renderGame();
  }

  function requestHint() {
    var g = S.game;
    if (!g || g.result || g.aiBusy) { return; }
    var st = currentState(g);
    UI.toast("引擎计算提示中…");
    applyEvalMode(g.evalEngine);
    EC.hint(st, { depth: Math.min(5, settings().analysisDepth), timeMs: Math.min(2000, settings().analysisTimeMs) })
      .then(function (res) {
        if (!res || !res.move) { UI.toast("当前局面没有可提示的走法"); return; }
        g.hint = res.move;
        g.note = "提示：" + (res.sanText || coordOf(res.move)) + (res.reason ? " · " + res.reason : "");
        renderGame();
      }).catch(function (err) { UI.toast("提示失败：" + err.message); });
  }

  function onlineDraw(action) {
    var g = S.game;
    if (!g || g.mode !== "online") { return; }
    onlineApi("/api/rooms/" + g.roomCode + "/draw", "POST", { action: action })
      .then(function (data) {
        if (!data.ok) { UI.toast(data.error || "操作失败"); return; }
        if (data.room.status === "finished") { finishOnlineGame(data.room); return; }
        g.drawOfferBy = data.room.drawOfferBy;
        if (action === "offer") { UI.toast("已向对方提议和棋"); }
        renderGame();
        scheduleOnlinePoll(1500);
      })
      .catch(function () { UI.toast("连不上服务器"); });
  }

  function offerDraw() {
    var g = S.game;
    if (!g || g.result) { return; }
    if (g.mode === "online") { onlineDraw("offer"); return; }
    if (g.mode === "pvp") {
      UI.confirm("同意和棋？", "双人对战：双方同意后本局判和。", "同意和棋", function () {
        finishGame("1/2-1/2", "双方同意和棋");
      });
      return;
    }
    var st = currentState(g);
    var score = E.evaluate(st.board, g.playerSide);
    if (Math.abs(score) < 150) {
      finishGame("1/2-1/2", "AI 接受求和");
    } else if (score >= 150) {
      UI.toast("你占优，AI 不想和棋，继续下吧");
    } else {
      UI.toast("AI 占优，拒绝求和");
    }
  }

  function resignGame() {
    var g = S.game;
    if (!g || g.result) { return; }
    if (g.mode === "online") {
      UI.confirm("确认认输？", "联机对局认输后本局结束。", "认输", function () {
        onlineApi("/api/rooms/" + g.roomCode + "/resign", "POST", {}).then(function (data) {
          if (data.ok) { finishOnlineGame(data.room); }
          else { UI.toast(data.error || "认输失败"); }
        }).catch(function () { UI.toast("连不上服务器"); });
      }, "danger");
      return;
    }
    var loser = g.mode === "pvp" ? currentState(g).turn : g.playerSide;
    UI.confirm("确认认输？", sideLabel(loser) + "认输，本局结束。", "认输", function () {
      finishGame(loser === "white" ? "0-1" : "1-0", sideLabel(loser) + "认输");
    }, "danger");
  }


  /* ================= 联机对战 ================= */

  function onlineApi(path, method, body) {
    return window.Cloud.api(path, method, body);
  }

  function reportUser(targetId, name) {
    var reason = window.prompt("举报 " + name + "，原因：");
    if (!reason) { return; }
    Cloud.api("/api/report", "POST", { targetId: targetId, reason: reason }).then(function (d) {
      UI.toast(d.ok ? "举报已提交，开发者会处理" : (d.error || "举报失败"));
    });
  }

  function onlineDot(online) {
    if (online === null || online === undefined) { return ""; }
    return '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' +
      (online ? "#22c55e" : "#94a3b8") + ';margin-right:4px"></span>' +
      (online ? "在线" : "离线");
  }

  function userActions(u) {
    if (u.isSelf) { return '<span class="dim">这是你自己</span>'; }
    var add = u.friendStatus === "accepted" ? ""
      : u.friendStatus === "pending" ? '<button class="btn ghost" disabled>已申请</button>'
      : '<button class="btn" data-user-add="' + esc(u.username) + '">加好友</button>';
    return add +
      '<button class="btn primary" data-user-challenge="' + u.id + '">对战</button>' +
      '<button class="btn" data-user-chat="' + u.id + '" data-user-name="' + esc(u.nickname) + '">聊天</button>' +
      '<button class="btn ghost" data-user-report="' + u.id + '" data-user-name="' + esc(u.nickname) + '">举报</button>';
  }

  function bindUserActions(panel) {
    UI.qsa("[data-user-add]", panel).forEach(function (b) {
      b.addEventListener("click", function () {
        Cloud.api("/api/friends", "POST", { action: "add", username: b.getAttribute("data-user-add") })
          .then(function (r) {
            UI.toast(r.ok ? "好友申请已发送" : (r.error || "添加失败"));
            if (r.ok) { renderFriends(); }
          });
      });
    });
    UI.qsa("[data-user-challenge]", panel).forEach(function (b) {
      b.addEventListener("click", function () { challengeUser(Number(b.getAttribute("data-user-challenge"))); });
    });
    UI.qsa("[data-user-chat]", panel).forEach(function (b) {
      b.addEventListener("click", function () {
        openDm(Number(b.getAttribute("data-user-chat")), b.getAttribute("data-user-name"));
      });
    });
    UI.qsa("[data-user-report]", panel).forEach(function (b) {
      b.addEventListener("click", function () {
        reportUser(Number(b.getAttribute("data-user-report")), b.getAttribute("data-user-name"));
      });
    });
  }

  function challengeUser(userId) {
    Cloud.api("/api/rooms", "POST", { side: "white", timeMinutes: 0, isPublic: false })
      .then(function (r) {
        if (!r.ok) { UI.toast(r.error || "创建房间失败"); return; }
        return Cloud.api("/api/friends", "POST", { action: "challenge", userId: userId, code: r.room.code })
          .then(function () {
            UI.toast("挑战已发送，邀请码 " + r.room.code);
            enterRoom(r.room);
          });
      });
  }

  function openDm(userId, name) {
    var panel = el(S.route === "friends" ? "friendsPagePanel" : "friendsPanel");
    if (!panel) { return; }
    function load() {
      Cloud.api("/api/dms/" + userId).then(function (d) {
        var msgs = (d.messages || []).map(function (m) {
          return '<div style="text-align:' + (m.mine ? "right" : "left") + ';margin:4px 0">' +
            '<span style="display:inline-block;padding:6px 10px;border-radius:12px;background:' +
            (m.mine ? "#2f6fed;color:#fff" : "rgba(148,163,184,.25)") + '">' + esc(m.body) + '</span></div>';
        }).join("");
        panel.innerHTML = '<div class="setup-title">与 ' + esc(name) + ' 聊天</div>' +
          '<div style="max-height:320px;overflow:auto;padding:6px 0">' +
          (msgs || '<div class="dim">还没有消息，打个招呼吧。</div>') + '</div>' +
          '<div style="display:flex;gap:8px;margin-top:10px">' +
          '<input class="input" id="dmInput" placeholder="输入消息" />' +
          '<button class="btn primary" id="dmSend" style="flex:0 0 auto">发送</button>' +
          '<button class="btn ghost" id="dmBack" style="flex:0 0 auto">返回</button></div>';
        el("dmBack").addEventListener("click", renderFriends);
        function send() {
          var text = el("dmInput").value.trim();
          if (!text) { return; }
          Cloud.api("/api/dms/" + userId, "POST", { body: text }).then(function (r) {
            if (r.ok) { load(); } else { UI.toast(r.error || "发送失败"); }
          });
        }
        el("dmSend").addEventListener("click", send);
        el("dmInput").addEventListener("keydown", function (e) { if (e.key === "Enter") { send(); } });
      });
    }
    load();
  }


  function progressBar(label, cur, goal) {
    var pct = Math.min(100, Math.round(cur / goal * 100));
    return '<div class="act-progress"><div class="act-progress-head"><span>' + esc(label) +
      '</span><span class="dim">' + Math.min(cur, goal) + " / " + goal + "</span></div>" +
      '<div class="act-track"><div class="act-fill" style="width:' + pct + '%"></div></div></div>';
  }
  function claimBtn(which, claimed, can) {
    if (claimed) return '<button class="btn ghost" disabled>已领取</button>';
    if (!can) return '<button class="btn ghost" disabled>未达标</button>';
    return '<button class="btn primary" data-claim="' + which + '">领取奖励</button>';
  }
  function titleListHtml(d) {
    if (!d.titles || !d.titles.length) {
      return '<p class="dim">还没有头衔。参加活动，或成为会员/开发者后可在这里装备。</p>';
    }
    return '<div class="title-grid">' + d.titles.map(function (t) {
      var equipped = d.equippedTitle && d.equippedTitle.key === t.key;
      return '<div style="display:flex;gap:8px;align-items:center;padding:6px 0;flex-wrap:wrap">' +
        '<span style="flex:1;min-width:140px"><span class="badge ' +
        (t.key === "developer" ? "purple" : t.key === "member" ? "gold" : "title-badge") + '">' +
        esc(t.name) + "</span></span>" +
        (equipped
          ? '<span class="dim">装备中</span><button class="btn ghost" data-title-equip="">拆卸</button>'
          : '<button class="btn" data-title-equip="' + esc(t.key) + '">装备</button>') +
        "</div>";
    }).join("") + "</div>";
  }
  var titleRerender = null;
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest("[data-title-equip]") : null;
    if (!b || b.disabled) return;
    var key = b.getAttribute("data-title-equip");
    b.disabled = true;
    b.textContent = "处理中…";
    Cloud.api("/api/me/title", "POST", { titleKey: key || null }).then(function (r) {
      UI.toast(r.ok ? (key ? "头衔已装备" : "头衔已拆卸") : (r.error || "操作失败"));
      if (r.ok && titleRerender) titleRerender();
      else { b.disabled = false; b.textContent = key ? "装备" : "拆卸"; }
    }).catch(function () {
      UI.toast("连不上服务器");
      b.disabled = false; b.textContent = key ? "装备" : "拆卸";
    });
  });
  function bindTitleButtons(box, rerender) { titleRerender = rerender; }
  function renderTitleBox() {
    var box = el("titleBox");
    if (!box || !window.Cloud || !Cloud.loggedIn) return;
    Cloud.api("/api/activity").then(function (d) {
      if (!d.ok || !d.loggedIn) return;
      box.innerHTML = '<div class="field-label">我的头衔</div>' + titleListHtml(d);
      bindTitleButtons(box, renderTitleBox);
      hydrate();
    }).catch(function () {});
  }
  function renderActivities() {
    var panel = el("activityPanel");
    if (!panel) return;
    if (!window.Cloud || !Cloud.loggedIn) {
      panel.innerHTML = '<div class="panel"><div class="setup-title">🐦 早鸟访问</div>' +
        '<p class="dim" style="line-height:1.8">活动期间注册账号，完成 3 场 AI 对局 + 5 道不同谜题，领 7 天会员和头衔「早起的棋手有兵吃！」；再完成 1 场联机对局，再领 3 天会员。老用户自动完成，可直接领取。</p></div>' +
        '<div class="panel"><div class="setup-title">💡 社区意见收集</div>' +
        '<p class="dim" style="line-height:1.8">提交至少 2 条建议，其中至少 1 条被认定为有效（被采纳或指出真实问题），领 7 天会员和头衔「社区贡献达人」。</p></div>' +
        '<div class="panel"><div class="setup-title">🤝 邀请好友</div>' +
        '<p class="dim" style="line-height:1.8">朋友注册时填写你的 UID，邀请满 1 人领 7 天会员和头衔「棋友召集人」；被邀请的朋友注册即得 7 天会员。</p></div>' +
        '<div class="panel"><div class="setup-title">🔥 每日打卡</div>' +
        '<p class="dim" style="line-height:1.8">连续打卡 7 天，领 7 天会员和头衔「天天见」。</p></div>' +
        '<div class="panel act-login"><button class="btn primary" data-route="account">登录后参加</button></div>';
      hydrate();
      return;
    }
    panel.innerHTML = '<p class="dim">加载中…</p>';
    Cloud.api("/api/activity").then(function (d) {
      if (!d.ok || !d.loggedIn) { panel.innerHTML = '<p class="dim">加载失败。</p>'; return; }
      var fmt = function (ms) { return new Date(ms).toLocaleDateString(); };
      var suggStatus = { pending: "待审核", valid: "有效 ✓", invalid: "未通过" };
      var suggColor = { pending: "#e8e2d9", valid: "#1a9e54", invalid: "#d93025" };
      panel.innerHTML =
        '<div class="panel"><div class="setup-title">🐦 早鸟访问</div>' +
        '<p class="dim">' + fmt(d.config.early.start) + " – " + fmt(d.config.early.end) +
        (d.oldUser ? " · 你是老用户，已自动完成，可直接领取" : " · 期间注册，完成任务领 7 天会员 + 头衔「早起的棋手有兵吃！」") + "</p>" +
        progressBar("AI 对局（每局至少 10 步）", d.progress.aiGames, 3) +
        progressBar("不同谜题", d.progress.puzzles, 5) +
        '<p style="margin-top:10px">' + claimBtn("early", d.claimed.early, d.canClaim.early) + "</p>" +
        '<div style="border-top:1px solid rgba(148,163,184,.2);margin-top:14px;padding-top:12px">' +
        '<p class="dim">再完成 1 场联机对局，再领 3 天会员。</p>' +
        progressBar("联机对局", d.progress.onlineGames, 1) +
        '<p style="margin-top:10px">' + claimBtn("earlyOnline", d.claimed.earlyOnline, d.canClaim.earlyOnline) + "</p></div></div>" +
        '<div class="panel"><div class="setup-title">💡 社区意见收集</div>' +
        '<p class="dim">' + fmt(d.config.community.start) + " – " + fmt(d.config.community.end) +
        " · 提交至少 2 条建议，至少 1 条有效（被采纳或指出真实问题），领 7 天会员 + 头衔「社区贡献达人」。</p>" +
        progressBar("已提交建议", d.suggestionCounts.total, 2) +
        progressBar("有效建议", d.suggestionCounts.valid, 1) +
        '<textarea class="input" id="suggestInput" rows="3" maxlength="500" placeholder="写下你的建议（10–500 字）" style="margin-top:10px;width:100%"></textarea>' +
        '<p style="margin-top:8px"><button class="btn" id="suggestBtn">提交建议</button> ' +
        claimBtn("community", d.claimed.community, d.canClaim.community) + "</p>" +
        (d.suggestions.length
          ? '<div style="margin-top:12px">' + d.suggestions.map(function (x) {
              return '<div style="padding:8px 0;border-bottom:1px solid rgba(148,163,184,.2)">' +
                '<span class="badge" style="color:' + (suggColor[x.status] || "#e8e2d9") + ';font-weight:700">' + (suggStatus[x.status] || x.status) + "</span> " + esc(x.body) +
                ' <span class="dim">' + new Date(x.createdAt).toLocaleDateString() + "</span></div>";
            }).join("") + "</div>"
          : "") +
        "</div>" +
        '<div class="panel"><div class="setup-title">🤝 邀请好友</div>' +
        '<p class="dim">' + fmt(d.config.invite.start) + " – " + fmt(d.config.invite.end) +
        " · 朋友注册时填写你的 UID，邀请满 1 人领 7 天会员 + 头衔「棋友召集人」；被邀请的朋友注册即得 7 天会员。</p>" +
        '<p>我的邀请码（UID）：<strong>' + esc(d.uid || (window.Cloud && Cloud.state && Cloud.state.uid) || "—") + "</strong></p>" +
        progressBar("已邀请人数", d.inviteCount || 0, 1) +
        '<p style="margin-top:10px">' + claimBtn("invite", d.claimed.invite, d.canClaim.invite) + "</p></div>" +
        '<div class="panel"><div class="setup-title">🔥 每日打卡</div>' +
        '<p class="dim">' + fmt(d.config.checkin.start) + " – " + fmt(d.config.checkin.end) +
        " · 连续打卡 7 天，领 7 天会员 + 头衔「天天见」。</p>" +
        progressBar("连续打卡天数", d.checkinStreak || 0, 7) +
        '<p style="margin-top:10px"><button class="btn" id="checkinBtn"' + (d.checkedInToday ? " disabled" : "") + ">" +
        (d.checkedInToday ? "今日已打卡" : "今日打卡") + "</button> " +
        claimBtn("checkin", d.claimed.checkin, d.canClaim.checkin) + "</p></div>" +
        '<div class="panel act-titles"><div class="setup-title">我的头衔</div>' +
        titleListHtml(d) + "</div>";
      UI.qsa("[data-claim]", panel).forEach(function (b) {
        b.addEventListener("click", function () {
          b.disabled = true;
          Cloud.api("/api/activity/claim", "POST", { activity: b.getAttribute("data-claim") })
            .then(function (r) {
              UI.toast(r.ok ? "奖励已到账：" + r.days + " 天会员" + (r.title ? " + 头衔「" + r.title.name + "」" : "") : (r.error || "领取失败"));
              renderActivities();
            }).catch(function () { UI.toast("连不上服务器"); renderActivities(); });
        });
      });
      var checkinBtn = el("checkinBtn");
      if (checkinBtn) checkinBtn.addEventListener("click", function () {
        checkinBtn.disabled = true;
        Cloud.api("/api/activity/checkin", "POST", {}).then(function (r) {
          UI.toast(r.ok ? "打卡成功，已连续 " + r.streak + " 天" : (r.error || "打卡失败"));
          renderActivities();
        }).catch(function () { UI.toast("连不上服务器"); renderActivities(); });
      });
      el("suggestBtn").addEventListener("click", function () {
        var text = el("suggestInput").value.trim();
        Cloud.api("/api/activity/suggest", "POST", { body: text }).then(function (r) {
          UI.toast(r.ok ? "建议已提交，等待审核" : (r.error || "提交失败"));
          if (r.ok) renderActivities();
        }).catch(function () { UI.toast("连不上服务器"); });
      });
      bindTitleButtons(panel, renderActivities);
      hydrate();
    }).catch(function () { panel.innerHTML = '<p class="dim">加载失败。</p>'; });
  }

  function renderAnnouncements() {
    var panel = el("announcePanel");
    if (!panel) { return; }
    panel.innerHTML = '<p class="dim">加载中…</p>';
    var kinds = { version: "版本更新", maintenance: "维护通知", activity: "活动通知" };
    Cloud.api("/api/announcements").then(function (d) {
      if (!d.ok || !(d.announcements || []).length) {
        panel.innerHTML = '<p class="dim">暂无公告。</p>';
        return;
      }
      var en = Boolean(window.I18n && I18n.lang === "en");
      panel.innerHTML = d.announcements.map(function (a) {
        var img = a.imageUrl || "";
        if (en && img.indexOf("promo-zh") >= 0) { img = img.replace("promo-zh", "promo-en"); }
        if (!en && img.indexOf("promo-en") >= 0) { img = img.replace("promo-en", "promo-zh"); }
        return '<div class="announce-card">' +
          (img ? '<img class="announce-img" src="' + esc(img) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'" />' : "") +
          '<span class="badge">' + (kinds[a.kind] || "公告") + '</span> ' +
          '<strong>' + esc(a.title) + '</strong> ' +
          '<span class="dim">' + new Date(a.createdAt).toLocaleDateString() + '</span>' +
          (a.body ? '<p class="dim" style="margin:6px 0 0">' + esc(a.body).replace(/\n/g, "<br />") + '</p>' : "") +
          '</div>';
      }).join("");
    }).catch(function () { panel.innerHTML = '<p class="dim">加载失败。</p>'; });
  }

  function renderFriends() {
    var panel = el(S.route === "friends" ? "friendsPagePanel" : "friendsPanel");
    if (!panel) { return; }
    if (!window.Cloud || !Cloud.loggedIn) {
      panel.innerHTML = S.route === "friends"
        ? '<p class="dim">登录云端账号后才能使用好友功能。</p><button class="btn primary" data-route="account">去登录</button>'
        : "";
      hydrate();
      return;
    }
    Cloud.api("/api/friends").then(function (d) {
      if (!d.ok) { return; }
      var rows = (d.friends || []).map(function (f) {
        var state = f.status === "accepted" ? "好友 · ELO " + f.elo
          : f.direction === "incoming" ? "请求加你为好友" : "等待对方同意";
        return '<div style="display:flex;gap:8px;align-items:center;padding:6px 0;flex-wrap:wrap">' +
          '<span style="flex:1;min-width:160px"><strong>' + esc(f.nickname) + '</strong>' + badgeHtml(f.role, f.member, f.title) + ' @' + esc(f.username) +
          (f.uid ? ' <span class="dim">UID ' + esc(f.uid) + '</span>' : "") +
          ' <span class="dim">' + state + '</span> ' + onlineDot(f.online) + '</span>' +
          (f.status === "accepted" ? userActions({ id: f.userId, username: f.username, nickname: f.nickname, friendStatus: "accepted" }) : "") +
          (f.status !== "accepted" && f.direction === "incoming"
            ? '<button class="btn primary" data-friend-accept="' + f.id + '">同意</button>' : "") +
          '<button class="btn ghost" data-friend-remove="' + f.id + '">' +
          (f.status === "accepted" ? "删除" : "取消") + '</button></div>';
      }).join("");
      panel.innerHTML = '<div class="friends-cols"><div class="friends-col"><div class="setup-title">私信</div><div id="dmInbox"><p class="dim">加载中…</p></div></div>' +
        '<div class="friends-col"><div class="setup-title">好友</div>' +
        '<div style="display:flex;gap:8px;margin:10px 0">' +
        '<input class="input" id="userSearchInput" placeholder="搜索用户名 / 昵称 / UID" />' +
        '<button class="btn primary" id="userSearchBtn" style="flex:0 0 auto">搜索</button></div>' +
        '<div id="userSearchResults"></div>' +
        (rows || '<div class="dim" style="padding:6px 0">还没有好友，先搜索添加。</div>') + '</div></div>';
      function doSearch() {
        var q = el("userSearchInput").value.trim();
        if (!q) { return; }
        Cloud.api("/api/users/search?q=" + encodeURIComponent(q)).then(function (r) {
          var box = el("userSearchResults");
          if (!r.ok || !(r.users || []).length) {
            box.innerHTML = '<div class="dim" style="padding:6px 0">没找到这个用户。</div>';
            return;
          }
          box.innerHTML = r.users.map(function (u) {
            return '<div style="display:flex;gap:8px;align-items:center;padding:6px 0;flex-wrap:wrap">' +
              '<span style="flex:1;min-width:160px"><strong>' + esc(u.nickname) + '</strong>' + badgeHtml(u.role, u.member, u.title) + ' @' + esc(u.username) +
              ' <span class="dim">UID ' + esc(u.uid) + ' · ELO ' + u.elo + '</span> ' + onlineDot(u.online) + '</span>' +
              userActions(u) + '</div>';
          }).join("");
          bindUserActions(box);
        });
      }
      el("userSearchBtn").addEventListener("click", doSearch);
      el("userSearchInput").addEventListener("keydown", function (e) { if (e.key === "Enter") { doSearch(); } });
      bindUserActions(panel);
      Cloud.api("/api/dms").then(function (r) {
        var box = el("dmInbox");
        if (!box) return;
        var list = (r && r.inbox) || [];
        if (!list.length) { box.innerHTML = '<p class="dim">还没有私信，去好友列表点「聊天」开始。</p>'; return; }
        box.innerHTML = list.map(function (m) {
          return '<button class="entry-card" data-inbox-chat="' + m.userId + '" data-inbox-name="' + esc(m.nickname) + '" style="display:block;width:100%;text-align:left;margin-bottom:8px">' +
            '<span style="display:flex;gap:8px;align-items:center"><strong>' + esc(m.nickname) + '</strong>' +
            badgeHtml(m.role, m.member, null) +
            (m.unread ? '<span class="badge" style="background:#d93025;color:#fff;border-radius:999px;padding:0 7px">' + m.unread + '</span>' : "") +
            '<span class="dim" style="margin-left:auto">' + new Date(m.lastAt).toLocaleDateString() + '</span></span>' +
            '<span class="dim" style="display:block;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
            (m.lastMine ? "我：" : "") + esc(m.lastBody) + '</span></button>';
        }).join("");
        UI.qsa("[data-inbox-chat]", box).forEach(function (b) {
          b.addEventListener("click", function () {
            openDm(Number(b.getAttribute("data-inbox-chat")), b.getAttribute("data-inbox-name"));
          });
        });
        hydrate();
      }).catch(function () { var box = el("dmInbox"); if (box) box.innerHTML = ""; });
      UI.qsa("[data-friend-accept]", panel).forEach(function (b) {
        b.addEventListener("click", function () {
          Cloud.api("/api/friends", "POST", { action: "accept", id: Number(b.getAttribute("data-friend-accept")) })
            .then(renderFriends);
        });
      });
      UI.qsa("[data-friend-remove]", panel).forEach(function (b) {
        b.addEventListener("click", function () {
          Cloud.api("/api/friends", "POST", { action: "remove", id: Number(b.getAttribute("data-friend-remove")) })
            .then(renderFriends);
        });
      });
    }).catch(function () {});
  }

  var PUZZLES = [{"fen":"6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/Q3K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/1R2K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/1Q2K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/2R1K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/2Q1K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/3RK3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/3QK3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/K3Q3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"6k1/5ppp/8/8/8/8/8/4K2Q w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/R3K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/Q3K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/1R2K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/1Q2K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/2R1K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/2Q1K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/3RK3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/3QK3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/K3R3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/K3Q3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/4KR2 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"7k/6pp/8/8/8/8/8/4KQ2 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/2R1K3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/2Q1K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/3RK3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/3QK3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/K3R3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/K3Q3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/4KR2 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/4KQ2 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/4K1R1 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/4K1Q1 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/4K2R w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"k7/pp6/8/8/8/8/8/4K2Q w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/Q3K3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/3RK3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/3QK3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/K3R3 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/K3Q3 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/4KR2 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/4KQ2 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/4K1R1 w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/4K1Q1 w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/4K2R w - - 0 1","title":"底线车杀","hint":"R 到第八横线","level":1},{"fen":"1k6/ppp5/8/8/8/8/8/4K2Q w - - 0 1","title":"底线后杀","hint":"Q 到第八横线","level":1},{"fen":"r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1","title":"学者将杀","hint":"后吃 f7","level":1},{"fen":"7k/5Qpp/8/8/8/8/8/6K1 w - - 0 1","title":"后闷杀","hint":"后到 g7","level":2},{"fen":"6k1/5ppp/8/8/8/8/8/3Q2K1 w - - 0 1","title":"后底线","hint":"后到 d8","level":1},{"fen":"5k2/3Rppp1/6p1/5rN1/8/8/8/K7 w - - 0 1","title":"车将杀","hint":"车到底线将军, 黑王被自己的兵堵住","level":1,"goal":"mate1","solution":["d7d8"]},{"fen":"5k2/4ppp1/8/2K1n3/7R/3P4/8/8 w - - 0 1","title":"车将杀","hint":"车到底线将军, 黑王被自己的兵堵住","level":1,"goal":"mate1","solution":["h4h8"]},{"fen":"8/1n3Kpk/8/4P3/8/1R6/1P6/8 w - - 0 1","title":"车将杀","hint":"车沿横线或竖线将军, 逃格已被封住","level":1,"goal":"mate1","solution":["b3h3"]},{"fen":"6b1/5r1k/5P2/5K2/8/1B6/3R4/8 w - - 0 1","title":"车将杀","hint":"车沿横线或竖线将军, 逃格已被封住","level":1,"goal":"mate1","solution":["d2h2"]},{"fen":"7k/5K2/7p/8/2p2P2/8/7R/8 w - - 0 1","title":"车将杀","hint":"车沿横线或竖线将军, 逃格已被封住","level":1,"goal":"mate1","solution":["h2h6"]},{"fen":"2R5/1k6/ppp1Q3/1b6/8/5K2/8/8 w - - 0 1","title":"后将杀","hint":"后将军的同时封住黑王所有逃格","level":1,"goal":"mate1","solution":["e6d7"]},{"fen":"4k1n1/4pp2/3p4/8/6Q1/8/6PK/8 w - - 0 1","title":"后将杀","hint":"后将军的同时封住黑王所有逃格","level":1,"goal":"mate1","solution":["g4c8"]},{"fen":"2k5/1ppp3p/8/1n6/8/5Q2/2P3K1/8 w - - 0 1","title":"后将杀","hint":"后将军的同时封住黑王所有逃格","level":1,"goal":"mate1","solution":["f3f8"]},{"fen":"5R2/5rpk/6p1/3Q4/8/4K3/8/8 w - - 0 1","title":"后将杀","hint":"后将军的同时封住黑王所有逃格","level":1,"goal":"mate1","solution":["d5h1"]},{"fen":"5K1k/6p1/8/4r3/6Q1/8/3P4/8 w - - 0 1","title":"后将杀","hint":"后近身将军, 看谁在保护它","level":1,"goal":"mate1","solution":["g4g7"]},{"fen":"8/4pK1k/4P3/6pp/8/8/4Q3/8 w - - 0 1","title":"后将杀","hint":"后将军的同时封住黑王所有逃格","level":1,"goal":"mate1","solution":["e2h5"]},{"fen":"8/2B3pp/4Kpkp/5ppp/2n1P3/8/8/8 w - - 0 1","title":"兵将杀","hint":"兵斜吃将军, 黑王退路已被封死","level":2,"goal":"mate1","solution":["e4f5"]},{"fen":"8/4ppp1/2K1pkp1/4ppn1/5P2/8/3B4/8 w - - 0 1","title":"兵将杀","hint":"兵斜吃将军, 黑王退路已被封死","level":2,"goal":"mate1","solution":["f4g5"]},{"fen":"8/2pp4/3kpK2/2ppn3/1N3P2/2p5/8/8 w - - 0 1","title":"兵将杀","hint":"兵斜吃将军, 黑王退路已被封死","level":2,"goal":"mate1","solution":["f4e5"]},{"fen":"kr6/1p6/pK2N3/2P5/1p6/8/8/8 w - - 0 1","title":"马将杀","hint":"马跳到能将军的位置, 黑王无处可逃","level":2,"goal":"mate1","solution":["e6c7"]},{"fen":"3N1kn1/4p1p1/1p6/7B/8/8/8/3K4 w - - 0 1","title":"马将杀","hint":"马跳到能将军的位置, 黑王无处可逃","level":2,"goal":"mate1","solution":["d8e6"]},{"fen":"n2N4/kn6/pp6/8/8/8/1KB5/8 w - - 0 1","title":"马将杀","hint":"马跳到能将军的位置, 黑王无处可逃","level":2,"goal":"mate1","solution":["d8c6"]},{"fen":"4K1kq/5ppp/5B2/5N2/8/2p5/8/8 w - - 0 1","title":"马将杀","hint":"马跳到能将军的位置, 黑王无处可逃","level":2,"goal":"mate1","solution":["f5e7"]},{"fen":"kn6/pp6/N7/3P4/8/K7/8/8 w - - 0 1","title":"闷杀","hint":"闷杀: 黑王四周全是自己的子","level":2,"goal":"mate1","solution":["a6c7"]},{"fen":"6nk/6pp/P7/6N1/8/7K/8/8 w - - 0 1","title":"闷杀","hint":"闷杀: 黑王四周全是自己的子","level":2,"goal":"mate1","solution":["g5f7"]},{"fen":"2k5/P1pp4/8/5n2/P7/8/4P3/6K1 w - - 0 1","title":"升变将杀","hint":"兵到底线升变, 一步将杀","level":2,"goal":"mate1","solution":["a7a8q"]},{"fen":"3k4/2pp1P2/1b6/8/3R4/5K2/8/8 w - - 0 1","title":"升变将杀","hint":"升变将军, 黑王无路可逃","level":2,"goal":"mate1","solution":["f7f8q"]},{"fen":"k7/ppK5/4p3/r2B4/8/2P5/8/8 w - - 0 1","title":"象将杀","hint":"象吃子将军, 黑王退路已封死","level":2,"goal":"mate1","solution":["d5b7"]},{"fen":"5n1k/5Kpp/8/8/8/2B1p3/7N/8 w - - 0 1","title":"象将杀","hint":"象吃子将军, 黑王退路已封死","level":2,"goal":"mate1","solution":["c3g7"]},{"fen":"5K1k/7p/5bp1/8/5N1B/8/5P2/8 w - - 0 1","title":"象将杀","hint":"象吃子将军, 黑王退路已封死","level":2,"goal":"mate1","solution":["h4f6"]},{"fen":"kb6/p7/3N4/8/2B5/8/8/4K3 w - - 0 1","title":"象将杀","hint":"象走斜线将军, 注意黑王的逃格谁在控制","level":2,"goal":"mate1","solution":["c4d5"]},{"fen":"4n2k/5Pp1/3Q3p/8/2p5/2K5/8/8 w - - 0 1","title":"两步将杀","hint":"先用兵将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["f7e8q","h8h7","d6g6"]},{"fen":"r2k4/2pp4/2P5/8/8/7R/3R2K1/8 w - - 0 1","title":"两步将杀","hint":"先用车将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["d2d7","d8c8","h3h8"]},{"fen":"1kn5/pp1R4/8/6p1/8/1R6/8/2K5 w - - 0 1","title":"两步将杀","hint":"先用车将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["d7b7","b8a8","b7b8"]},{"fen":"1k6/ppp5/8/3r4/4R3/2B2P2/5K2/8 w - - 0 1","title":"两步将杀","hint":"先用车将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["e4e8","d5d8","e8d8"]},{"fen":"B4k2/1Q2ppp1/8/3P4/2q5/6K1/3P4/8 w - - 0 1","title":"两步将杀","hint":"先用后将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["b7b8","c4c8","b8c8"]},{"fen":"6k1/3P2pp/5p1q/8/8/3KR2P/8/8 w - - 0 1","title":"两步将杀","hint":"先用兵将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["d7d8q","g8f7","d8e8"]},{"fen":"5k2/3rppp1/8/8/8/1R6/6BK/8 w - - 0 1","title":"两步将杀","hint":"先用车将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["b3b8","d7d8","b8d8"]},{"fen":"8/7k/5Kp1/8/P6r/8/3R3R/8 w - - 0 1","title":"两步将杀","hint":"先用车将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["h2h4","h7g8","d2d8"]},{"fen":"7k/5K1p/4n1p1/8/2p5/3P4/3Q2N1/8 w - - 0 1","title":"两步将杀","hint":"先用后将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["d2c3","e6g7","c3g7"]},{"fen":"8/6nk/4Q1pp/8/6Nn/6p1/8/7K w - - 0 1","title":"两步将杀","hint":"先用马将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["g4f6","h7h8","e6g8"]},{"fen":"k7/p2K4/1p4P1/r7/Q7/8/8/8 w - - 0 1","title":"两步将杀","hint":"先用后将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["a4c6","a8b8","c6c8"]},{"fen":"1k1K4/rpp1Q3/p7/8/1N6/8/8/8 w - - 0 1","title":"两步将杀","hint":"先用后将军逼黑方应招, 再一步将杀","level":2,"goal":"mate2","solution":["e7c7","b8a8","c7c8"]},{"fen":"k7/pp1R4/3Rn3/8/3P4/7K/8/8 w - - 0 1","title":"两步将杀","hint":"先弃子将军逼黑方应招, 再一步将杀","level":3,"goal":"mate2","solution":["d7d8","e6d8","d6d8"]},{"fen":"k7/ppK5/8/2R5/8/R7/8/8 w - - 0 1","title":"两步将杀","hint":"先弃子将军逼黑方应招, 再一步将杀","level":3,"goal":"mate2","solution":["a3a7","a8a7","c5a5"]},{"fen":"k7/1p6/p7/3r4/1R2Q3/8/5K2/8 w - - 0 1","title":"两步将杀","hint":"第一步先吃子或封路, 黑方怎么应都难逃将杀","level":3,"goal":"mate2","solution":["e4d5","a8b8","d5b7"]},{"fen":"6k1/6p1/1N3pKP/8/8/3B4/8/8 w - - 0 1","title":"两步将杀","hint":"第一步先吃子或封路, 黑方怎么应都难逃将杀","level":3,"goal":"mate2","solution":["h6g7","f6f5","d3c4"]},{"fen":"7k/8/3Q2pp/2P5/6b1/6B1/8/6K1 w - - 0 1","title":"两步将杀","hint":"第一步先吃子或封路, 黑方怎么应都难逃将杀","level":3,"goal":"mate2","solution":["d6g6","h6h5","g3e5"]},{"fen":"k7/2K5/pp6/pP3R2/8/8/2P5/8 w - - 0 1","title":"两步将杀","hint":"第一步先吃子或封路, 黑方怎么应都难逃将杀","level":3,"goal":"mate2","solution":["c7b6","a8b8","f5f8"]},{"fen":"8/qpkp4/1n1R1p2/P2P4/8/3p3K/8/8 w - - 0 1","title":"兵叉","hint":"兵上前同时攻击黑王和大子","level":2,"goal":"tactic","solution":["a5b6","c7d6","b6a7"]},{"fen":"8/3Nk1q1/5p2/Pp1pP3/1Nb5/8/8/1K6 w - - 0 1","title":"兵叉","hint":"兵上前同时攻击黑王和大子","level":2,"goal":"tactic","solution":["e5f6","e7d7","f6g7"]},{"fen":"r1k5/1b6/P7/pR6/P1p5/K2pp3/8/8 w - - 0 1","title":"兵叉","hint":"兵上前同时攻击黑王和大子","level":2,"goal":"tactic","solution":["a6b7","c8b8","b7a8q"]},{"fen":"8/6pq/1p4k1/3B4/1p6/4K3/5P2/8 w - - 0 1","title":"串击","hint":"沿一条线将军, 黑王躲开后吃掉后面的大子","level":2,"goal":"tactic","solution":["d5e4","g6f7","e4h7"]},{"fen":"7Q/8/3k4/4p3/3P4/q5p1/4P3/6K1 w - - 0 1","title":"串击","hint":"沿一条线将军, 黑王躲开后吃掉后面的大子","level":2,"goal":"tactic","solution":["h8f8","d6c7","f8a3"]},{"fen":"8/6q1/8/2B2p1p/p5k1/8/3P4/1KR5 w - - 0 1","title":"串击","hint":"沿一条线将军, 黑王躲开后吃掉后面的大子","level":2,"goal":"tactic","solution":["c1g1","g4f4","g1g7"]},{"fen":"8/8/R2p4/3k2q1/8/pP2p2P/8/1K6 w - - 0 1","title":"串击","hint":"沿一条线将军, 黑王躲开后吃掉后面的大子","level":2,"goal":"tactic","solution":["a6a5","d5c6","a5g5"]},{"fen":"8/6R1/8/4p3/2p4k/K1p1P3/8/7q w - - 0 1","title":"串击","hint":"沿一条线将军, 黑王躲开后吃掉后面的大子","level":2,"goal":"tactic","solution":["g7h7","h4g5","h7h1"]},{"fen":"3Q4/3p4/r2p2N1/7P/6k1/2p5/8/4r1BK w - - 0 1","title":"后叉","hint":"后将军的同时攻击另一个大子","level":2,"goal":"tactic","solution":["d8h4","g4f5","h4e1"]},{"fen":"2r5/8/1p6/8/1p2k2r/7p/Q6P/K7 w - - 0 1","title":"后叉","hint":"后将军的同时攻击另一个大子","level":2,"goal":"tactic","solution":["a2e6","e4d4","e6c8"]},{"fen":"8/1r5p/4k1p1/p1P5/2P4Q/8/7K/8 w - - 0 1","title":"后叉","hint":"后将军的同时攻击另一个大子","level":2,"goal":"tactic","solution":["h4e4","e6d7","e4b7"]},{"fen":"6k1/5N2/3p2pp/P3p2p/5Bq1/8/8/1K6 w - - 0 1","title":"马叉","hint":"马跳到同时攻击黑王和大子的位置","level":2,"goal":"tactic","solution":["f7h6","g8f8","h6g4"]},{"fen":"4N3/p5p1/p3k2p/2P4q/8/1K4p1/8/8 w - - 0 1","title":"马叉","hint":"马跳到同时攻击黑王和大子的位置","level":2,"goal":"tactic","solution":["e8g7","e6d7","g7h5"]},{"fen":"8/p7/4k2p/2p5/N2Bp3/3qp2K/P7/8 w - - 0 1","title":"马叉","hint":"马跳到同时攻击黑王和大子的位置","level":2,"goal":"tactic","solution":["a4c5","e6e7","c5d3"]},{"fen":"3N4/1p6/8/q1k2p2/1p4p1/1p6/4KP2/8 w - - 0 1","title":"马叉","hint":"马跳到同时攻击黑王和大子的位置","level":2,"goal":"tactic","solution":["d8b7","c5b6","b7a5"]},{"fen":"6k1/p7/2N2p2/1p1q4/6P1/3p4/2PK2R1/8 w - - 0 1","title":"马叉","hint":"马跳到同时攻击黑王和大子的位置","level":2,"goal":"tactic","solution":["c6e7","g8f8","e7d5"]},{"fen":"8/k7/1r1N1R1p/1p6/8/1P5K/8/8 w - - 0 1","title":"赢车","hint":"先将军、闪击或牵制, 再吃车","level":3,"goal":"tactic","solution":["d6c8","a7a8","c8b6"]},{"fen":"3R1Nr1/2p5/4p3/Pp2k3/8/BK1p4/8/8 w - - 0 1","title":"赢车","hint":"先将军、闪击或牵制, 再吃车","level":3,"goal":"tactic","solution":["f8d7","e5d5","d8g8"]},{"fen":"8/1p2r1p1/1k6/4N3/p3R1P1/N1p5/8/3K4 w - - 0 1","title":"赢车","hint":"先将军、闪击或牵制, 再吃车","level":3,"goal":"tactic","solution":["e5c4","b6a7","e4e7"]},{"fen":"8/2k1p3/1r2Q3/7p/3np2p/4N3/6P1/6K1 w - - 0 1","title":"赢车","hint":"先将军、闪击或牵制, 再吃车","level":3,"goal":"tactic","solution":["e3d5","c7b8","e6b6"]},{"fen":"8/3p3p/8/3k4/8/P2p1pq1/1P4N1/2K3R1 w - - 0 1","title":"赢后","hint":"先将军、闪击或牵制, 再吃后","level":3,"goal":"tactic","solution":["g2e3","d5c6","g1g3"]},{"fen":"2RB2q1/4Rn1p/7p/8/1P3k2/8/8/7K w - - 0 1","title":"赢后","hint":"先将军、闪击或牵制, 再吃后","level":3,"goal":"tactic","solution":["d8c7","f7d6","c8g8"]},{"fen":"8/5qB1/1p2N3/2PB1k1p/8/8/2K4P/8 w - - 0 1","title":"赢后","hint":"先将军、闪击或牵制, 再吃后","level":3,"goal":"tactic","solution":["e6d4","f5g6","d5f7"]},{"fen":"4q2Q/5k1p/8/1N2P3/4p3/8/8/7K w - - 0 1","title":"赢后","hint":"先将军、闪击或牵制, 再吃后","level":3,"goal":"tactic","solution":["b5d6","f7e6","h8e8"]}];
  function puzzleStreakState() {
    var st = { last: null, streak: 0, best: 0 };
    try { st = JSON.parse(localStorage.getItem("ykx-chess.puzzleStreak") || "null") || st; } catch (e) { }
    return st;
  }
  function puzzleDayKey(offsetDays) {
    var d = new Date(Date.now() + (offsetDays || 0) * 86400000);
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }
  function recordPuzzleStreak() {
    var st = puzzleStreakState();
    var today = puzzleDayKey(0);
    if (st.last === today) return st;
    st.streak = st.last === puzzleDayKey(-1) ? (st.streak || 0) + 1 : 1;
    st.last = today;
    st.best = Math.max(st.best || 0, st.streak);
    try { localStorage.setItem("ykx-chess.puzzleStreak", JSON.stringify(st)); } catch (e) { }
    return st;
  }
  function dailyPuzzle() {
    var d = new Date();
    var seed = d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate();
    return PUZZLES[seed % PUZZLES.length];
  }
  function puzzleGoalText(p) {
    if (!p) { return "白方一步将杀"; }
    if (p.goal === "mate2") { return "白方两步将杀"; }
    if (p.goal === "tactic") { return "白方赢子"; }
    return "白方一步将杀";
  }
  function startPuzzle(idx, courseCtx) {
    var p = idx !== undefined ? PUZZLES[idx] : dailyPuzzle();
    newGame({ mode: "pve", fen: p.fen, side: "white", difficulty: 4, timeMinutes: 0 });
    if (S.game) {
      S.game.puzzle = p.title;
      S.game.puzzleIdx = PUZZLES.indexOf(p);
      if (p.solution && p.solution.length) { S.game.puzzleSolution = p.solution.slice(); }
      if (courseCtx) { S.game.course = courseCtx; }
    }
    go("game");
    UI.toast("谜题：" + p.title + "，" + puzzleGoalText(p) + "（提示：" + p.hint + "）");
  }

  function renderPuzzles() {
    var box = el("puzzleList");
    if (!box) { return; }
    var daily = dailyPuzzle();
    var solved = [];
    try { solved = JSON.parse(localStorage.getItem("ykx-chess.puzzleSolved") || "[]"); } catch (e) { }
    if (!Array.isArray(solved)) solved = [];
    var streak = puzzleStreakState();
    var streakNow = (streak.last === puzzleDayKey(0) || streak.last === puzzleDayKey(-1)) ? streak.streak : 0;
    var completed = PUZZLES.filter(function (_, i) { return solved.indexOf(i) >= 0; }).length;
    var groups = {};
    PUZZLES.forEach(function (p, i) {
      if (!groups[p.title]) groups[p.title] = [];
      groups[p.title].push(i);
    });
    var filter = "all";
    box.innerHTML =
      '<div class="puzzle-overview"><div><div class="puzzle-eyebrow">今日谜题</div>' +
      '<h3>' + esc(daily.title) + '</h3><p class="dim">' + puzzleGoalText(daily) + '</p></div>' +
      '<button class="btn primary" data-puzzle="' + PUZZLES.indexOf(daily) + '">开始今日谜题</button></div>' +
      '<div class="puzzle-progress"><span>已完成 ' + completed + ' / ' + PUZZLES.length +
      '</span><span>连续 ' + streakNow + ' 天 · 最佳 ' + (streak.best || 0) + ' 天</span>' +
      '<progress value="' + completed + '" max="' + PUZZLES.length + '" aria-label="题库完成进度"></progress></div>' +
      '<div class="puzzle-toolbar"><h3>按主题练习</h3><div class="puzzle-filters" aria-label="筛选题目">' +
      '<button class="btn" data-filter="all" aria-pressed="true">全部</button>' +
      '<button class="btn" data-filter="todo" aria-pressed="false">未完成</button>' +
      '<button class="btn" data-filter="done" aria-pressed="false">已完成</button></div></div>' +
      '<div class="puzzle-groups"></div>';
    var groupBox = box.querySelector(".puzzle-groups");
    function renderGroups() {
      groupBox.innerHTML = Object.keys(groups).map(function (title, groupIndex) {
        var ids = groups[title];
        var visible = ids.filter(function (i) {
          return filter === "all" || (filter === "done" ? solved.indexOf(i) >= 0 : solved.indexOf(i) < 0);
        });
        if (!visible.length) return "";
        var done = ids.filter(function (i) { return solved.indexOf(i) >= 0; }).length;
        return '<details class="puzzle-group"' + (groupIndex === 0 || filter !== "all" ? " open" : "") + '>' +
          '<summary><span class="puzzle-group-icon">' + icon("puzzle") + '</span><span class="puzzle-group-name">' +
          esc(title) + '<small>难度 ' + PUZZLES[ids[0]].level + ' · ' + puzzleGoalText(PUZZLES[ids[0]]) + '</small></span>' +
          '<span class="puzzle-count">' + done + ' / ' + ids.length + '</span></summary>' +
          '<div class="puzzle-numbers">' + visible.map(function (i) {
            var doneClass = solved.indexOf(i) >= 0 ? " is-solved" : "";
            return '<button class="puzzle-number' + doneClass + '" data-puzzle="' + i +
              '" aria-label="第 ' + (i + 1) + ' 题' + (doneClass ? "，已完成" : "") + '">' +
              (doneClass ? "✓ " : "") + (i + 1) + '</button>';
          }).join("") + '</div></details>';
      }).join("") || '<p class="dim">暂无符合条件的题目</p>';
    }
    renderGroups();
    UI.qsa("[data-filter]", box).forEach(function (b) {
      b.addEventListener("click", function () {
        filter = b.getAttribute("data-filter");
        UI.qsa("[data-filter]", box).forEach(function (other) {
          other.setAttribute("aria-pressed", String(other === b));
        });
        renderGroups();
      });
    });
    box.onclick = function (event) {
      var b = event.target.closest("[data-puzzle]");
      if (b && box.contains(b)) startPuzzle(Number(b.getAttribute("data-puzzle")));
    };
    hydrate();
  }

  /* ================= 课程模式 ================= */
  var COURSES = /*__COURSES__*/ [{"id":"lesson-1","intro":"先认识战场：8×8 的棋盘，和每种棋子怎么走。","introEn":"Meet the battlefield: an 8x8 board and how every piece moves.","puzzleGoal":"mate1","puzzleThemes":["马将杀","兵将杀"],"steps":[{"fen":"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1","text":"这是开局局面：白棋在下、黑棋在上，每方 16 个子。记住口诀——后站自己的颜色格：白后在白格 d1，黑后在黑格 d8。","textEn":"This is the starting position: White at the bottom, Black at the top, 16 pieces each. Remember: the queen goes on her own color — white queen on light d1, black queen on dark d8."},{"fen":"rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1","text":"兵最特别：直着走（第一步可走两格），却斜着吃子。白兵刚从 e2 冲到 e4，占住中心。","textEn":"Pawns are weird: they move straight (two squares on their first move) but capture diagonally. This pawn just jumped from e2 to e4, grabbing the center."},{"fen":"4k3/8/8/8/3N4/8/8/4K3 w - - 0 1","text":"马走「日」字（2+1 的 L 形），而且是全场唯一能跳过其他棋子的。d4 的马能跳到 8 个格子，试着数一数。","textEn":"Knights move in an L shape (2+1) and are the only pieces that can jump over others. The knight on d4 can reach 8 squares — try counting them."},{"fen":"4k3/8/8/8/3Q4/8/8/4K3 w - - 0 1","text":"车走直线、象走斜线，后 = 车 + 象，所以后是全场最强的子。d4 的后横、竖、斜都能走。","textEn":"Rooks go straight, bishops go diagonal, and the queen is both combined — the strongest piece on the board. The queen on d4 covers ranks, files and diagonals."},{"fen":"8/8/8/3k4/8/3K4/8/8 w - - 0 1","text":"王每步只能走一格，横竖斜都行，但不能走进对方攻击的格子，两个王也不能贴在一起。王被将死，比赛就结束。","textEn":"The king moves just one square in any direction, but never into attack, and the two kings can never stand next to each other. Checkmate the king and the game ends."}],"title":"棋盘与棋子走法","titleEn":"The Board and How Pieces Move"},{"id":"lesson-2","intro":"吃掉对方的子占便宜，将军就是直接威胁对方的王。","introEn":"Capture pieces to get ahead, and give check to threaten the enemy king.","puzzleGoal":"mate1","puzzleThemes":["车将杀","后将杀"],"steps":[{"fen":"rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2","text":"白兵在 e4，黑兵在 d5，正好在它的斜前方——兵斜着吃，所以可以 exd5。注意兵不能直着吃子。","textEn":"The white pawn on e4 has a black pawn on d5, right on its diagonal — pawns capture diagonally, so exd5 works. Pawns can never capture straight ahead."},{"fen":"rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2","text":"吃完之后白兵站上了 d5。吃子就是把对方的子拿掉、自己的子占过去，一来一回赚了一个兵。","textEn":"After the capture the white pawn sits on d5. Capturing removes the enemy piece and puts yours in its place — that's one pawn up."},{"fen":"4k3/8/8/8/8/8/8/R4K2 w - - 0 1","text":"将军 = 攻击对方的王，对方必须立刻应对。白车在 a1，一步 Ra8+ 就能沿底线将军黑王。","textEn":"Check means attacking the enemy king, and they must respond right away. The rook on a1 can play Ra8+ to check along the back rank."},{"fen":"R3k3/8/8/8/8/8/8/5K2 b - - 0 1","text":"黑王被将军了！应对将军只有三招：挪王、垫子挡住、吃掉攻击者。这里只能挪王，比如 Ke7。","textEn":"Black's king is in check! There are only three answers: move the king, block the attack, or capture the attacker. Here only moving works, like Ke7."},{"fen":"r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3","text":"吃子前先算账：兵=1、马/象=3、车=5、后=9，王无价。拿后换兵是血亏，拿兵换后是血赚。","textEn":"Do the math before capturing: pawn=1, knight/bishop=3, rook=5, queen=9, king priceless. Trading your queen for a pawn is a disaster; the reverse is a jackpot."}],"title":"吃子与将军","titleEn":"Captures and Check"},{"id":"lesson-3","intro":"将军 + 无路可逃 = 将杀，底线杀是最经典的一种。","introEn":"Check plus no escape equals checkmate — and the back-rank mate is the classic.","puzzleGoal":"mate1","puzzleThemes":["底线车杀","车将杀"],"steps":[{"fen":"6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1","text":"看黑王：躲在 g8，前面 f7、g7、h7 三个自己的兵把逃跑路线全堵死了。白车在 d1，盯着整条底线。","textEn":"Look at Black's king on g8: its own pawns on f7, g7 and h7 block every escape square. White's rook on d1 is eyeing the whole back rank."},{"fen":"3R2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1","text":"Rd8#！车冲到底线将军，黑王被自己的兵墙困住，无处可逃——这就是底线杀，将杀获胜。","textEn":"Rd8#! The rook crashes onto the back rank with check, and the king is trapped by its own pawn wall. That's a back-rank mate — game over."},{"fen":"6k1/5pp1/7p/8/8/8/5PPP/3R2K1 w - - 0 1","text":"这次黑棋提前把 h 兵推到了 h6，给王留了个「气口」。同样的 Rd8+ 还能将杀吗？","textEn":"This time Black pushed the h-pawn to h6 early, giving the king a breathing hole. Does Rd8+ still mate?"},{"fen":"3R4/5ppk/7p/8/8/8/5PPP/6K1 w - - 0 2","text":"不能了：黑王从气口 Kh7 溜走了。所以易位后记得推一格边兵给王留气口，免得被底线杀偷家。","textEn":"Nope: the king slipped out with Kh7. So after castling, push a rook pawn one square to make luft, or you might get back-rank mated."}],"title":"将杀概念：底线杀","titleEn":"Checkmate: The Back-Rank Mate"},{"id":"lesson-4","intro":"后是最强的杀手，f7 是开局最脆弱的格子。","introEn":"The queen is the deadliest finisher, and f7 is the weakest square in the opening.","puzzleGoal":"mate1","puzzleThemes":["学者将杀","后将杀","后底线"],"steps":[{"fen":"r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4","text":"黑棋刚走 Nf6 却忘了 f7：这个兵只有王在保护。白后在 h5、象在 c4，两门炮都瞄着 f7。","textEn":"Black just played Nf6 and forgot about f7 — that pawn is only defended by the king. White's queen on h5 and bishop on c4 both aim at f7."},{"fen":"r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4","text":"Qxf7#！后吃掉 f7 将军，背后有象 c4 保护，王吃不掉也逃不走。只用 4 步，这叫学者将杀。","textEn":"Qxf7#! The queen takes on f7 with check, protected by the bishop on c4, so the king can't capture or run. Mate in 4 moves — that's Scholar's Mate."},{"fen":"r1bqkbnr/pppp1p1p/2n3p1/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 4","text":"但黑棋有防法：g6 把后赶走。学者将杀只能偷袭不设防的人，遇到防守就乖乖退后、正常出子。","textEn":"But Black can defend: g6 kicks the queen away. Scholar's Mate only works on the unprepared — against a defense, retreat and just develop normally."},{"fen":"7k/8/5KQ1/8/8/8/8/8 w - - 0 1","text":"残局后杀王：把对方王逼到角落，自己的王贴上来帮忙。后在 g6、白王在 f6，下一步就能杀。","textEn":"Queen vs king in the endgame: push their king into the corner and bring your own king up to help. Queen on g6, king on f6 — mate is next."},{"fen":"7k/6Q1/5K2/8/8/8/8/8 b - - 0 1","text":"Qg7#！后贴到王脸上将军，背后有白王 f6 撑腰，黑王吃不掉、逃不掉。记住：后杀王一定要有王帮忙保护。","textEn":"Qg7#! The queen checks right in the king's face, backed up by the white king on f6, so it can't be captured. Rule: a queen mate needs your king's support."}],"title":"后杀与学者将杀","titleEn":"Queen Mates and Scholar's Mate"},{"id":"lesson-5","intro":"王被自己的子闷死、马和车联手——这些杀法帅到没朋友。","introEn":"Kings smothered by their own pieces, knight-and-rook combos — these mates are pure style.","puzzleGoal":"mate1","puzzleThemes":["后闷杀","马将杀"],"steps":[{"fen":"6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1","text":"黑王在 h8，周围全是自己人：车 g8、兵 g7 和 h7。白马在 g5，正好能跳到 f7。","textEn":"Black's king on h8 is surrounded by its own army: rook g8, pawns g7 and h7. White's knight on g5 can hop to f7."},{"fen":"6rk/5Npp/8/8/8/8/8/6K1 b - - 0 1","text":"Nf7#！马将军无法垫子挡，王又被自己的子闷得动弹不得——闷杀！马是唯一能这样杀的子。","textEn":"Nf7#! A knight check can't be blocked, and the king is smothered by its own pieces. Smothered mate — only a knight can do this."},{"fen":"7k/R7/5N2/8/8/8/8/6K1 w - - 0 1","text":"再看阿拉伯杀：马在 f6，管住了 g8 和 h7；车在 a7，准备横扫到 h7。","textEn":"Now the Arabian mate: the knight on f6 covers g8 and h7, and the rook on a7 is ready to swing over to h7."},{"fen":"7k/7R/5N2/8/8/8/8/6K1 b - - 0 1","text":"Rh7#！车贴脸将军，马在背后保护它，王逃去 g8 的路也被马封死。马+车在角落是绝配。","textEn":"Rh7#! The rook checks point-blank, the knight protects it, and the escape to g8 is covered too. Knight plus rook in the corner is a killer combo."}],"title":"闷杀与特殊杀法","titleEn":"Smothered Mate and Fancy Finishes"},{"id":"lesson-6","intro":"占中心、出子、王车易位——开局就记这三件事。","introEn":"Control the center, develop pieces, castle — that's the whole opening plan.","puzzleGoal":"tactic","puzzleThemes":["学者将杀","赢后"],"steps":[{"fen":"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1","text":"开局三原则：①兵占中心（e4/d4）②马象尽快出动 ③王车易位保王安全。别一上来就乱冲边兵。","textEn":"Three opening rules: 1) pawns grab the center (e4/d4), 2) get knights and bishops out fast, 3) castle your king to safety. No random flank pawn pushes."},{"fen":"r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4","text":"意大利开局的样子：双方都占了中心，马象都出来了。白棋下一步就可以王车易位。","textEn":"This is the Italian Game: both sides claimed the center and developed knights and bishops. White can castle next move."},{"fen":"r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 6 6","text":"双方都易位了：王躲进兵墙后面，车也连通了。王车易位是唯一能一步走两个子的招，越早越好。","textEn":"Both sides have castled: kings tucked behind pawn walls, rooks connected. Castling moves two pieces at once — do it early."},{"fen":"r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3","text":"反面教材：后太早出门还贪吃 e5 兵？Qxe5+ 会被 Nc6 直接吃掉后。记住：开局别让后单干、别贪小便宜。","textEn":"Bad example: the queen came out early and wants to grab e5? Qxe5+ just loses her to the knight on c6. Lesson: don't send the queen out alone or get greedy."}],"title":"开局原则","titleEn":"Opening Principles"},{"id":"lesson-7","intro":"一个子同时攻击两个目标，对方只能救一个。","introEn":"One piece attacks two targets at once — your opponent can only save one.","puzzleGoal":"tactic","puzzleThemes":["马叉","兵叉","赢后"],"steps":[{"fen":"2q3k1/8/6N1/8/8/8/8/6K1 w - - 0 1","text":"白马在 g6，黑王 g8、黑后 c8。马跳到 e7 会同时将军王、攻击后——这就是马叉！","textEn":"White knight on g6, black king on g8, black queen on c8. Jumping to e7 checks the king and attacks the queen at the same time — a knight fork!"},{"fen":"2q4k/4N3/8/8/8/8/8/6K1 w - - 0 2","text":"Ne7+ 之后黑王只能躲开（Kh8），下一步白棋白吃黑后。带将军的叉最狠，因为对方必须先救王。","textEn":"After Ne7+ the king has to move (Kh8), and White wins the queen next. A fork with check is the nastiest kind, because the king must be saved first."},{"fen":"4k3/8/8/3n1r2/8/4P3/8/4K3 w - - 0 1","text":"兵也能叉：白兵在 e3，黑马 d5、黑车 f5。兵往前推一格 e4，正好同时攻击两边。","textEn":"Pawns can fork too: white pawn on e3, black knight on d5, black rook on f5. Pushing e4 attacks both of them at once."},{"fen":"4k3/8/8/3n1r2/4P3/8/8/4K3 b - - 0 1","text":"e4 完成兵叉！一个 1 分的兵同时威胁马（3 分）和车（5 分），黑棋只能保一个，另一个被吃。","textEn":"e4 completes the pawn fork! A 1-point pawn threatens a knight (3) and a rook (5) — Black can only save one of them."}],"title":"战术入门：叉","titleEn":"Tactics 101: Forks"},{"id":"lesson-8","intro":"串是把大子赶走吃后面的，闪击是挪开子露出后面的炮火。","introEn":"Skewers chase the big piece to grab what's behind; discovered attacks unmask hidden firepower.","puzzleGoal":"tactic","puzzleThemes":["串击","赢后","赢车"],"steps":[{"fen":"4q3/4k3/8/8/8/8/8/3R2K1 w - - 0 1","text":"串击长这样：黑王 e7、黑后 e8 在同一条线上，王在前、后在后。白车 d1 准备横移将军。","textEn":"Here's a skewer setup: black king e7 and queen e8 on the same file, king in front, queen behind. White's rook on d1 is about to slide over with check."},{"fen":"4q3/8/3k4/8/8/8/8/4R1K1 w - - 0 2","text":"Re1+ 将军，黑王只能躲开（Kd6），把身后的后暴露出来——下一步 Rxe8 白赚一个后。","textEn":"Re1+ checks, the king must step aside (Kd6), exposing the queen behind it — Rxe8 wins the queen next move."},{"fen":"7k/8/3q4/8/3N4/8/1B6/6K1 w - - 0 1","text":"闪击：白象 b2 瞄着 h8 的黑王，但自家马 d4 挡在中间。马一挪开，象的火力就露出来了。","textEn":"Discovered attack: the bishop on b2 aims at the king on h8, but White's own knight on d4 is in the way. Move the knight and the bishop's firepower is unleashed."},{"fen":"6k1/8/3q4/5N2/8/8/1B6/6K1 w - - 0 2","text":"Nf5+！马挪开露出象的将军（闪将），马自己还顺手攻击黑后 d6。黑王躲开后，白棋吃后，大赚。","textEn":"Nf5+! Moving the knight uncovers the bishop's check, and the knight also attacks the queen on d6. Once the king moves, White takes the queen. Huge."}],"title":"战术：串与闪击","titleEn":"Tactics: Skewers and Discovered Attacks"},{"id":"lesson-9","intro":"残局拼的是王和兵：护送兵升变，小心逼和陷阱。","introEn":"Endgames are about king and pawn: escort your pawn to promotion, and watch out for stalemate traps.","puzzleGoal":"mixed","puzzleThemes":["兵将杀","后将杀"],"steps":[{"fen":"k7/4P3/4K3/8/8/8/8/8 w - - 0 1","text":"兵走到最后一行就能升变，通常升后。白兵 e7、白王 e6 在旁边护航，黑王远在 a8，拦不住了。","textEn":"A pawn reaching the last rank promotes, usually to a queen. The pawn on e7 has its king on e6 as escort, and Black's king is way over on a8."},{"fen":"k3Q3/8/4K3/8/8/8/8/8 b - - 0 1","text":"e8=Q 升变成功！后+王对单王是必胜，但要把对方王逼到边角再杀，别急着贴脸。","textEn":"e8=Q, promotion done! Queen and king vs lone king is a win, but push their king to the edge first — don't rush in too close."},{"fen":"4k3/8/4K3/4P3/8/8/8/8 w - - 0 1","text":"王兵残局口诀：王走在兵前面开路。白王 e6 在兵 e5 前面，黑王 e8 挡不住，慢慢护送兵往前推。","textEn":"King-and-pawn rule: the king walks in front of the pawn. White's king on e6 leads the e5 pawn, and Black's king on e8 can't stop the escort."},{"fen":"7k/5Q2/6K1/8/8/8/8/8 b - - 0 1","text":"小心逼和！黑王 h8 没被将军却一步都走不了，这叫逼和（stalemate），直接判和棋——大优局面白白丢掉。","textEn":"Watch out for stalemate! The king on h8 is not in check but has no legal move, so it's an instant draw — a won game thrown away."}],"title":"残局基础：王兵残局与升变","titleEn":"Endgame Basics: King, Pawn and Promotion"},{"id":"lesson-10","intro":"把前面学的全用上：杀法、叉、串、升变轮番上场。","introEn":"Put it all together: mates, forks, skewers and promotion, all in one round.","puzzleGoal":"mixed","puzzleThemes":["两步将杀","马叉","串击"],"steps":[{"fen":"6k1/5ppp/8/8/8/8/8/3Q2K1 w - - 0 1","text":"练习 1：黑王被自己的兵墙堵在底线，白后在 d1。一步将杀，找得到吗？（提示：想想第 3 课的底线杀，换成后也一样。）","textEn":"Puzzle 1: Black's king is walled in on the back rank, White's queen is on d1. Mate in one — can you find it? (Hint: lesson 3's back-rank mate works with a queen too.)"},{"fen":"1k1q4/8/8/N7/8/8/8/6K1 w - - 0 1","text":"练习 2：黑王 b8、黑后 d8，白马在 a5。跳一步同时将军又攻击后，赢下黑后。（提示：第 7 课的马叉。）","textEn":"Puzzle 2: Black king b8, queen d8, white knight a5. One jump checks the king and attacks the queen. (Hint: the knight fork from lesson 7.)"},{"fen":"3q4/3k4/8/8/8/8/8/2R3K1 w - - 0 1","text":"练习 3：黑王 d7 站在黑后 d8 前面，白车在 c1。先将军赶走王，再吃掉后面的后。（提示：第 8 课的串击。）","textEn":"Puzzle 3: Black's king on d7 stands in front of the queen on d8, White's rook is on c1. Check the king away, then take the queen. (Hint: the skewer from lesson 8.)"},{"fen":"7k/5P2/5K2/8/8/8/8/8 w - - 0 1","text":"练习 4：白兵 f7、白王 f6、黑王 h8，两步将杀。先升变将军，黑王只能躲到 h7，再用后贴脸杀。（提示：第 9 课升变 + 第 4 课后杀。）","textEn":"Puzzle 4: Pawn f7, white king f6, black king h8 — mate in two. Promote with check, the king must go to h7, then mate with the queen up close. (Hint: promotion from lesson 9 plus the queen mate from lesson 4.)"}],"title":"综合练习","titleEn":"Mixed Practice"}];
  S.courseView = { lessonId: null, step: 0 };

  function courseLangEn() { return Boolean(window.I18n && I18n.lang === "en"); }
  function lessonPuzzles(lesson, lessonIndex) {
    var themes = lesson.puzzleThemes || [];
    var candidates = [];
    PUZZLES.forEach(function (p, i) {
      if (themes.indexOf(p.title) >= 0) { candidates.push(i); }
    });
    if (candidates.length < 4) {
      PUZZLES.forEach(function (p, i) {
        if (candidates.indexOf(i) < 0 && (!p.goal || p.goal === "mate1")) { candidates.push(i); }
      });
    }
    candidates.sort(function (a, b) {
      return (PUZZLES[a].level - PUZZLES[b].level) || (a - b);
    });
    var picked = [];
    var start = candidates.length ? (lessonIndex * 2) % candidates.length : 0;
    for (var k = 0; k < candidates.length && picked.length < 4; k++) {
      picked.push(candidates[(start + k) % candidates.length]);
    }
    return picked;
  }
  function courseSolvedIdxs(lessonId) {
    return (Store.course.solved && Store.course.solved[lessonId]) || [];
  }
  function renderCourse() {
    var box = el("courseBody");
    if (!box) { return; }
    var en = courseLangEn();
    var view = S.courseView;
    var lessonIndex = -1;
    COURSES.forEach(function (lesson, i) { if (lesson.id === view.lessonId) { lessonIndex = i; } });
    if (lessonIndex >= 0) {
      renderLesson(box, COURSES[lessonIndex], lessonIndex, en);
      return;
    }
    var completedCount = COURSES.filter(function (lesson) {
      return Store.course.completed.indexOf(lesson.id) >= 0;
    }).length;
    box.innerHTML =
      '<div class="course-progress"><span>已完成 ' + completedCount + ' / ' + COURSES.length + ' 节</span>' +
      '<progress value="' + completedCount + '" max="' + COURSES.length + '" aria-label="课程进度"></progress></div>' +
      '<div class="course-path">' + COURSES.map(function (lesson, i) {
        var done = Store.course.completed.indexOf(lesson.id) >= 0;
        var unlocked = i === 0 || Store.course.completed.indexOf(COURSES[i - 1].id) >= 0;
        var idxs = lessonPuzzles(lesson, i);
        var solvedCount = idxs.filter(function (idx) {
          return courseSolvedIdxs(lesson.id).indexOf(idx) >= 0;
        }).length;
        var stateCls = done ? " is-done" : (unlocked ? " is-current" : " is-locked");
        return '<div class="course-node' + stateCls + '">' +
          '<span class="course-node-dot">' + (done ? "✓" : (unlocked ? String(i + 1) : "🔒")) + '</span>' +
          '<div class="course-node-card"><div class="course-node-title">' +
          esc(en && lesson.titleEn ? lesson.titleEn : lesson.title) + '</div>' +
          '<p class="dim">' + esc(en && lesson.introEn ? lesson.introEn : lesson.intro) + '</p>' +
          '<div class="course-node-meta"><span>练习 ' + solvedCount + ' / ' + idxs.length + '</span>' +
          (unlocked
            ? '<button class="btn' + (done ? "" : " primary") + '" data-lesson="' + esc(lesson.id) + '">' +
              (done ? "重刷本节" : (solvedCount > 0 ? "继续学习" : "开始学习")) + '</button>'
            : '<span class="dim">完成上一节解锁</span>') +
          '</div></div></div>';
      }).join("") + '</div>';
    UI.qsa("[data-lesson]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        S.courseView = { lessonId: btn.getAttribute("data-lesson"), step: 0 };
        renderCourse();
        window.scrollTo(0, 0);
      });
    });
    hydrate();
  }
  function renderLesson(box, lesson, lessonIndex, en) {
    var steps = lesson.steps || [];
    var step = Math.max(0, Math.min(steps.length - 1, S.courseView.step || 0));
    S.courseView.step = step;
    var current = steps[step] || {};
    var idxs = lessonPuzzles(lesson, lessonIndex);
    var solved = courseSolvedIdxs(lesson.id);
    var nextUnsolved = idxs.filter(function (idx) { return solved.indexOf(idx) < 0; })[0];
    box.innerHTML =
      '<button class="btn ghost" id="courseBack">' + icon("arrow-left") + '<span>返回课程路径</span></button>' +
      '<div class="course-lesson"><div class="course-lesson-main">' +
      '<h3>' + esc(en && lesson.titleEn ? lesson.titleEn : lesson.title) + '</h3>' +
      '<p class="dim">' + esc(en && lesson.introEn ? lesson.introEn : lesson.intro) + '</p>' +
      '<div class="course-board">' + miniBoard(current.fen || INITIAL_FEN) + '</div>' +
      '<p class="course-step-text">' + esc(en && current.textEn ? current.textEn : (current.text || "")) + '</p>' +
      '<div class="course-step-nav"><button class="btn" id="coursePrev"' + (step === 0 ? " disabled" : "") + '>上一步</button>' +
      '<span class="dim">' + (step + 1) + ' / ' + steps.length + '</span>' +
      '<button class="btn" id="courseNext"' + (step >= steps.length - 1 ? " disabled" : "") + '>下一步</button></div>' +
      '</div><div class="course-lesson-side"><h4>本节练习</h4>' +
      '<p class="dim">全部做对即可通关本节，解锁下一节。</p>' +
      '<div class="course-puzzle-list">' + idxs.map(function (idx, k) {
        var isSolved = solved.indexOf(idx) >= 0;
        return '<button class="course-puzzle' + (isSolved ? " is-solved" : "") + '" data-course-puzzle="' + idx + '">' +
          '<span>' + (isSolved ? "✓ " : "") + '练习 ' + (k + 1) + ' · ' + esc(PUZZLES[idx].title) + '</span>' +
          '<small>' + puzzleGoalText(PUZZLES[idx]) + '</small></button>';
      }).join("") + '</div>' +
      (nextUnsolved !== undefined
        ? '<button class="btn primary block" id="courseStartPractice">开始练习</button>'
        : '<p class="course-done-note">本节已通关 ✓</p>') +
      '</div></div>';
    el("courseBack").addEventListener("click", function () {
      S.courseView = { lessonId: null, step: 0 };
      renderCourse();
      window.scrollTo(0, 0);
    });
    var prev = el("coursePrev"), next = el("courseNext");
    if (prev) { prev.addEventListener("click", function () { S.courseView.step = step - 1; renderCourse(); }); }
    if (next) { next.addEventListener("click", function () { S.courseView.step = step + 1; renderCourse(); }); }
    function startCoursePuzzle(idx) {
      startPuzzle(idx, { lessonId: lesson.id, puzzleIdxs: idxs.slice() });
    }
    UI.qsa("[data-course-puzzle]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        startCoursePuzzle(Number(btn.getAttribute("data-course-puzzle")));
      });
    });
    var startBtn = el("courseStartPractice");
    if (startBtn && nextUnsolved !== undefined) {
      startBtn.addEventListener("click", function () { startCoursePuzzle(nextUnsolved); });
    }
    hydrate();
  }

  function renderOnline() {
    var panel = el("onlinePanel");
    var roomsPanel = el("myRoomsPanel");
    if (!window.Cloud || !Cloud.loggedIn) {
      panel.innerHTML =
        '<div class="setup-title">联机对战</div>' +
        '<div class="setup-sub">联机对战需要云端账号。登录后创建房间，把邀请码发给朋友，对方输入即可开下。</div>' +
        '<button class="btn primary setup-start" id="onlineLoginBtn">' + icon("log-in") +
        "<span>去登录 / 注册</span></button>";
      roomsPanel.innerHTML = "";
      el("lobbyPanel").innerHTML = "";
      el("leaderboardPanel").innerHTML = ""; var fp = el("friendsPanel"); if (fp) { fp.innerHTML = ""; }
      el("onlineLoginBtn").addEventListener("click", function () { go("account"); });
      hydrate();
      return;
    }
    panel.innerHTML =
      '<div class="setup-title">联机对战</div>' +
      '<div class="setup-sub">创建房间拿到 6 位邀请码，发给朋友；或输入朋友的邀请码加入。走子由服务器校验，断线重进房间可继续。</div>' +
      '<div class="setup-grid setup-grid-single">' +
      '<div><div class="field-label">执子</div>' + UI.chipRow("onlineSide", [
        { id: "white", label: "执白" }, { id: "black", label: "执黑" }, { id: "random", label: "随机" }
      ], S.online.side) + "</div>" +
      '<div><div class="field-label">时限</div>' + UI.chipRow("onlineTime", Store.TIME_OPTIONS, S.online.timeMinutes) + "</div>" +
      "</div>" +
      '<div><div class="field-label">房间类型</div>' + UI.chipRow("onlinePublic", [
        { id: "public", label: "公开（大厅可见）" }, { id: "private", label: "私人（邀请码）" }
      ], S.online.isPublic ? "public" : "private") + "</div>" +
      "</div>" +
      '<button class="btn primary setup-start" id="matchBtn">' + icon("zap") +
      "<span>快速匹配</span></button>" +
      '<button class="btn setup-start" id="createRoomBtn" style="margin-top:8px">' + icon("users") +
      "<span>创建房间</span></button>" +
      '<div class="field" style="margin-top:18px"><div class="field-label">加入房间</div>' +
      '<div style="display:flex;gap:8px"><input class="input" id="joinCode" placeholder="输入 6 位邀请码" ' +
      'maxlength="6" style="text-transform:uppercase;letter-spacing:.2em;text-align:center" />' +
      '<button class="btn" id="joinRoomBtn" style="flex:0 0 auto">加入</button></div></div>';
    UI.qsa("[data-chip]", panel).forEach(function (chip) {
      chip.addEventListener("click", function () {
        var name = chip.getAttribute("data-chip");
        var value = chip.getAttribute("data-value");
        if (name === "onlineSide") { S.online.side = value; }
        if (name === "onlineTime") { S.online.timeMinutes = Number(value); }
        if (name === "onlinePublic") { S.online.isPublic = value === "public"; }
        renderOnline();
      });
    });
    el("matchBtn").addEventListener("click", function () {
      onlineApi("/api/matchmaking", "POST", { timeMinutes: S.online.timeMinutes })
        .then(function (data) {
          if (!data.ok) { UI.toast(data.error || "匹配失败"); return; }
          UI.toast(data.matched ? "匹配成功，开局！" : "已进入匹配队列，等待对手加入");
          enterRoom(data.room);
        })
        .catch(function () { UI.toast("连不上服务器"); });
    });
    el("createRoomBtn").addEventListener("click", function () {
      onlineApi("/api/rooms", "POST", { side: S.online.side, timeMinutes: S.online.timeMinutes, isPublic: S.online.isPublic })
        .then(function (data) {
          if (!data.ok) { UI.toast(data.error || "创建失败"); return; }
          enterRoom(data.room);
        })
        .catch(function () { UI.toast("连不上服务器"); });
    });
    el("joinRoomBtn").addEventListener("click", function () {
      var code = el("joinCode").value.trim().toUpperCase();
      if (code.length !== 6) { UI.toast("邀请码是 6 位"); return; }
      onlineApi("/api/rooms/join", "POST", { code: code })
        .then(function (data) {
          if (!data.ok) { UI.toast(data.error || "加入失败"); return; }
          enterRoom(data.room);
        })
        .catch(function () { UI.toast("连不上服务器"); });
    });
    renderLobbyAndLeaderboard();
    renderFriends();
    roomsPanel.innerHTML = UI.panelTitle("我的房间", "list-ordered") + '<p class="dim">加载中…</p>';
    onlineApi("/api/rooms/mine", "GET").then(function (data) {
      if (!data.ok || !data.rooms.length) {
        roomsPanel.innerHTML = UI.panelTitle("我的房间", "list-ordered") +
          '<p class="dim">还没有房间，创建一个邀请朋友吧。</p>';
        hydrate();
        return;
      }
      roomsPanel.innerHTML = UI.panelTitle("我的房间", "list-ordered") + data.rooms.map(function (r) {
        var opp = r.yourSide === "white" ? r.black : r.white;
        var statusText = r.status === "waiting" ? "等待对手加入"
          : r.status === "active" ? (r.turn === r.yourSide ? "轮到你走" : "等待对方走子")
          : "已结束 " + (r.result || "");
        return '<div class="kv"><span class="k">' + esc(r.code) + " · " +
          esc(opp ? "vs " + opp.username : "暂无对手") + '</span><span class="v">' +
          esc(statusText) + ' <button class="btn ghost" data-enter-room="' + esc(r.code) + '">进入</button>' +
          (r.status === "waiting"
            ? ' <button class="btn ghost" data-cancel-room="' + esc(r.code) + '">取消房间</button>'
            : "") + "</span></div>";
      }).join("");
      UI.qsa("[data-cancel-room]", roomsPanel).forEach(function (btn) {
        btn.addEventListener("click", function () {
          onlineApi("/api/rooms/" + btn.getAttribute("data-cancel-room") + "/cancel", "POST", {})
            .then(function (data) {
              UI.toast(data.ok ? "房间已取消" : (data.error || "取消失败"));
              renderOnline();
            })
            .catch(function () { UI.toast("连不上服务器"); });
        });
      });
      UI.qsa("[data-enter-room]", roomsPanel).forEach(function (btn) {
        btn.addEventListener("click", function () {
          onlineApi("/api/rooms/" + btn.getAttribute("data-enter-room"), "GET")
            .then(function (data) {
              if (data.ok) { enterRoom(data.room); }
              else { UI.toast(data.error || "进入失败"); }
            });
        });
      });
      hydrate();
    }).catch(function () {
      roomsPanel.innerHTML = UI.panelTitle("我的房间", "list-ordered") +
        '<p class="dim">加载失败，检查网络后重试。</p>';
      hydrate();
    });
    hydrate();
  }

  function coordToMove(st, coord) {
    var legal = E.legalMoves(st);
    for (var i = 0; i < legal.length; i++) {
      var m = legal[i];
      var c = coordOf(m) + (m.mv.promote ? String(m.mv.promote).toLowerCase() : "");
      if (c === coord) { return m; }
    }
    return null;
  }

  function enterRoom(room) {
    stopClock();
    stopOnlinePoll();
    var g = {
      id: ++S.gameSeq,
      mode: "online",
      playerSide: room.yourSide || "white",
      difficulty: 2,
      timeMinutes: room.timeMinutes || 0,
      endgameType: null,
      startFen: null,
      states: [E.initialState()],
      records: [],
      result: null,
      reason: "",
      selected: null,
      targets: [],
      hint: null,
      viewPly: null,
      aiBusy: false,
      saved: false,
      analysis: null,
      note: "",
      clocks: room.timeMinutes > 0
        ? { white: (room.whiteMs || 0) / 1000, black: (room.blackMs || 0) / 1000 }
        : null,
      lastTick: null,
      timerId: null,
      startedAt: Date.now(),
      roomCode: room.code,
      roomStatus: room.status,
      opponentName: room.yourSide === "white"
        ? (room.black ? room.black.username : null)
        : (room.white ? room.white.username : null),
      drawOfferBy: room.drawOfferBy,
      rematchCode: room.rematchCode,
      spectator: Boolean(room.spectator),
      isMatchmaking: Boolean(room.isMatchmaking)
    };
    S.game = g;
    room.moves.forEach(function (coord) {
      var st = currentState(g);
      var move = coordToMove(st, coord);
      if (!move) { return; }
      g.records.push({
        san: E.sanForMove(st.board, move, true),
        move: move, side: st.turn, board: st.board, coord: coordOf(move),
        fromBook: false, fromEndgame: false
      });
      g.states.push(E.applyMove(st, move));
    });
    if (room.status === "finished") {
      g.result = room.result;
      g.reason = room.reason || "";
      g.saved = true;
    }
    go("game");
    startClock();
    renderChat();
    scheduleOnlinePoll(400);
  }

  function stopOnlinePoll() {
    if (S.online.pollTimer) {
      clearTimeout(S.online.pollTimer);
      S.online.pollTimer = null;
    }
  }

  function scheduleOnlinePoll(delay) {
    stopOnlinePoll();
    var g = S.game;
    if (!g || g.mode !== "online" || S.route !== "game") { return; }
    if (g.roomStatus === "finished") { return; }
    var myTurn = g.roomStatus === "active" && currentState(g).turn === g.playerSide;
    if (!g.spectator && myTurn && !g.drawOfferBy) { return; }
    S.online.pollTimer = setTimeout(pollRoom, delay || 2000);
  }

  function pollRoom() {
    var g = S.game;
    if (!g || g.mode !== "online") { return; }
    var gameId = g.id;
    var startedWaiting = Date.now();
    onlineApi("/api/rooms/" + g.roomCode + (g.spectator ? "/spectate" : ""), "GET").then(function (data) {
      if (!S.game || S.game.id !== gameId) { return; }
      if (!data.ok) {
        if (g.roomStatus === "waiting" && /自动取消|不存在/.test(data.error || "")) {
          UI.toast(data.error || "房间已取消");
          stopOnlinePoll();
          stopChatPoll();
          S.game = null;
          go("online");
          return;
        }
        scheduleOnlinePoll(4000);
        return;
      }
      var room = data.room;
      var changed = room.moves.length !== g.records.length ||
        room.status !== g.roomStatus || room.drawOfferBy !== g.drawOfferBy;
      if (changed) {
        var wasWaiting = g.roomStatus === "waiting";
        var prevResult = g.result;
        enterRoomPreserving(room);
        if (wasWaiting && room.status === "active") { UI.toast("对手已加入，开始对局"); }
        if (!prevResult && room.status === "finished") { finishOnlineGame(room); }
        return;
      }
      /* 对方长考时放慢轮询，省接口额度 */
      var waited = Date.now() - (g.lastMoveSeenAt || startedWaiting);
      scheduleOnlinePoll(waited > 30000 ? 5000 : 2000);
    }).catch(function () {
      scheduleOnlinePoll(4000);
    });
  }

  function enterRoomPreserving(room) {
    var g = S.game;
    var savedFlag = g.saved;
    enterRoom(room);
    if (S.game) {
      S.game.saved = savedFlag || S.game.saved;
      S.game.lastMoveSeenAt = Date.now();
    }
  }

  function finishOnlineGame(room) {
    var g = S.game;
    if (!g || g.saved) { return; }
    g.result = room.result;
    g.reason = room.reason || "";
    stopClock();
    beep(room.result === "1/2-1/2" ? 440 : 660, 160);
    if (g.records.length > 0) {
      g.saved = true;
      Store.addGame({
        mode: "online",
        difficulty: g.difficulty,
        playerSide: g.playerSide,
        result: room.result,
        reason: g.reason,
        moves: g.records.length,
        opening: E.detectOpening(g.records),
        pgn: buildPgnText(g),
        fen: E.fenFromState(currentState(g))
      });
    }
    renderGame();
  }

  function sendOnlineMove(move) {
    var g = S.game;
    var coord = coordOf(move) + (move.mv.promote ? String(move.mv.promote).toLowerCase() : "");
    var ply = g.records.length;
    applyRecord(move, true);
    g.lastMoveSeenAt = Date.now();
    onlineApi("/api/rooms/" + g.roomCode + "/move", "POST", { move: coord, ply: ply })
      .then(function (data) {
        if (!S.game || S.game.mode !== "online") { return; }
        if (data.ok) {
          S.game.roomStatus = data.room.status;
          S.game.drawOfferBy = data.room.drawOfferBy;
          if (data.room.status === "finished") { finishOnlineGame(data.room); return; }
          scheduleOnlinePoll(1500);
        } else {
          UI.toast(data.error || "走子未被服务器接受");
          if (data.room) { enterRoomPreserving(data.room); }
          else { pollRoom(); }
        }
      })
      .catch(function () {
        UI.toast("网络中断，走子可能未同步");
        scheduleOnlinePoll(2000);
      });
  }



  function badgeHtml(role, member, title) {
    if (title && title.name) {
      var cls = title.key === "developer" ? "purple" : title.key === "member" ? "gold" : "title-badge";
      return ' <span class="badge ' + cls + '">' + esc(title.name) + "</span>";
    }
    var out = "";
    if (role === "developer") { out += ' <span class="badge purple">开发者</span>'; }
    if (member) { out += ' <span class="badge gold">会员</span>'; }
    return out;
  }

  function renderLobbyAndLeaderboard() {
    var lobby = el("lobbyPanel");
    var board = el("leaderboardPanel");
    if (!window.Cloud || !Cloud.loggedIn) {
      lobby.innerHTML = "";
      board.innerHTML = "";
      return;
    }
    lobby.innerHTML = UI.panelTitle("公开大厅", "users") + '<p class="dim">加载中…</p>';
    onlineApi("/api/rooms/lobby", "GET").then(function (data) {
      if (!data.ok || !data.rooms.length) {
        lobby.innerHTML = UI.panelTitle("公开大厅", "users") +
          '<p class="dim">现在没有等待中的公开房间。点「快速匹配」或创建一个公开房间，等人来加入。</p>';
        hydrate();
        return;
      }
      lobby.innerHTML = UI.panelTitle("公开大厅", "users") + data.rooms.map(function (r) {
        var host = r.white || r.black;
        var hostSide = r.white ? "执白" : "执黑";
        return '<div class="kv"><span class="k">' + esc(host ? host.username : "?") +
          " · " + hostSide + " · " + (r.timeMinutes ? r.timeMinutes + " 分钟" : "不限时") +
          '</span><span class="v"><button class="btn primary" data-join-lobby="' + esc(r.code) +
          '">加入对局</button> <button class="btn ghost" data-spectate="' + esc(r.code) +
          '">观战</button></span></div>';
      }).join("");
      UI.qsa("[data-join-lobby]", lobby).forEach(function (btn) {
        btn.addEventListener("click", function () {
          onlineApi("/api/rooms/join", "POST", { code: btn.getAttribute("data-join-lobby") })
            .then(function (data) {
              if (data.ok) { enterRoom(data.room); }
              else { UI.toast(data.error || "加入失败"); renderOnline(); }
            });
        });
      });
      UI.qsa("[data-spectate]", lobby).forEach(function (btn) {
        btn.addEventListener("click", function () {
          spectateRoom(btn.getAttribute("data-spectate"));
        });
      });
      hydrate();
    }).catch(function () {
      lobby.innerHTML = UI.panelTitle("公开大厅", "users") + '<p class="dim">加载失败。</p>';
      hydrate();
    });
    board.innerHTML = UI.panelTitle("联机排行榜", "trophy") +
      '<div style="display:flex;gap:8px;margin:8px 0">' +
      '<button class="btn" data-lb="all">总榜</button>' +
      '<button class="btn ghost" data-lb="day">日榜</button>' +
      '<button class="btn ghost" data-lb="week">周榜</button></div>' +
      '<div id="lbBody"><p class="dim">加载中…</p></div>';
    UI.qsa("[data-lb]", board).forEach(function (b) {
      b.addEventListener("click", function () {
        UI.qsa("[data-lb]", board).forEach(function (x) { x.className = "btn ghost"; });
        b.className = "btn";
        loadLeaderboard(b.getAttribute("data-lb"));
      });
    });
    loadLeaderboard("all");
  }

  function loadLeaderboard(period) {
    var board = el("lbBody");
    if (!board) { return; }
    var path = period === "all" ? "/api/leaderboard" : "/api/leaderboard?period=" + period;
    onlineApi(path, "GET").then(function (data) {
      if (!data.ok) { board.innerHTML = ""; return; }
      var html = "";
      if (data.me) {
        html += '<p class="dim">我的联机 ELO ' + data.me.elo +
          (data.me.rank ? " · 全服第 " + data.me.rank + " 名 / 共 " + data.me.totalRanked + " 人" : " · 还没下过联机局") +
          (data.me.member ? " · 会员" : "") + "</p>";
      }
      if (!data.leaders.length) {
        html += '<p class="dim">还没有人上榜，下完一局联机（至少 4 步）就有了。</p>';
      } else {
        html += data.leaders.map(function (r) {
          return '<div class="lb-row"><span class="lb-rank">' + r.rank + '</span>' +
            '<span class="lb-name">' + esc(r.nickname) + badgeHtml(r.role, r.member, r.title) + ' <span class="dim">#' + r.id + "</span></span>" +
            "<span><strong>" + r.elo + "</strong>" +
            (r.gain !== undefined ? ' <span class="dim">' + (r.gain >= 0 ? "+" : "") + r.gain + "</span>" : "") +
            "</span>" +
            '<span class="dim">' + (r.wins !== undefined
              ? r.wins + "胜 " + r.draws + "和 " + r.losses + "负"
              : r.games + " 局") + "</span>" +
            '<button class="btn ghost" data-report="' + r.id + '" data-name="' + esc(r.nickname) + '">举报</button></div>';
        }).join("");
      }
      board.innerHTML = html;
      UI.qsa("[data-report]", board).forEach(function (b) {
        b.addEventListener("click", function () {
          reportUser(Number(b.getAttribute("data-report")), b.getAttribute("data-name"));
        });
      });
      hydrate();
    }).catch(function () { board.innerHTML = ""; });
  }

  function spectateRoom(code) {
    onlineApi("/api/rooms/" + code + "/spectate", "GET").then(function (data) {
      if (data.ok) { enterRoom(data.room); }
      else { UI.toast(data.error || "观战失败"); }
    }).catch(function () { UI.toast("连不上服务器"); });
  }

  /* 房间聊天 */
  function renderChat() {
    var panel = el("chatPanel");
    var g = S.game;
    if (!g || g.mode !== "online") {
      panel.hidden = true;
      stopChatPoll();
      return;
    }
    panel.hidden = false;
    if (!panel.dataset.built || panel.dataset.room !== g.roomCode) {
      panel.dataset.built = "1";
      panel.dataset.room = g.roomCode;
      var quick = ["好棋！", "厉害", "再来一局？", "稍等一下", "承让"];
      panel.innerHTML =
        UI.panelTitle("房间聊天", "message-circle") +
        '<div class="chat-list" id="chatList"><p class="dim">加载中…</p></div>' +
        (g.spectator
          ? '<p class="dim">观战模式只能看聊天，不能发言。</p>'
          : '<div class="chat-quick">' + quick.map(function (q) {
              return '<button class="btn ghost" data-quick="' + esc(q) + '">' + esc(q) + "</button>";
            }).join("") + "</div>" +
            '<div class="chat-send"><input class="input" id="chatInput" maxlength="200" placeholder="说点什么（有审查，文明发言）" />' +
            '<button class="btn primary" id="chatSendBtn">发送</button></div>');
      hydrate();
      if (!g.spectator) {
        var send = function (text) {
          var value = (text || el("chatInput").value).trim();
          if (!value) { return; }
          onlineApi("/api/rooms/" + g.roomCode + "/chat", "POST", { text: value })
            .then(function (data) {
              if (data.ok) {
                el("chatInput").value = "";
                loadChat();
              } else {
                UI.toast(data.error || "发送失败");
              }
            })
            .catch(function () { UI.toast("连不上服务器"); });
        };
        el("chatSendBtn").addEventListener("click", function () { send(); });
        el("chatInput").addEventListener("keydown", function (e) {
          if (e.key === "Enter") { send(); }
        });
        UI.qsa("[data-quick]", panel).forEach(function (btn) {
          btn.addEventListener("click", function () { send(btn.getAttribute("data-quick")); });
        });
      }
    }
    loadChat();
    startChatPoll();
  }

  function loadChat() {
    var g = S.game;
    var list = el("chatList");
    if (!g || g.mode !== "online" || !list) { return; }
    onlineApi("/api/rooms/" + g.roomCode + "/chat", "GET").then(function (data) {
      if (!data.ok || !el("chatList")) { return; }
      var atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
      list.innerHTML = data.messages.length
        ? data.messages.map(function (m) {
            var t = new Date(m.created_at);
            var hh = ("0" + t.getHours()).slice(-2) + ":" + ("0" + t.getMinutes()).slice(-2);
            return '<div class="chat-msg"><span class="who">' + esc(m.nickname) + (m.user_id ? ' #' + m.user_id : '') +
              badgeHtml(m.role, m.member) + "</span>" + esc(m.text) +
              '<span class="when">' + hh + "</span></div>";
          }).join("")
        : '<p class="dim">还没有消息，打个招呼吧。</p>';
      if (atBottom) { list.scrollTop = list.scrollHeight; }
    }).catch(function () { /* 静默重试 */ });
  }

  function startChatPoll() {
    stopChatPoll();
    S.online.chatTimer = setInterval(function () {
      if (S.route === "game" && S.game && S.game.mode === "online") { loadChat(); }
    }, 5000);
  }

  function stopChatPoll() {
    if (S.online.chatTimer) {
      clearInterval(S.online.chatTimer);
      S.online.chatTimer = null;
    }
  }


  /* ================= 残局训练 / AI 说明 ================= */

  function renderEndgame() {
    var presets = E.endgamePresets || [];
    el("endgameList").innerHTML = presets.map(function (p, i) {
      return '<div class="entry-card"><span class="entry-top"><span class="entry-ico">' + icon("target") +
        '</span><span class="entry-tag">' + esc(p.type) + "</span></span>" +
        '<span class="entry-title">' + esc(p.name) + "</span>" +
        '<span class="entry-desc">' + esc(p.desc) + "</span>" +
        '<span class="entry-actions"><button class="btn primary" data-endgame="' + i + '">' +
        icon("play") + "<span>开始训练</span></button></span></div>";
    }).join("");
    UI.qsa("[data-endgame]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = presets[Number(btn.getAttribute("data-endgame"))];
        S.setup.mode = "pve";
        newGame({
          mode: "endgame",
          difficulty: Math.max(2, S.setup.difficulty),
          timeMinutes: 0,
          fen: p.fen,
          endgameType: p.type
        });
        go("game");
        UI.toast(p.name + "：执白将杀黑王");
      });
    });
    hydrate();
  }

  function renderAiInfo() {
    el("aiInfoBody").innerHTML = '<div class="doc">' + UI.md(window.AIINFO_MD || "") + "</div>";
    hydrate();
  }

  /* ================= AI 测试台 ================= */

  function renderAiTest() {
    var t = S.aitest;
    el("atFenPanel").innerHTML = UI.panelTitle("局面装载（FEN）", "layout-grid") +
      '<div class="field"><input class="input mono" id="atFen" value="' + esc(t.fen) + '" /></div>' +
      '<div class="btn-group">' +
      '<button class="btn" data-at-fen="initial">初始局面</button>' +
      '<button class="btn" data-at-fen="kiwipete">Kiwipete</button>' +
      '<button class="btn" data-at-fen="kqk">残局 KQK</button>' +
      '<button class="btn" data-at-fen="tactical">战术局面</button></div>' +
      '<div id="atBoardText" style="margin-top:10px"></div>';
    el("atParamsPanel").innerHTML = UI.panelTitle("搜索参数", "sliders-horizontal") +
      '<div class="setup-grid">' +
      '<div><div class="field-label">深度</div>' + UI.stepper("atDepth", t.depth, 1, 10, 1, "层") + "</div>" +
      '<div><div class="field-label">时限</div>' + UI.stepper("atTime", t.timeMs, 100, 30000, 100, "ms") + "</div>" +
      "</div>" +
      '<div class="btn-group" style="margin-top:12px">' +
      '<button class="btn primary" id="atSearch">' + icon("search-check") + "<span>运行搜索</span></button>" +
      '<button class="btn" id="atPerft">' + icon("shield-check") + "<span>perft 自测</span></button></div>" +
      '<div id="atSearchOut" class="engine-out"></div>';
    el("atPerftPanel").innerHTML = UI.panelTitle("自我对弈", "swords") +
      '<p class="dim">引擎左右互搏一局（双方使用上方深度/时限，上限 120 步），结果写入下方日志。</p>' +
      '<div class="btn-group" style="margin-top:10px">' +
      '<button class="btn primary" id="atSelfPlay">' + icon("play") + "<span>开始自我对弈</span></button>" +
      '<button class="btn" id="atSelfStop" disabled>' + icon("pause") + "<span>停止</span></button></div>" +
      UI.logBox("atSelfLog", "—");
    el("atMatchPanel").innerHTML = UI.panelTitle("引擎状态", "cpu") +
      UI.kv("运行模式", EC.mode === "worker" ? "Web Worker" : "主线程（兜底）") +
      UI.kv("难度档位", difficultyList().map(function (d) { return d.label; }).join(" / ")) +
      UI.kv("开局热记录", String(Store.heatCount()) + " 个局面");
    renderLibraryPanel();
    hydrate();
    bindAiTest();
    updateAtBoardText();
  }

  function renderLibraryPanel() {
    var lib = Store.gameLib;
    var html = UI.panelTitle("对局库", "database");
    if (!lib.length) {
      html += UI.empty("还没有存档对局。打完一局后会自动存入这里。", "database");
    } else {
      html += lib.slice(0, 20).map(function (g, i) {
        return '<div class="q-row"><span class="ply">' + esc(UI.fmtTime(g.at).slice(5)) + "</span>" +
          '<span class="san">' + esc(g.result || "*") + "</span>" +
          "<span>" + esc((g.opening || "对局") + " · " + (g.moves || 0) + " 步 · " + (g.reason || "")) +
          ' <button class="btn ghost" data-lib-load="' + i + '">查看 PGN</button></span></div>';
      }).join("");
      html += '<div class="btn-group" style="margin-top:10px">' +
        '<button class="btn" id="libExport">' + icon("download") + "<span>导出对局库 JSON</span></button>" +
        '<button class="btn danger" id="libClear">' + icon("trash") + "<span>清空对局库</span></button></div>";
    }
    el("atLibPanel").innerHTML = html;
    hydrate();
    UI.qsa("[data-lib-load]", el("atLibPanel")).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var g = lib[Number(btn.getAttribute("data-lib-load"))];
        UI.openModal({
          title: "对局 PGN",
          body: '<pre class="log-box">' + esc(g.pgn || "（无 PGN）") + "</pre>",
          actions: [
            { label: "复制", cls: "primary", onClick: function () { UI.copyText(g.pgn || "", "PGN 已复制"); } },
            { label: "关闭", cls: "ghost" }
          ]
        });
      });
    });
    var exp = el("libExport");
    if (exp) {
      exp.addEventListener("click", function () {
        UI.download("ykx-chess-library.json", JSON.stringify(lib, null, 2));
      });
    }
    var clr = el("libClear");
    if (clr) {
      clr.addEventListener("click", function () {
        UI.confirm("清空对局库？", "所有已存对局将被删除，此操作不可恢复。", "清空", function () {
          Store.clearLibrary();
          renderLibraryPanel();
          UI.toast("对局库已清空");
        }, "danger");
      });
    }
  }

  function updateAtBoardText() {
    var st = E.stateFromFEN(S.aitest.fen);
    var node = el("atBoardText");
    if (!node) { return; }
    node.innerHTML = st
      ? UI.logBox("atBoardPre", E.boardToText(st)) +
        UI.kv("行棋方", sideLabel(st.turn)) +
        UI.kv("合法走法", String(E.legalMoves(st).length))
      : UI.empty("FEN 无法识别，请检查格式。", "triangle-alert");
    hydrate();
  }

  function bindAiTest() {
    var presets = {
      initial: INITIAL_FEN,
      kiwipete: "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
      kqk: "8/8/8/4k3/8/8/4Q3/4K3 w - - 0 1",
      tactical: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1"
    };
    UI.qsa("[data-at-fen]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        S.aitest.fen = presets[btn.getAttribute("data-at-fen")];
        el("atFen").value = S.aitest.fen;
        updateAtBoardText();
      });
    });
    el("atFen").addEventListener("change", function () {
      S.aitest.fen = el("atFen").value.trim();
      updateAtBoardText();
    });
    UI.qsa("[data-stepper]").forEach(function (box) {
      var input = box.querySelector("input");
      box.querySelectorAll("[data-st]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var step = Number(input.step) || 1;
          var delta = btn.getAttribute("data-st") === "inc" ? step : -step;
          input.value = Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) + delta));
          input.dispatchEvent(new Event("change"));
        });
      });
    });
    el("atDepth").addEventListener("change", function () {
      S.aitest.depth = Math.max(1, Math.min(10, Number(el("atDepth").value) || 4));
    });
    el("atTime").addEventListener("change", function () {
      S.aitest.timeMs = Math.max(100, Math.min(30000, Number(el("atTime").value) || 1000));
    });

    el("atSearch").addEventListener("click", function () {
      var st = E.stateFromFEN(S.aitest.fen);
      var out = el("atSearchOut");
      if (!st) { UI.toast("FEN 无法识别"); return; }
      out.innerHTML = UI.empty("搜索中…", "loader");
      hydrate();
      EC.search({
        board: st.board, side: st.turn, castling: st.castling, enPassant: st.enPassant,
        depth: S.aitest.depth, timeMs: S.aitest.timeMs
      }).then(function (res) {
        if (!res || !res.bestMove) {
          out.innerHTML = UI.empty("无合法走法。", "triangle-alert");
          hydrate();
          return;
        }
        out.innerHTML =
          '<div class="best-move"><span class="san">' + esc(E.sanForMove(st.board, res.bestMove, true)) +
          '</span><span class="sc">' + esc(E.formatEvalScore(res.bestScore || 0)) + "</span></div>" +
          UI.kv("深度", String(res.depth || "-")) +
          UI.kv("节点", E.formatNumber ? E.formatNumber(res.nodes || 0) : String(res.nodes || 0)) +
          UI.kv("用时", (res.time || 0) + " ms") +
          '<div class="pv-line">PV: ' + esc((res.pv || []).map(coordOf).join(" ") || "—") + "</div>";
        hydrate();
      }).catch(function (err) {
        out.innerHTML = UI.empty("搜索失败：" + err.message, "triangle-alert");
        hydrate();
      });
    });

    el("atPerft").addEventListener("click", function () {
      var out = el("atSearchOut");
      out.innerHTML = UI.empty("perft 自测中（深度 1–4）…", "loader");
      hydrate();
      EC.selfTest().then(function (res) {
        out.innerHTML = res.results.map(function (r) {
          return UI.kv("perft(" + r.depth + ")", r.got + " / " + r.want + " " + (r.ok ? "✓" : "✗"));
        }).join("") + UI.kv("结论", res.ok ? "全部通过" : "存在偏差");
        hydrate();
      }).catch(function (err) {
        out.innerHTML = UI.empty("自测失败：" + err.message, "triangle-alert");
        hydrate();
      });
    });

    el("atSelfPlay").addEventListener("click", runSelfPlay);
    el("atSelfStop").addEventListener("click", function () {
      S.aitest.stopSelfPlay = true;
    });
  }

  function runSelfPlay() {
    var startBtn = el("atSelfPlay");
    var stopBtn = el("atSelfStop");
    var log = el("atSelfLog");
    var st = E.stateFromFEN(S.aitest.fen) || E.initialState();
    var states = [st];
    var sans = [];
    S.aitest.stopSelfPlay = false;
    startBtn.disabled = true;
    stopBtn.disabled = false;
    log.textContent = "自我对弈开始…";
    function step() {
      if (S.aitest.stopSelfPlay) {
        log.textContent += "\n已停止（" + sans.length + " 步）";
        startBtn.disabled = false; stopBtn.disabled = true;
        return;
      }
      var probe = { states: states, records: sans.map(function (s) { return { san: s }; }) };
      var status = statusOf(probe);
      if (status.over || sans.length >= 120) {
        log.textContent += "\n结束：" + (status.over ? status.result + " · " + status.reason : "达到步数上限");
        startBtn.disabled = false; stopBtn.disabled = true;
        return;
      }
      EC.search({
        board: st.board, side: st.turn, castling: st.castling, enPassant: st.enPassant,
        depth: Math.min(4, S.aitest.depth), timeMs: Math.min(800, S.aitest.timeMs)
      }).then(function (res) {
        if (!res || !res.bestMove) {
          log.textContent += "\n无合法走法，结束。";
          startBtn.disabled = false; stopBtn.disabled = true;
          return;
        }
        var san = E.sanForMove(st.board, res.bestMove, true);
        sans.push(san);
        st = E.applyMove(st, res.bestMove);
        states.push(st);
        var line = sans.map(function (s, i) {
          return i % 2 === 0 ? (i / 2 + 1) + ". " + s : s;
        }).join(" ");
        log.textContent = line;
        log.scrollTop = log.scrollHeight;
        step();
      }).catch(function (err) {
        log.textContent += "\n失败：" + err.message;
        startBtn.disabled = false; stopBtn.disabled = true;
      });
    }
    step();
  }

  /* ================= 设置 ================= */

  function renderSettings() {
    var s = settings();
    var avatarItems = Store.AVATAR_CODEPOINTS.map(function (cp, i) {
      return { id: i, cp: i, label: "" };
    });
    el("settingsBody").innerHTML =
      '<div class="panel"><div class="sec"><h3>语言 / Language</h3>' +
      '<div class="field">' + UI.chipRow("lang", [
        { id: "zh", label: "中文" }, { id: "en", label: "English" }
      ], (window.I18n && I18n.lang) || "zh") + "</div>" +
      "</div></div>" +
      '<div class="panel"><div class="sec"><h3>隐私</h3>' +
      '<label style="display:flex;gap:8px;align-items:center;padding:6px 0">' +
      '<input type="checkbox" id="setShowOnline" ' +
      (localStorage.getItem("ykx-chess.showOnline") === "0" ? "" : "checked") +
      ' /> 显示我的在线状态</label></div></div>' +
      '<div class="panel"><div class="sec"><h3>外观</h3>' +
      '<label style="display:flex;gap:8px;align-items:center;padding:6px 0"><input type="checkbox" id="setAllowZoom" ' +
      (localStorage.getItem("ykx-chess.allowZoom") === "1" ? "checked" : "") +
      ' /> 允许缩放</label><p class="dim">开启后可使用浏览器缩放。</p>' +
      UI.toggleRow("setDark", "深色模式", "深色界面，适合夜间", s.darkMode) +
      UI.toggleRow("setMotion", "动画", "界面过渡动画", s.animationsEnabled) +
      '<div class="field"><div class="field-label">棋盘材质</div>' +
      UI.chipRow("theme", Store.BOARD_THEMES, s.theme, { swatch: true }) + "</div>" +
      '<div class="field"><div class="field-label">棋子套装</div>' +
      UI.chipRow("pieceSet", Store.PIECE_SETS, s.pieceSet, { piece: true }) + "</div>" +
      '<div class="field"><div class="field-label">我的头像</div>' +
      UI.chipRow("avatar", avatarItems, s.avatarIndex, { avatar: true }) + "</div>" +
      '<div class="field"><div class="field-label">面板不透明度</div>' +
      '<div class="slider-row"><input type="range" id="setOpacity" min="0.7" max="1" step="0.01" value="' + s.panelOpacity + '" />' +
      '<span class="slider-val" id="setOpacityVal">' + Math.round(s.panelOpacity * 100) + "%</span></div></div>" +
      '<div class="field"><div class="field-label">字号</div>' +
      '<div class="slider-row"><input type="range" id="setFont" min="0.9" max="1.2" step="0.05" value="' + s.fontScale + '" />' +
      '<span class="slider-val" id="setFontVal">' + Math.round(s.fontScale * 100) + "%</span></div></div>" +
      "</div></div>" +
      '<div class="panel"><div class="sec"><h3>对局偏好</h3>' +
      UI.toggleRow("setLegal", "显示合法落点", "选中棋子时高亮可走位置", s.showLegalMoves) +
      UI.toggleRow("setCoords", "显示坐标", "棋盘边缘的 a–h / 1–8", s.showCoords) +
      UI.toggleRow("setThinking", "显示思考条", "AI 计算时显示进度", s.showThinkingBar) +
      UI.toggleRow("setSound", "音效", "走子提示音（Web Audio）", s.soundEnabled) +
      UI.toggleRow("setFlip", "翻转棋盘", "默认从黑方视角看棋盘", s.boardFlip) +
      UI.toggleRow("setHeat", "开局热迁移记录", "记录局面访问次数", s.openingHeatEnabled) +
      '<div class="setup-grid" style="margin-top:10px">' +
      '<div><div class="field-label">分析深度</div>' + UI.stepper("setDepth", s.analysisDepth, 1, 10, 1, "层") + "</div>" +
      '<div><div class="field-label">分析时限</div>' + UI.stepper("setTime", s.analysisTimeMs, 200, 30000, 200, "ms") + "</div>" +
      "</div></div></div>" +
      '<div class="panel"><div class="sec"><h3>数据管理</h3>' +
      '<p class="dim">数据先保存在本机浏览器；登录云端账号后，设置、战绩与对局库会自动同步到云端。</p>' +
      '<div class="btn-group" style="margin-top:10px">' +
      '<button class="btn" id="dataExport">' + icon("download") + "<span>导出设置 JSON</span></button>" +
      '<button class="btn" id="dataImportBtn">' + icon("upload") + "<span>导入设置</span></button>" +
      '<button class="btn danger" id="dataClearLib">' + icon("trash") + "<span>清空对局库</span></button>" +
      '<button class="btn danger" id="dataClearAll">' + icon("delete") + "<span>清除全部本地数据</span></button></div>" +
      '<div class="field" id="dataImportBox" hidden style="margin-top:12px">' +
      '<textarea class="textarea" id="dataImportText" placeholder="粘贴导出的设置 JSON"></textarea>' +
      '<div class="btn-group" style="margin-top:8px"><button class="btn primary" id="dataImportGo">确认导入</button></div></div>' +
      "</div></div>" +
      '<div class="panel"><div class="sec"><h3>关于</h3>' +
      UI.kv("项目", "ykx-chess") +
      UI.kv("引擎模式", EC.mode === "worker" ? "Web Worker" : "主线程（兜底）") +
      '<p class="dim">素材授权见仓库 ATTRIBUTIONS.md；代码采用 MIT 许可证。</p>' +
      '<p><a href="terms.html" target="_blank" rel="noopener">用户协议</a> · <a href="privacy.html" target="_blank" rel="noopener">隐私协议</a></p>' +
      "</div></div>";
    hydrate();
    var onlineToggle = el("setShowOnline");
    if (onlineToggle) {
      onlineToggle.addEventListener("change", function () {
        localStorage.setItem("ykx-chess.showOnline", onlineToggle.checked ? "1" : "0");
        if (window.Cloud && Cloud.loggedIn) {
          Cloud.api("/api/me/online-visibility", "POST", { show: onlineToggle.checked })
            .then(function (r) { UI.toast(r.ok ? "在线状态设置已保存" : "保存失败"); });
        } else {
          UI.toast("登录云端账号后生效");
        }
      });
    }
    bindSettings();
  }

  function bindSettings() {
    function toggle(id, key, after) {
      var node = el(id);
      if (!node) { return; }
      node.addEventListener("change", function () {
        Store.setSetting(key, node.checked);
        if (after) { after(); }
      });
    }
    toggle("setDark", "darkMode");
    toggle("setMotion", "animationsEnabled");
    toggle("setLegal", "showLegalMoves");
    toggle("setCoords", "showCoords");
    toggle("setThinking", "showThinkingBar");
    el("setAllowZoom").addEventListener("change", function () {
      localStorage.setItem("ykx-chess.allowZoom", this.checked ? "1" : "0");
      location.reload();
    });
    toggle("setSound", "soundEnabled", function () { beep(660, 90); });
    toggle("setFlip", "boardFlip");
    toggle("setHeat", "openingHeatEnabled");

    UI.qsa("[data-chip]", el("settingsBody")).forEach(function (chip) {
      chip.addEventListener("click", function () {
        var name = chip.getAttribute("data-chip");
        var value = chip.getAttribute("data-value");
        if (name === "lang") { if (window.I18n) { I18n.setLang(value); } return; }
        if (name === "theme") { Store.setSetting("theme", value); }
        if (name === "pieceSet") { Store.setSetting("pieceSet", value); }
        if (name === "avatar") { Store.setSetting("avatarIndex", Number(value), true); }
        renderSettings();
      });
    });

    el("setOpacity").addEventListener("input", function () {
      Store.setSetting("panelOpacity", Number(el("setOpacity").value));
      el("setOpacityVal").textContent = Math.round(Number(el("setOpacity").value) * 100) + "%";
    });
    el("setFont").addEventListener("input", function () {
      Store.setSetting("fontScale", Number(el("setFont").value));
      el("setFontVal").textContent = Math.round(Number(el("setFont").value) * 100) + "%";
    });
    UI.qsa("[data-stepper]", el("settingsBody")).forEach(function (box) {
      var input = box.querySelector("input");
      box.querySelectorAll("[data-st]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var step = Number(input.step) || 1;
          var delta = btn.getAttribute("data-st") === "inc" ? step : -step;
          input.value = Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) + delta));
          input.dispatchEvent(new Event("change"));
        });
      });
    });
    el("setDepth").addEventListener("change", function () {
      Store.setSetting("analysisDepth", Math.max(1, Math.min(10, Number(el("setDepth").value) || 6)), true);
    });
    el("setTime").addEventListener("change", function () {
      Store.setSetting("analysisTimeMs", Math.max(200, Math.min(30000, Number(el("setTime").value) || 2000)), true);
    });

    el("dataExport").addEventListener("click", function () {
      UI.download("ykx-chess-settings.json", Store.exportSettings());
    });
    el("dataImportBtn").addEventListener("click", function () {
      el("dataImportBox").hidden = !el("dataImportBox").hidden;
    });
    el("dataImportGo").addEventListener("click", function () {
      var res = Store.importSettings(el("dataImportText").value);
      if (res.ok) { UI.toast("设置已导入"); renderSettings(); }
      else { UI.toast(res.error || "导入失败"); }
    });
    el("dataClearLib").addEventListener("click", function () {
      UI.confirm("清空对局库？", "所有已存对局将被删除。", "清空", function () {
        Store.clearLibrary();
        UI.toast("对局库已清空");
      }, "danger");
    });
    el("dataClearAll").addEventListener("click", function () {
      UI.confirm("清除全部本地数据？", "账号、战绩与对局库将被删除，设置保留。", "清除", function () {
        Store.clearAll();
        renderAcctChip();
        UI.toast("本地数据已清除");
      }, "danger");
    });
  }

  /* ================= 账号 ================= */

  function cloudStatusText() {
    if (!window.Cloud) { return "本地账号：数据只保存在本机浏览器。"; }
    var cs = Cloud.state;
    if (!Cloud.loggedIn) {
      return cs.available
        ? "云端后端已连接：登录后设置、战绩与对局库会同步到云端。"
        : "本地账号：数据只保存在本机浏览器（当前连不上云端后端）。";
    }
    if (cs.syncing) { return "云端账号 @" + cs.username + " · 同步中…"; }
    if (cs.error) { return "云端账号 @" + cs.username + " · " + cs.error; }
    if (cs.dirty) { return "云端账号 @" + cs.username + " · 有改动待同步"; }
    return "云端账号 @" + cs.username + " · 已同步" +
      (cs.lastSyncAt ? "（" + UI.fmtTime(cs.lastSyncAt) + "）" : "");
  }

  function renderAccount() {
    if (window.Cloud && Cloud.state && Cloud.state.available === false) {
      Cloud.probe(true).then(function () {
        if (S.route === "account") { renderAccount(); }
      });
    }
    /* 云端镜像账号但云端会话已没了（封禁/强制下线后残留）：清掉，回到登录表单 */
    var cur = Store.currentUser();
    if (cur && cur.pass === "cloud" && window.Cloud && !Cloud.token) {
      Store.logout();
      renderAcctChip();
    }
    var user = Store.currentUser();
    var body = el("accountBody");
    if (user) {
      var st = user.stats || { games: 0, wins: 0, losses: 0, draws: 0 };
      var winRate = st.games ? Math.round((st.wins + st.draws * 0.5) / st.games * 100) : 0;
      body.innerHTML =
        '<div class="panel"><div class="row">' +
        '<span class="avatar" style="width:44px;height:44px"><img src="' + esc(Store.avatarSrc(user.avatarIndex)) + '" alt="" /></span>' +
        "<div><h3>" + esc(user.nickname) +
        badgeHtml(user.role, user.member) +
        '</h3><p class="dim">@' + esc(user.username) +
        (window.Cloud && Cloud.state && Cloud.state.uid ? " · UID " + Cloud.state.uid : "") +
        " · 注册于 " + esc(UI.fmtTime(user.createdAt)) + "</p></div></div>" +
        '<div class="stat-row">' +
        '<div class="stat-card"><div class="k">ELO</div><div class="v">' + user.elo + '</div><div class="d">与 AI 对局结算</div></div>' +
        '<div class="stat-card"><div class="k">总局数</div><div class="v">' + st.games + '</div><div class="d">胜 ' + st.wins + " · 负 " + st.losses + " · 和 " + st.draws + "</div></div>" +
        '<div class="stat-card"><div class="k">得分率</div><div class="v">' + winRate + '%</div><div class="d">胜 + 半和</div></div>' +
        "</div>" +
        '<p class="dim" id="cloudStatus" style="margin-top:12px">' + esc(cloudStatusText()) + "</p>" +
        '<p style="margin-top:10px"><button class="btn" id="enablePushBtn">开启推送通知</button></p>' +
        '<div class="btn-group" style="margin-top:10px">' +
        '<button class="btn primary" id="acctPlay">' + icon("swords") + "<span>开始对局</span></button>" +
        (window.Cloud && Cloud.loggedIn
          ? '<button class="btn" id="acctSync">' + icon("refresh-cw") + "<span>立即同步</span></button>"
          : "") +
        '<button class="btn" id="acctLogout">' + icon("log-out") + "<span>退出登录</span></button></div>" +
        (window.Cloud && Cloud.loggedIn
          ? '<div class="acct-grid"><div class="acct-card" id="memberBox"><p class="dim">会员状态加载中…</p></div>' +
            '<div class="acct-card" id="titleBox"></div>' +
            '<div class="acct-card" id="nnueBox"></div>' +
            '<div class="acct-card" id="creditBox"><p class="dim">信誉分加载中…</p></div>' +
            '<div class="acct-card"><div class="field-label">修改密码</div>' +
            '<div class="field"><input class="input" id="oldPass" type="password" placeholder="原密码" autocomplete="current-password" /></div>' +
            '<div class="field"><input class="input" id="newPass" type="password" placeholder="新密码（至少 6 位）" autocomplete="new-password" /></div>' +
            '<button class="btn" id="changePassBtn">修改密码</button></div></div>'
          : "") +
        "</div>";
      hydrate();
      el("acctPlay").addEventListener("click", function () { go("game"); });
      if (el("acctSync")) {
        el("acctSync").addEventListener("click", function () {
          Cloud.pushNow().then(function (ok) {
            UI.toast(ok ? "已同步到云端" : "同步失败，联网后会自动重试");
            if (el("cloudStatus")) { el("cloudStatus").textContent = cloudStatusText(); }
          });
        });
      }
      if (el("changePassBtn")) {
        el("changePassBtn").addEventListener("click", function () {
          onlineApi("/api/auth/change-password", "POST", {
            oldPassword: el("oldPass").value,
            newPassword: el("newPass").value
          }).then(function (data) {
            if (data.ok) {
              Cloud.setToken(data.token);
              el("oldPass").value = "";
              el("newPass").value = "";
              UI.toast("密码已修改，其他设备已下线");
            } else {
              UI.toast(data.error || "修改失败");
            }
          }).catch(function () { UI.toast("连不上服务器"); });
        });
        renderTitleBox();
        refreshNnueQuota().then(function (q) {
          var box = el("nnueBox");
          if (box && q) {
            box.innerHTML = '<div class="field-label">NNUE 评估</div><p class="dim">' +
              esc(nnueQuotaText(q)) + "</p>";
          }
        });
        onlineApi("/api/me/credit", "GET").then(function (data) {
          var box = el("creditBox");
          if (!box || !data.ok) { return; }
          var logHtml = (data.log || []).slice(0, 5).map(function (l) {
            return '<p class="dim" style="margin:2px 0">' +
              (l.delta > 0 ? "+" : "") + l.delta + " · " + esc(l.reason) + " · " +
              esc(new Date(l.createdAt).toLocaleDateString()) + "</p>";
          }).join("");
          box.innerHTML = '<div class="field-label">信誉分</div>' +
            '<p><strong style="font-size:22px">' + data.credit + '</strong> <span class="dim">/ 100</span></p>' +
            '<p class="dim">违规留言、被举报属实、异常对局或异常账号会扣信誉分；' +
            '低于 80 警告，低于 60 / 40 / 20 分别封禁 1 / 7 / 30 天，清零永久封禁，重大违规直接永久封禁。' +
            '无违规每天恢复 1 分。</p>' + logHtml +
            '<p class="dim" style="margin-top:6px">申诉联系：' +
            '<a href="https://www.reddit.com/user/MotionLab-Physics" target="_blank" rel="noopener">Reddit u/MotionLab-Physics</a> · ' +
            '<a href="https://github.com/xieyuke2026-cpu/ykxchess" target="_blank" rel="noopener">GitHub 仓库</a> · ' +
            '<a href="mailto:ykxstudio@muse.ai">ykxstudio@muse.ai</a></p>';
        }).catch(function () { /* ignore */ });
        onlineApi("/api/leaderboard", "GET").then(function (data) {
          var box = el("memberBox");
          if (!box || !data.ok || !data.me) { return; }
          var me = data.me;
          var html = '<div class="field-label">联机与会员</div><p class="dim">联机 ELO ' + me.elo +
            (me.rank ? " · 全服第 " + me.rank + " 名 / 共 " + me.totalRanked + " 人" : " · 未上榜") +
            " · 已下 " + me.games + " 局</p>";
          if (me.member) {
            html += '<p><span class="badge gold">会员</span> <span class="dim">' +
              (me.memberUntil ? "有效期至 " + new Date(me.memberUntil).toLocaleDateString() : "永久会员") +
              ' · 每日建房上限 50、好友上限 100、私信不限</span></p>';
          } else if (me.application === "pending") {
            html += '<p class="dim">会员申请已提交，等待开发者审批。</p>';
          } else {
            html += '<button class="btn" id="applyMemberBtn">申请会员</button>' +
              '<p class="dim" style="margin-top:6px">条件：联机满 5 局且 ELO 排名全服前 5%，开发者审批后开通。会员每日建房 50 个、聊天 200 条/局。</p>';
          }
          box.innerHTML = html;
          if (el("applyMemberBtn")) {
            el("applyMemberBtn").addEventListener("click", function () {
              onlineApi("/api/member/apply", "POST", {}).then(function (res) {
                UI.toast(res.ok ? "申请已提交，等待开发者审批" : (res.error || "申请失败"));
                if (res.ok) { renderAccount(); }
              }).catch(function () { UI.toast("连不上服务器"); });
            });
          }
        }).catch(function () { /* ignore */ });
      }
      el("acctLogout").addEventListener("click", function () {
        var finish = function () {
          Store.logout();
          renderAccount();
          renderAcctChip();
          UI.toast("已退出登录");
        };
        if (window.Cloud && Cloud.loggedIn) { Cloud.logout().then(finish); }
        else { finish(); }
      });
      return;
    }
    body.innerHTML =
      '<div class="panel">' +
      '<div class="seg" style="margin-bottom:14px">' +
      '<button id="authTabLogin" class="active">登录</button>' +
      '<button id="authTabRegister">注册</button></div>' +
      '<div id="authMsg"></div>' +
      '<div class="field"><div class="field-label">用户名</div>' +
      '<input class="input" id="authUser" autocomplete="username" placeholder="2–16 个字符" /></div>' +
      '<div class="field" id="authNickField" hidden><div class="field-label">昵称（可选）</div>' +
      '<input class="input" id="authNick" placeholder="显示名" /></div>' +
      '<div class="field"><div class="field-label">密码</div>' +
      '<input class="input" id="authPass" type="password" autocomplete="current-password" placeholder="至少 4 位" /></div>' +
      '<div class="field" id="authConfirmField" hidden><div class="field-label">确认密码</div>' +
      '<input class="input" id="authConfirm" type="password" autocomplete="new-password" /></div>' +
      '<div class="field" id="authInviteField" hidden><div class="field-label">邀请人 UID（可选）</div>' +
      '<input class="input" id="authInvite" inputmode="numeric" maxlength="6" placeholder="6 位 UID" /></div>' +
      '<div id="authConsentField" hidden><label><input type="checkbox" id="authConsent" /> 同意' +
      ' <a href="terms.html" target="_blank" rel="noopener">用户协议</a> 与' +
      ' <a href="privacy.html" target="_blank" rel="noopener">隐私协议</a></label></div>' +
      '<button class="btn primary block lg" id="authSubmit">登录</button>' +
      '<p class="dim" id="authNote" style="margin-top:10px">正在检测云端后端…</p>' +
      "</div>";
    hydrate();
    var mode = "login";
    function setMode(next) {
      mode = next;
      el("authTabLogin").classList.toggle("active", mode === "login");
      el("authTabRegister").classList.toggle("active", mode === "register");
      el("authNickField").hidden = mode !== "register";
      el("authConfirmField").hidden = mode !== "register";
      el("authInviteField").hidden = mode !== "register";
      el("authConsentField").hidden = mode !== "register";
      el("authSubmit").textContent = mode === "login" ? "登录" : "注册并登录";
      el("authMsg").innerHTML = "";
    }
    el("authTabLogin").addEventListener("click", function () { setMode("login"); });
    el("authTabRegister").addEventListener("click", function () { setMode("register"); });
    if (window.Cloud) {
      Cloud.probe().then(function (available) {
        if (!el("authNote")) { return; }
        el("authNote").textContent = available
          ? "云端账号：注册后设置、战绩与对局库会同步到云端，换设备登录即可恢复。密码至少 6 位，忘记密码无法找回，请记牢。"
          : "当前连不上云端后端，将使用本地账号：数据只保存在本机浏览器，换设备或清缓存后账号不存在。";
        if (available) { el("authPass").placeholder = "至少 6 位"; }
      });
    }
    function submit() {
      if (mode === "register" && !el("authConsent").checked) {
        el("authMsg").innerHTML = '<div class="form-msg err">请先同意用户协议与隐私协议</div>';
        return;
      }
      var username = el("authUser").value;
      var password = el("authPass").value;
      var confirm = el("authConfirm").value;
      var nickname = el("authNick").value;
      var btn = el("authSubmit");
      btn.disabled = true;
      var btnText = btn.textContent;
      btn.textContent = mode === "login" ? "登录中…" : "注册中…";
      var finish = function (res) {
        btn.disabled = false;
        btn.textContent = btnText;
        if (!res.ok) {
          el("authMsg").innerHTML = '<div class="form-msg err">' + esc(res.error) + "</div>";
          return;
        }
        UI.toast(mode === "login" ? "欢迎回来，" + res.user.nickname : "注册成功，" + res.user.nickname);
        if (window.Cloud && Cloud.enablePush) { Cloud.enablePush(); }
        renderAccount();
        renderAcctChip();
      };
      var local = function () {
        return mode === "login"
          ? Store.login(username, password)
          : Store.register(username, password, confirm, nickname);
      };
      if (window.Cloud) {
        Cloud.probe().then(function (available) {
          if (!available) { finish(local()); return; }
          var pending = mode === "login"
            ? Cloud.login(username, password)
            : Cloud.register(username, password, confirm, nickname, el("authInvite") ? el("authInvite").value.trim() : "");
          pending.then(finish);
        });
      } else {
        finish(local());
      }
    }
    el("authSubmit").addEventListener("click", submit);
    ["authUser", "authPass", "authConfirm"].forEach(function (id) {
      el(id).addEventListener("keydown", function (e) {
        if (e.key === "Enter") { submit(); }
      });
    });
  }

  /* ================= 初始化 ================= */

  /* ---------------- 通知中心 ---------------- */
  var notifState = { list: [], unread: 0, seenIds: {} };

  function refreshNotifications(announce) {
    if (!window.Cloud || !Cloud.token) { return Promise.resolve(); }
    return Cloud.api("/api/notifications").then(function (data) {
      if (data && data._status === 401) { Cloud.pullNow(); return; }
      if (!data || !data.ok) { return; }
      var fresh = data.notifications.filter(function (n) {
        return !n.read && !notifState.seenIds[n.id];
      });
      data.notifications.forEach(function (n) { notifState.seenIds[n.id] = true; });
      notifState.list = data.notifications;
      notifState.unread = data.unread;
      var dot = el("notifDot");
      if (dot) { dot.hidden = data.unread === 0; }
      if (announce && fresh.length) {
        UI.toast(fresh[0].title + (fresh[0].body ? "：" + fresh[0].body : ""));
      }
    }).catch(function () { /* 静默 */ });
  }

  function toggleNotifPanel() {
    var old = document.querySelector(".notif-panel");
    if (old) { old.remove(); return; }
    var panel = document.createElement("div");
    panel.className = "notif-panel";
    var items = notifState.list.map(function (n) {
      var time = new Date(n.createdAt).toLocaleString("zh-CN", { hour12: false });
      return '<div class="notif-item' + (n.read ? "" : " unread") + '">' +
        '<div class="t">' + esc(n.title) + "</div>" +
        (n.body ? '<div class="b">' + esc(n.body) + "</div>" : "") +
        '<div class="time">' + time + "</div></div>";
    }).join("");
    panel.innerHTML = "<h3>通知</h3>" +
      (items || '<div class="notif-empty">暂无通知</div>');
    document.body.appendChild(panel);
    if (notifState.unread > 0 && window.Cloud && Cloud.token) {
      Cloud.api("/api/notifications/read", "POST", {}).then(function () {
        notifState.unread = 0;
        notifState.list.forEach(function (n) { n.read = true; });
        var dot = el("notifDot");
        if (dot) { dot.hidden = true; }
      }).catch(function () { /* ignore */ });
    }
    setTimeout(function () {
      document.addEventListener("click", function close(e) {
        if (!panel.contains(e.target) && e.target.id !== "notifBtn" &&
            !el("notifBtn").contains(e.target)) {
          panel.remove();
          document.removeEventListener("click", close);
        }
      });
    }, 0);
  }

  function initNotifications() {
    var btn = el("notifBtn");
    if (btn) {
      btn.addEventListener("click", function () {
        refreshNotifications(false).then(toggleNotifPanel);
      });
    }
    refreshNotifications(true);
    setInterval(function () {
      if (!document.hidden) { refreshNotifications(true); }
    }, 20000);
  }

  function init() {
    Store.applyTheme();
    if (window.Cloud) {
      var lastPulledAt = null;
      var lastExpiredAt = null;
      var APP_VERSION = window.__APP_VERSION;
      var updateNotified = false;
      var maintenanceDismissed = false;
      Cloud.onChange(function (state) {
        var newer = state && state.appVersion && (function () {
          var a = String(state.appVersion).split(".").map(Number);
          var b = APP_VERSION.split(".").map(Number);
          for (var i = 0; i < 3; i++) {
            if ((a[i] || 0) !== (b[i] || 0)) { return (a[i] || 0) > (b[i] || 0); }
          }
          return false;
        })();
        if (newer && !updateNotified && !(state && state.maintenance)) {
          updateNotified = true;
          try {
            if (sessionStorage.getItem("ykx-reloaded-for") === state.appVersion) { return; }
            sessionStorage.setItem("ykx-reloaded-for", state.appVersion);
          } catch (e) { /* ignore */ }
          var inGame = S.route === "game" && S.game && !S.game.result;
          if (inGame) {
            UI.toast("新版本 v" + state.appVersion + " 已发布，本局结束后刷新页面更新");
          } else {
            UI.toast("发现新版本 v" + state.appVersion + "，正在自动刷新…");
            setTimeout(function () { location.reload(); }, 1200);
          }
        }
        var banner = document.getElementById("maintenanceBanner");
        var maintUser = Store.currentUser();
        var maintExempt = Boolean(Cloud.loggedIn && maintUser && maintUser.role === "developer");
        var overlay = document.getElementById("maintenanceOverlay");
        if (state && state.maintenance && !maintExempt && !maintenanceDismissed) {
          if (!overlay) {
            overlay = document.createElement("div");
            overlay.id = "maintenanceOverlay";
            overlay.className = "maintenance-overlay";
            overlay.innerHTML = '<div class="maintenance-card"><div class="maintenance-icon">♞</div>' +
              "<h2>站点维护中</h2><p class=\"maintenance-msg\"></p>" +
              '<p class="maintenance-sub">联机与账号功能暂时不可用，页面会自动检测恢复。</p>' +
              '<button type="button" class="btn primary" id="maintenanceLoginBtn">去登录（开发者豁免）</button></div>';
            document.body.appendChild(overlay);
            document.getElementById("maintenanceLoginBtn").addEventListener("click", function () {
              maintenanceDismissed = true;
              overlay.remove();
              go("account");
            });
          }
          overlay.querySelector(".maintenance-msg").textContent =
            (state.maintenanceMessage || "正在维护，请稍后再来。") +
            (state.maintenanceSchedule ? "（预计 " + new Date(state.maintenanceSchedule.end).toLocaleString() + " 恢复）" : "");
        } else if (overlay) {
          overlay.remove();
        }
        if (!(state && state.maintenance)) { maintenanceDismissed = false; }
        if (state && state.maintenance) {
          if (!banner) {
            banner = document.createElement("div");
            banner.id = "maintenanceBanner";
            banner.className = "maintenance-banner";
            document.body.appendChild(banner);
          }
          banner.textContent = "站点维护中，联机与账号功能暂时不可用（人机对战可正常游玩）" +
            (state.maintenanceMessage ? "：" + state.maintenanceMessage : "") +
            (state.maintenanceSchedule
              ? "（预计 " + new Date(state.maintenanceSchedule.end).toLocaleString() + " 恢复）" : "");
        } else if (state && state.maintenanceSchedule && state.maintenanceSchedule.start > Date.now()) {
          if (!banner) {
            banner = document.createElement("div");
            banner.id = "maintenanceBanner";
            banner.className = "maintenance-banner";
            document.body.appendChild(banner);
          }
          banner.textContent = "维护预告：" + new Date(state.maintenanceSchedule.start).toLocaleString() +
            " 至 " + new Date(state.maintenanceSchedule.end).toLocaleString() +
            " 站点维护" + (state.maintenanceSchedule.message ? "（" + state.maintenanceSchedule.message + "）" : "");
        } else if (banner) {
          banner.remove();
          UI.toast("维护已结束，功能恢复");
          renderAcctChip();
          if (S.route === "account") { renderAccount(); }
          if (S.route === "online") { renderOnline(); }
        }
        if (el("cloudStatus")) { el("cloudStatus").textContent = cloudStatusText(); }
        /* 会话失效（封禁/强制下线/过期）：清本地登录态并明确提示 */
        if (state && state.sessionExpiredAt && state.sessionExpiredAt !== lastExpiredAt) {
          lastExpiredAt = state.sessionExpiredAt;
          Store.logout();
          renderAcctChip();
          if (S.route === "account") { renderAccount(); }
          if (S.route === "online") { renderOnline(); }
          if (S.route === "home") { renderHome(); }
          UI.confirm("登录已失效",
            "你的账号已被强制下线或封禁，本地登录状态已清除。重新登录即可恢复（封禁账号登录时会显示原因）。" +
            "申诉联系：Reddit u/MotionLab-Physics、GitHub 仓库 xieyuke2026-cpu/ykxchess、邮箱 ykxstudio@muse.ai。",
            "去登录", function () { go("account"); });
        }
        /* 自动同步拉到了其他设备的更新：刷新当前页（不动进行中的对局） */
        if (state && state.pulledAt && state.pulledAt !== lastPulledAt) {
          lastPulledAt = state.pulledAt;
          renderAcctChip();
          if (S.route === "home") { renderHome(); }
          if (S.route === "account") { renderAccount(); }
          if (S.route === "settings") { renderSettings(); }
          if (S.route === "game" && S.game) { renderStatusBar(); renderTabs(); }
          UI.toast("已同步云端最新数据");
        }
      });
    }
    el("menuBtn").addEventListener("click", function () { openMenu(true); });
    el("menuClose").addEventListener("click", function () { openMenu(false); });
    el("menuOverlay").addEventListener("click", function () { openMenu(false); });
    el("settingsBtn").addEventListener("click", function () { go("settings"); });
    initNotifications();
    el("modalClose").addEventListener("click", function () { UI.closeModal(); });
    el("modalMask").addEventListener("click", function () { UI.closeModal(); });
    document.addEventListener("click", function (e) {
      var node = e.target.closest ? e.target.closest("[data-route]") : null;
      if (node) { go(node.getAttribute("data-route")); }
    });
    UI.qsa("#gameTabs .tab").forEach(function (tab) {
      tab.addEventListener("click", function () {
        UI.qsa("#gameTabs .tab").forEach(function (t) { t.classList.toggle("active", t === tab); });
        UI.qsa(".tab-body").forEach(function (body) {
          body.classList.toggle("active", body.id === "tab-" + tab.getAttribute("data-tab"));
        });
      });
    });
    UI.mountBoard(el("board"), {
      onSquareClick: onSquare,
      onDragStart: function (r, c) {
        var g = S.game;
        if (!g || !isHumanTurn(g)) { return; }
        g.selected = { r: r, c: c };
        g.targets = legalFrom(g, r, c).map(function (m) { return { r: m.mv.r, c: m.mv.c }; });
        UI.setDragging(el("board"), true);
        renderBoardOnly();
      },
      onDragEnd: function () { UI.setDragging(el("board"), false); },
      onDrop: function (r, c) {
        UI.setDragging(el("board"), false);
        onSquare(r, c);
      }
    });
    go("home");
  }

  window.addEventListener("beforeunload", function () {
    var g = S.game;
    if (g && g.mode === "online" && g.isMatchmaking && g.roomStatus === "waiting" &&
        !g.spectator && window.Cloud && Cloud.token) {
      try {
        fetch(Cloud.apiBase + "/api/rooms/" + g.roomCode + "/cancel", {
          method: "POST",
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + Cloud.token
          },
          body: "{}"
        });
      } catch (e) { /* ignore */ }
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
