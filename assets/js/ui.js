/* ==========================================================================
   UI：通用渲染与交互工具层
   - 图标占位注入（Lucide 内联 SVG）
   - 棋盘生成与绘制（等比棋子 SVG、坐标、高亮、提示、合法落点）
   - 弹层 / 底部克制提示条（toast）
   - 轻量 Markdown 渲染（AI 算法说明、结果说明）
   ========================================================================== */
(function () {
  "use strict";

  var ICONS = window.ICONS || {};

  /* ---------------- 基础 ---------------- */

  function el(id) { return document.getElementById(id); }

  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function icon(name, extra) {
    return '<span class="ico ' + esc(extra || "") + '" data-icon="' + esc(name) + '"></span>';
  }

  /** 把 [data-icon] 占位替换为内联 SVG（幂等） */
  function hydrate(root) {
    qsa("[data-icon]", root).forEach(function (node) {
      if (node.getAttribute("data-icon-done") === "1") { return; }
      var svg = ICONS[node.getAttribute("data-icon")];
      if (svg) {
        node.innerHTML = svg;
        node.setAttribute("data-icon-done", "1");
      }
    });
  }

  /* ---------------- 底部克制提示条 ---------------- */

  var toastTimer = null;
  function toast(msg, ms) {
    var t = el("toast");
    if (!t) { return; }
    t.textContent = String(msg);
    t.hidden = false;
    t.classList.add("show");
    if (toastTimer) { clearTimeout(toastTimer); }
    toastTimer = setTimeout(function () {
      t.classList.remove("show");
      toastTimer = setTimeout(function () { t.hidden = true; }, 220);
    }, ms || 2000);
  }

  /* ---------------- 弹层 ---------------- */

  var modalCtx = { onClose: null, prevFocus: null };

  function openModal(cfg) {
    var root = el("modalRoot");
    if (!root) { return; }
    el("modalTitle").textContent = cfg.title || "";
    el("modalBody").innerHTML = cfg.body || "";
    var actions = el("modalActions");
    actions.innerHTML = "";
    (cfg.actions || []).forEach(function (a) {
      var b = document.createElement("button");
      b.className = "btn " + (a.cls || "");
      b.innerHTML = (a.icon ? icon(a.icon) + " " : "") + esc(a.label);
      b.addEventListener("click", function () {
        if (a.keepOpen !== true) { closeModal(); }
        if (typeof a.onClick === "function") { a.onClick(); }
      });
      actions.appendChild(b);
    });
    el("modalClose").hidden = cfg.dismissible === false;
    modalCtx.dismissible = cfg.dismissible !== false;
    modalCtx.onClose = cfg.onClose || null;
    modalCtx.prevFocus = document.activeElement;
    root.hidden = false;
    hydrate(root);
    if (typeof cfg.onMount === "function") { cfg.onMount(el("modalBody")); }
    var firstBtn = actions.querySelector(".btn.primary") || actions.querySelector(".btn") || el("modalClose");
    if (firstBtn) { firstBtn.focus(); }
  }

  function closeModal() {
    var root = el("modalRoot");
    if (!root) { return; }
    if (root.hidden) { return; }
    root.hidden = true;
    var cb = modalCtx.onClose;
    modalCtx.onClose = null;
    if (modalCtx.prevFocus && modalCtx.prevFocus.focus) { modalCtx.prevFocus.focus(); }
    modalCtx.prevFocus = null;
    if (typeof cb === "function") { cb(); }
  }

  if (document.addEventListener) { document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && el("modalRoot") && !el("modalRoot").hidden && modalCtx.dismissible !== false) { closeModal(); }
  }); }

  function confirm(title, text, okLabel, onOk, cls) {
    openModal({
      title: title,
      body: '<p class="modal-text">' + esc(text) + "</p>",
      actions: [
        { label: "取消", cls: "ghost" },
        { label: okLabel || "确认", cls: cls || "primary", onClick: onOk }
      ]
    });
  }

  /* ---------------- 无障碍播报 ---------------- */

  var PIECE_NAMES = {
    zh: { K: "王", Q: "后", R: "车", B: "象", N: "马", P: "兵" },
    en: { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight", P: "pawn" }
  };
  function a11yLang() { return (window.I18n && window.I18n.lang === "en") ? "en" : "zh"; }
  function squareName(r, c) { return "abcdefgh".charAt(c) + (8 - r); }
  function squareLabel(r, c, code, extra) {
    var en = a11yLang() === "en";
    var label = squareName(r, c);
    if (code) {
      var side = code.charAt(0) === "w" ? (en ? "White " : "白") : (en ? "Black " : "黑");
      label += en ? ", " + side + PIECE_NAMES.en[code.charAt(1)]
                  : "，" + side + PIECE_NAMES.zh[code.charAt(1)];
    } else {
      label += en ? ", empty" : "，空格";
    }
    if (extra) { label += en ? ", " + extra : "，" + extra; }
    return label;
  }
  function announce(msg) {
    if (!msg) { return; }
    var live = el("a11yLive");
    if (!live) {
      live = document.createElement("div");
      live.id = "a11yLive";
      live.className = "sr-only";
      live.setAttribute("role", "status");
      live.setAttribute("aria-live", "polite");
      live.setAttribute("aria-atomic", "true");
      document.body.appendChild(live);
    }
    live.textContent = "";
    setTimeout(function () { live.textContent = String(msg); }, 30);
  }

  /* ---------------- 棋盘 ---------------- */

  var boardCtx = null;

  /**
   * 绑定棋盘容器事件（区域代理，只绑一次）
   * handlers: { onSquareClick(r,c), onDragStart(r,c), onDrop(r,c) }
   */
  function mountBoard(container, handlers) {
    boardCtx = { handlers: handlers || {} };
    container.addEventListener("click", function (e) {
      var sq = e.target.closest ? e.target.closest(".sq") : null;
      if (!sq || !boardCtx) { return; }
      var fn = boardCtx.handlers.onSquareClick;
      if (fn) { fn(Number(sq.getAttribute("data-r")), Number(sq.getAttribute("data-c"))); }
    });
    container.addEventListener("dragstart", function (e) {
      var sq = e.target.closest ? e.target.closest(".sq") : null;
      if (!sq || sq.getAttribute("draggable") !== "true") { return; }
      var r = Number(sq.getAttribute("data-r")), c = Number(sq.getAttribute("data-c"));
      try {
        e.dataTransfer.setData("text/plain", r + "," + c);
        e.dataTransfer.effectAllowed = "move";
      } catch (err) { /* 忽略 */ }
      if (boardCtx && boardCtx.handlers.onDragStart) { boardCtx.handlers.onDragStart(r, c); }
    });
    container.addEventListener("dragover", function (e) {
      if (container.getAttribute("data-dragging") === "1") { e.preventDefault(); }
    });
    container.addEventListener("dragend", function () {
      container.removeAttribute("data-dragging");
      if (boardCtx && boardCtx.handlers.onDragEnd) { boardCtx.handlers.onDragEnd(); }
    });
    container.addEventListener("drop", function (e) {
      var sq = e.target.closest ? e.target.closest(".sq") : null;
      container.removeAttribute("data-dragging");
      if (!sq || !boardCtx) { return; }
      e.preventDefault();
      var fn = boardCtx.handlers.onDrop;
      if (fn) { fn(Number(sq.getAttribute("data-r")), Number(sq.getAttribute("data-c"))); }
    });
  }

  function setDragging(container, on) {
    if (!container) { return; }
    if (on) { container.setAttribute("data-dragging", "1"); }
    else { container.removeAttribute("data-dragging"); }
  }

  /**
   * 绘制棋盘
   * o = { board, pieceSet, flip, selected:{r,c}, targets:[{r,c}], last:{fr,fc,tr,tc},
   *       hintFrom, hintTo, check:{r,c}, dragFrom, draggable }
   */
  function buildSquares(container) {
    // 格子与棋子 img 只建一次，之后增量更新，避免每次重绘整盘闪烁
    var cells = [];
    container.innerHTML = "";
    for (var i = 0; i < 64; i++) {
      var sq = document.createElement("div");
      sq.className = "sq";
      var img = document.createElement("img");
      img.className = "piece";
      img.alt = "";
      img.draggable = false;
      img.style.display = "none";
      var ovl = document.createElement("div");
      ovl.className = "ovl";
      var dot = document.createElement("div");
      dot.className = "dot";
      dot.style.display = "none";
      var ring = document.createElement("div");
      ring.className = "ring";
      ring.style.display = "none";
      var badge = document.createElement("span");
      badge.className = "cb-badge";
      badge.setAttribute("aria-hidden", "true");
      badge.style.display = "none";
      sq.setAttribute("role", "gridcell");
      sq.appendChild(img);
      sq.appendChild(badge);
      sq.appendChild(ovl);
      sq.appendChild(dot);
      sq.appendChild(ring);
      container.appendChild(sq);
      cells.push({ sq: sq, img: img, dot: dot, ring: ring, badge: badge, cls: "", code: null, src: "", label: "" });
    }
    container._ykxCells = cells;
    return cells;
  }

  function paintBoard(container, o) {
    if (!container) { return; }
    o = o || {};
    var board = o.board;
    var flip = !!o.flip;
    var set = o.pieceSet || "chessnut";
    var cells = container._ykxCells;
    if (!cells || cells.length !== 64 || cells[0].sq.parentNode !== container) {
      cells = buildSquares(container);
    }
    var a11y = o.a11y || {};
    container.setAttribute("role", "grid");
    container.setAttribute("aria-label", a11yLang() === "en" ? "Chess board" : "国际象棋棋盘");
    var targetSet = {};
    (o.targets || []).forEach(function (t) {
      if (t) { targetSet[t.r + "," + t.c] = true; }
    });
    var idx = 0;
    for (var dr = 0; dr < 8; dr++) {
      for (var dc = 0; dc < 8; dc++, idx++) {
        var r = flip ? 7 - dr : dr;
        var c = flip ? 7 - dc : dc;
        var cell = cells[idx];
        var raw = (board && board[r]) ? (board[r][c] || "") : "";
        // 引擎棋盘用单字母（K/q），素材文件用 wK/bQ：统一成素材命名
        var code = raw.length === 1
          ? ((raw === raw.toUpperCase() ? "w" : "b") + raw.toUpperCase())
          : raw;
        var isTarget = !!targetSet[r + "," + c];
        var cls = ["sq", ((r + c) % 2 === 0) ? "light" : "dark"];
        if (o.selected && o.selected.r === r && o.selected.c === c) { cls.push("sel"); }
        if (o.last && ((o.last.fr === r && o.last.fc === c) || (o.last.tr === r && o.last.tc === c))) { cls.push("last"); }
        if (o.hintFrom && o.hintFrom.r === r && o.hintFrom.c === c) { cls.push("hint-from"); }
        if (o.hintTo && o.hintTo.r === r && o.hintTo.c === c) { cls.push("hint-to"); }
        if (o.check && o.check.r === r && o.check.c === c) { cls.push("check"); }
        if (o.dragFrom && o.dragFrom.r === r && o.dragFrom.c === c) { cls.push("drag-src"); }
        if (isTarget) { cls.push("target"); }
        if (isTarget && code) { cls.push("capture"); }
        var isFocus = !!(o.focusSq && o.focusSq.r === r && o.focusSq.c === c);
        if (isFocus && a11y.keyboard) { cls.push("kb-focus"); }
        var clsStr = cls.join(" ");
        if (cell.cls !== clsStr) { cell.sq.className = clsStr; cell.cls = clsStr; }
        if (cell.sq.getAttribute("data-r") !== String(r)) { cell.sq.setAttribute("data-r", r); }
        if (cell.sq.getAttribute("data-c") !== String(c)) { cell.sq.setAttribute("data-c", c); }
        var drag = !!(code && o.draggable);
        if (cell.drag !== drag) {
          if (drag) { cell.sq.setAttribute("draggable", "true"); }
          else { cell.sq.removeAttribute("draggable"); }
          cell.drag = drag;
        }
        if (cell.code !== code || cell.set !== set) {
          cell.code = code;
          cell.set = set;
          if (code) {
            var src = window.Store ? window.Store.pieceSrc(set, code)
              : "assets/pieces/chessnut/" + code + ".svg";
            if (cell.src !== src) { cell.img.src = src; cell.src = src; }
            cell.img.style.display = "";
          } else {
            cell.img.style.display = "none";
          }
        }
        var extra = [];
        var en = a11yLang() === "en";
        if (o.selected && o.selected.r === r && o.selected.c === c) { extra.push(en ? "selected" : "已选中"); }
        if (isTarget) { extra.push(code ? (en ? "can capture" : "可吃子") : (en ? "can move here" : "可落子")); }
        if (o.check && o.check.r === r && o.check.c === c) { extra.push(en ? "in check" : "被将军"); }
        var label = squareLabel(r, c, code, extra.join(en ? ", " : "，"));
        if (cell.label !== label) { cell.sq.setAttribute("aria-label", label); cell.label = label; }
        cell.sq.setAttribute("aria-selected", String(!!(o.selected && o.selected.r === r && o.selected.c === c)));
        if (a11y.keyboard || a11y.screenReader) {
          cell.sq.setAttribute("tabindex", isFocus ? "0" : "-1");
        } else {
          cell.sq.removeAttribute("tabindex");
        }
        var showBadge = !!(a11y.colorblind && code);
        if (cell.badgeOn !== showBadge || (showBadge && cell.badgeCode !== code)) {
          cell.badgeOn = showBadge; cell.badgeCode = code;
          cell.badge.style.display = showBadge ? "" : "none";
          if (showBadge) {
            cell.badge.textContent = code.charAt(1);
            cell.badge.className = "cb-badge " + (code.charAt(0) === "w" ? "cb-w" : "cb-b");
          }
        }
        var showDot = isTarget && !code;
        if (cell.dotOn !== showDot) { cell.dot.style.display = showDot ? "" : "none"; cell.dotOn = showDot; }
        var showRing = isTarget && !!code;
        if (cell.ringOn !== showRing) { cell.ring.style.display = showRing ? "" : "none"; cell.ringOn = showRing; }
      }
    }
    animateLastMove(container, o, cells, flip);
  }

  function animateLastMove(container, o, cells, flip) {
    if (!o.last) { container._ykxLastKey = null; return; }
    var key = [o.last.fr, o.last.fc, o.last.tr, o.last.tc].join(",");
    if (container._ykxLastKey === key) { return; }
    var first = container._ykxLastKey === undefined;
    container._ykxLastKey = key;
    if (first) { return; }
    var enabled = !(window.Store && Store.settings && Store.settings.animationsEnabled === false);
    if (!enabled || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) { return; }
    var dr = flip ? 7 - o.last.tr : o.last.tr, dc = flip ? 7 - o.last.tc : o.last.tc;
    var cell = cells[dr * 8 + dc];
    if (!cell || !cell.code) { return; }
    var dx = (flip ? o.last.tc - o.last.fc : o.last.fc - o.last.tc) * 100;
    var dy = (flip ? o.last.tr - o.last.fr : o.last.fr - o.last.tr) * 100;
    var img = cell.img;
    img.style.transition = "none";
    img.style.transform = "translate(" + dx + "%," + dy + "%)";
    img.style.zIndex = "3";
    requestAnimationFrame(function () {
      img.style.transition = "transform .22s ease";
      img.style.transform = "translate(0,0)";
      setTimeout(function () { img.style.transition = ""; img.style.transform = ""; img.style.zIndex = ""; }, 260);
    });
  }

  function paintCoords(filesEl, ranksEl, flip) {
    if (filesEl && filesEl._ykxFlip === !!flip && filesEl.innerHTML) { return; }
    if (filesEl) { filesEl._ykxFlip = !!flip; }
    var f = "", rk = "";
    for (var i = 0; i < 8; i++) {
      f += "<span>" + "abcdefgh".charAt(flip ? 7 - i : i) + "</span>";
      rk += "<span>" + (flip ? (i + 1) : (8 - i)) + "</span>";
    }
    if (filesEl) { filesEl.innerHTML = f; }
    if (ranksEl) { ranksEl.innerHTML = rk; }
  }

  /* ---------------- 其他工具 ---------------- */

  function formatClock(sec) {
    if (sec === null || sec === undefined || sec === Infinity) { return "∞"; }
    var s = Math.max(0, Math.ceil(sec));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    return h > 0 ? (h + ":" + p2(m) + ":" + p2(ss)) : (p2(m) + ":" + p2(ss));
  }

  function copyText(text, okMsg) {
    var done = function () { toast(okMsg || "已复制到剪贴板"); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { toast("复制失败，请手动选择复制"); });
      return;
    }
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      done();
    } catch (e) { toast("复制失败，请手动选择复制"); }
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 400);
  }

  function fmtTime(ts) {
    var d = new Date(ts);
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + " " + p2(d.getHours()) + ":" + p2(d.getMinutes());
  }

  /* ---------------- Markdown（轻量渲染，供 AI 算法说明使用） ---------------- */

  function inlineMd(s) {
    var t = esc(s);
    t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    t = t.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, txt, url) {
      return /^(https?:|mailto:|#)/i.test(url)
        ? '<a href="' + url + '" target="_blank" rel="noopener">' + txt + "</a>" : txt;
    });
    return t;
  }

  function renderTable(rows) {
    if (!rows.length) { return ""; }
    var head = rows[0];
    var body = rows.slice(1);
    var html = "<table><thead><tr>";
    head.forEach(function (c) { html += "<th>" + inlineMd(c) + "</th>"; });
    html += "</tr></thead><tbody>";
    body.forEach(function (r) {
      html += "<tr>";
      for (var i = 0; i < head.length; i++) { html += "<td>" + inlineMd(r[i] === undefined ? "" : r[i]) + "</td>"; }
      html += "</tr>";
    });
    return html + "</tbody></table>";
  }

  function splitRow(line) {
    var s = String(line).trim();
    if (s.charAt(0) === "|") { s = s.slice(1); }
    if (s.charAt(s.length - 1) === "|") { s = s.slice(0, -1); }
    return s.split("|").map(function (x) { return x.trim(); });
  }

  function md(src) {
    var lines = String(src === null || src === undefined ? "" : src).replace(/\r\n?/g, "\n").split("\n");
    var out = [];
    var i = 0;
    var list = null, table = null, para = [], quote = [];

    function flushPara() { if (para.length) { out.push("<p>" + inlineMd(para.join(" ")) + "</p>"); para = []; } }
    function flushList() { if (list) { out.push("</" + list + ">"); list = null; } }
    function flushTable() { if (table) { out.push(renderTable(table)); table = null; } }
    function flushQuote() { if (quote.length) { out.push("<blockquote>" + inlineMd(quote.join(" ")) + "</blockquote>"); quote = []; } }
    function flushAll() { flushPara(); flushList(); flushTable(); flushQuote(); }

    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();

      if (/^```/.test(trimmed)) {
        flushAll();
        var code = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) { code.push(lines[i]); i++; }
        i++;
        out.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
        continue;
      }

      if (!trimmed) { flushAll(); i++; continue; }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flushAll(); out.push("<hr />"); i++; continue; }

      var h = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushAll();
        var lv = h[1].length;
        out.push("<h" + lv + ">" + inlineMd(h[2]) + "</h" + lv + ">");
        i++;
        continue;
      }

      if (/^>\s?/.test(trimmed)) { flushPara(); flushList(); flushTable(); quote.push(trimmed.replace(/^>\s?/, "")); i++; continue; }

      if (line.indexOf("|") >= 0 && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        flushAll();
        table = [splitRow(line)];
        i += 2;
        while (i < lines.length && lines[i].indexOf("|") >= 0 && lines[i].trim()) { table.push(splitRow(lines[i])); i++; }
        continue;
      }

      var ul = trimmed.match(/^[-*+]\s+(.*)$/);
      var ol = trimmed.match(/^\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara(); flushTable(); flushQuote();
        var want = ul ? "ul" : "ol";
        if (list !== want) { flushList(); out.push("<" + want + ">"); list = want; }
        var item = ul ? ul[1] : ol[1];
        if (/^\[[ xX]\]\s+/.test(item)) {
          var checked = /^\[[xX]\]/.test(item);
          item = item.replace(/^\[[ xX]\]\s+/, "");
          out.push('<li class="task ' + (checked ? "done" : "") + '">' + inlineMd(item) + "</li>");
        } else {
          out.push("<li>" + inlineMd(item) + "</li>");
        }
        i++;
        continue;
      }

      para.push(trimmed);
      i++;
    }
    flushAll();
    return out.join("\n");
  }

  /* ---------------- 通用片段 ---------------- */

  function panelTitle(text, ico) {
    return '<div class="panel-title">' + (ico ? icon(ico) : "") + "<span>" + esc(text) + "</span></div>";
  }

  function kv(label, value, cls) {
    return '<div class="kv ' + esc(cls || "") + '"><span class="k">' + esc(label) + '</span><span class="v">' + value + "</span></div>";
  }

  function empty(text, ico) {
    return '<div class="empty-note">' + (ico ? icon(ico) : "") + "<span>" + esc(text) + "</span></div>";
  }

  function toggleRow(id, label, sub, checked) {
    return '<label class="row-toggle" for="' + id + '">' +
      '<span class="rt-main"><span class="rt-label">' + esc(label) + '</span>' +
      (sub ? '<span class="rt-sub">' + esc(sub) + "</span>" : "") +
      "</span>" +
      '<span class="switch"><input type="checkbox" id="' + id + '"' + (checked ? " checked" : "") + ' /><span class="slider"></span></span>' +
      "</label>";
  }

  function chipRow(name, items, currentId, opts) {
    var o = opts || {};
    var html = '<div class="chips" data-chip-group="' + esc(name) + '">';
    items.forEach(function (item) {
      var id = item.id === undefined ? String(item.minutes) : item.id;
      html += '<button class="chip' + (String(id) === String(currentId) ? " active" : "") + '" data-chip="' + esc(name) +
        '" data-value="' + esc(id) + '">';
      if (o.avatar) {
        html += '<img class="avatar-sm" src="' + esc(window.Store.avatarSrc(Number(item.cp !== undefined ? item.cp : id))) + '" alt="" />';
      } else if (o.piece) {
        html += '<img class="swatch-img" src="' + esc(window.Store.pieceSrc(id, "wK")) + '" alt="" />';
      } else if (o.swatch) {
        html += '<span class="chip-swatch" style="background:' + esc(item.light) + ';border-color:' + esc(item.dark) + '"></span>';
      }
      html += "<span>" + esc(o.avatar ? (item.label || "") : (item.label || item.sub || id)) + "</span>";
      if (item.sub && !o.avatar) { html += '<em class="sub">' + esc(item.sub) + "</em>"; }
      html += "</button>";
    });
    return html + "</div>";
  }

  function stepper(id, value, min, max, step, unit) {
    return '<div class="stepper" data-stepper="' + esc(id) + '">' +
      '<button class="st-btn" data-st="dec" aria-label="减少">−</button>' +
      '<input class="st-input" id="' + esc(id) + '" type="number" value="' + esc(value) + '" min="' + min + '" max="' + max + '" step="' + step + '" />' +
      '<button class="st-btn" data-st="inc" aria-label="增加">+</button>' +
      (unit ? '<span class="st-unit">' + esc(unit) + "</span>" : "") +
      "</div>";
  }

  function logBox(id, text) {
    return '<pre class="log-box" id="' + esc(id) + '">' + esc(text || "—") + "</pre>";
  }

  window.UI = {
    el: el,
    qsa: qsa,
    esc: esc,
    icon: icon,
    hydrate: hydrate,
    toast: toast,
    openModal: openModal,
    closeModal: closeModal,
    confirm: confirm,
    mountBoard: mountBoard,
    announce: announce,
    squareLabel: squareLabel,
    squareName: squareName,
    setDragging: setDragging,
    paintBoard: paintBoard,
    paintCoords: paintCoords,
    formatClock: formatClock,
    copyText: copyText,
    download: download,
    fmtTime: fmtTime,
    md: md,
    panelTitle: panelTitle,
    kv: kv,
    empty: empty,
    toggleRow: toggleRow,
    chipRow: chipRow,
    stepper: stepper,
    logBox: logBox
  };
})();
