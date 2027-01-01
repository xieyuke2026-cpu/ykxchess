/* ==========================================================================
   Cloud：云端账号与数据同步（Cloudflare Pages Functions + D1）
   - 后端可用时账号注册/登录走云端，数据（设置/战绩/对局库）自动同步；
   - 后端不可用（GitHub Pages 镜像、file://、断网）时静默回退本地账号；
   - 本地永远先存 localStorage，云端同步是异步的，断网不影响游玩，
     恢复联网后下一次保存会自动补推；
   - 自动同步双向：本地变更防抖推送，切回页面/聚焦/联网/每分钟自动拉取
     其他设备的更新（版本号比对，无变化不打扰）。
   ========================================================================== */
(function () {
  "use strict";

  var TOKEN_KEY = "ykx-chess.cloud.token";
  var META_KEY = "ykx-chess.cloud.meta";

  /* 接口地址：部署在 Cloudflare Pages 时用同源 /api；
     其他地方（GitHub Pages 等）指向正式站的接口。 */
  function apiBase() {
    var host = window.location.hostname || "";
    if (/\.pages\.dev$/.test(host) || host === "localhost" || host === "127.0.0.1") {
      return "";
    }
    return "https://ykx-chess.pages.dev";
  }

  var state = {
    available: null, /* null=未探测 true=后端可用 false=不可用 */
    username: null,
    version: 0,
    lastSyncAt: null,
    syncing: false,
    dirty: false,
    error: null,
    pulledAt: null,
    sessionExpiredAt: null,
    maintenance: false,
    maintenanceMessage: "",
    appVersion: null,
    maintenanceSchedule: null,
    userId: null,
    online: typeof navigator === "undefined" || navigator.onLine !== false
  };

  var listeners = [];
  function emit() {
    listeners.forEach(function (fn) {
      try { fn(state); } catch (e) { /* 监听器出错不影响同步 */ }
    });
  }

  /* 应用云端数据期间抑制自动回推，避免两台设备互相乒乓同步 */
  var applyingRemote = false;
  function withRemote(fn) {
    applyingRemote = true;
    try { return fn(); } finally { applyingRemote = false; }
  }
  function applyRemote(data) {
    withRemote(function () { Store.applySnapshot(data); });
  }

  function lsGet(k) {
    try { return window.localStorage.getItem(k); } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try {
      if (v === null) { window.localStorage.removeItem(k); }
      else { window.localStorage.setItem(k, v); }
    } catch (e) { /* 隐私模式忽略 */ }
  }

  function cookieGet(name) {
    var m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function cookieSet(name, value) {
    document.cookie = name + "=" + encodeURIComponent(value) +
      "; max-age=" + 30 * 86400 + "; path=/; SameSite=Lax; Secure";
  }
  function token() {
    var t = lsGet(TOKEN_KEY);
    if (!t) {
      t = cookieGet("ykx-chess-token");
      if (t) { lsSet(TOKEN_KEY, t); }
    }
    return t;
  }

  function saveMeta() {
    lsSet(META_KEY, JSON.stringify({
      username: state.username,
      userId: state.userId,
      uid: state.uid,
      version: state.version,
      lastSyncAt: state.lastSyncAt
    }));
  }

  function loadMeta() {
    try {
      var meta = JSON.parse(lsGet(META_KEY) || "null");
      if (meta && token()) {
        state.username = meta.username || null;
        state.userId = meta.userId || null;
        state.uid = meta.uid || null;
        state.version = meta.version || 0;
        state.lastSyncAt = meta.lastSyncAt || null;
      }
    } catch (e) { /* 损坏则忽略 */ }
  }

  function request(path, options) {
    options = options || {};
    var headers = { "Content-Type": "application/json" };
    if (token()) { headers.Authorization = "Bearer " + token(); }
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
    return fetch(apiBase() + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) { clearTimeout(timer); }
      return res;
    }, function (err) {
      if (timer) { clearTimeout(timer); }
      throw err;
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: "服务器响应异常" }; })
        .then(function (data) {
          data._status = res.status;
          return data;
        });
    });
  }

  /** 探测后端是否可用（结果缓存，force 可重探） */
  function urlB64ToBytes(s) {
    var pad = "=".repeat((4 - s.length % 4) % 4);
    var bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { out[i] = bin.charCodeAt(i); }
    return out;
  }

  function enablePush() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) ||
        typeof Notification === "undefined") {
      return Promise.resolve({ ok: false, error: "此浏览器不支持推送（iOS 需先添加到主屏幕）" });
    }
    return Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") { return { ok: false, error: "通知权限未开启" }; }
      return request("/api/push/subscribe").then(function (data) {
        if (!data.publicKey) { return { ok: false, error: "推送未配置" }; }
        return navigator.serviceWorker.ready.then(function (reg) {
          return reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlB64ToBytes(data.publicKey)
          });
        }).then(function (sub) {
          return request("/api/push/subscribe", {
            method: "POST", body: { subscription: sub.toJSON() }
          }).then(function () { return { ok: true }; });
        });
      });
    }).catch(function (e) {
      return { ok: false, error: "开启推送失败：" + (e && e.message || e) };
    });
  }

  function probe(force) {
    if (state.available !== null && !force) {
      return Promise.resolve(state.available);
    }
    if (!window.fetch || window.location.protocol === "file:") {
      state.available = false;
      emit();
      return Promise.resolve(false);
    }
    return request("/api/health")
      .then(function (data) {
        state.available = Boolean(data.ok && data.db);
        state.maintenance = Boolean(data.maintenance);
        state.maintenanceMessage = data.maintenanceMessage || "";
        if (data.version) { state.appVersion = data.version; }
        state.maintenanceSchedule = data.maintenanceSchedule || null;
        emit();
        return state.available;
      })
      .catch(function () {
        state.available = false;
        emit();
        return false;
      });
  }

  function adoptSession(data) {
    lsSet(TOKEN_KEY, data.token); cookieSet("ykx-chess-token", data.token);
    state.username = data.user.username;
        state.userId = data.user.id || null; state.uid = data.user.uid || null;
    state.version = data.version || 0;
    state.error = null;
    withRemote(function () {
      Store.ensureCloudUser(data.user.username, data.user.nickname, data.user.createdAt, data.user.role, data.user.member);
    });
    if (data.data) {
      applyRemote(data.data);
      state.lastSyncAt = Date.now();
      saveMeta();
      emit();
      return Promise.resolve({ ok: true, user: Store.currentUser(), recoveryCode: data.recoveryCode || null });
    }
    /* 云端还没有数据：把本机现有进度上传，作为云端初始数据 */
    saveMeta();
    return push(true).then(function () {
      return { ok: true, user: Store.currentUser(), recoveryCode: data.recoveryCode || null };
    });
  }

  function register(username, password, confirm, nickname, inviteUid, turnstileToken) {
    if (password !== confirm) {
      return Promise.resolve({ ok: false, error: "两次输入的密码不一致" });
    }
    return request("/api/auth/register", {
      method: "POST",
      body: { username: username, password: password, nickname: nickname, inviteUid: inviteUid || "", turnstileToken: turnstileToken || "" }
    }).then(function (data) {
      if (!data.ok) { return { ok: false, error: data.error || "注册失败" }; }
      return adoptSession(data);
    }).catch(function () {
      return { ok: false, error: "连不上后端，请检查网络" };
    });
  }

  function login(username, password) {
    return request("/api/auth/login", {
      method: "POST",
      body: { username: username, password: password }
    }).then(function (data) {
      if (!data.ok) { return { ok: false, error: data.error || "登录失败" }; }
      return adoptSession(data);
    }).catch(function () {
      return { ok: false, error: "连不上后端，请检查网络" };
    });
  }

  function logout(expired) {
    var done = function () {
      if (expired) { state.sessionExpiredAt = Date.now(); }
      lsSet(TOKEN_KEY, null);
      lsSet(META_KEY, null);
      document.cookie = "ykx-chess-token=; max-age=0; path=/; SameSite=Lax; Secure";
      state.username = null;
      state.version = 0;
      state.lastSyncAt = null;
      state.dirty = false;
      emit();
    };
    if (!token()) { done(); return Promise.resolve(); }
    return request("/api/auth/logout", { method: "POST" })
      .then(done)
      .catch(done);
  }

  /** 启动时恢复会话：拉取云端最新数据合并进本地 */
  function restore() {
    loadMeta();
    if (!token()) { return probe().then(function () { return false; }); }
    return probe().then(function (available) {
      if (!available) { return false; }
      return request("/api/me").then(function (data) {
        if (!data.ok) {
          if (data._status === 401) { return logout(true).then(function () { return false; }); }
          return false;
        }
        state.username = data.user.username;
        state.userId = data.user.id || null; state.uid = data.user.uid || null;
        state.version = data.version || 0;
        withRemote(function () {
          Store.ensureCloudUser(data.user.username, data.user.nickname, data.user.createdAt, data.user.role, data.user.member);
        });
        if (data.data) {
          applyRemote(data.data);
        }
        state.lastSyncAt = Date.now();
        saveMeta();
        emit();
        return true;
      }).catch(function () { return false; });
    });
  }

  var pushTimer = null;
  function schedulePush() {
    if (applyingRemote) { return; }
    if (!token() || !state.username) { return; }
    state.dirty = true;
    emit();
    if (pushTimer) { clearTimeout(pushTimer); }
    pushTimer = setTimeout(function () { push(false); }, 2000);
  }

  function push(force) {
    if (!token() || !state.username) { return Promise.resolve(false); }
    if (state.syncing && !force) { return Promise.resolve(false); }
    state.syncing = true;
    emit();
    return request("/api/data", {
      method: "PUT",
      body: { data: Store.snapshot(), version: state.version }
    }).then(function (data) {
      state.syncing = false;
      if (data.ok) {
        state.version = data.version;
        state.lastSyncAt = Date.now();
        state.dirty = false;
        state.error = null;
        saveMeta();
        emit();
        return true;
      }
      if (data.conflict) {
        /* 其他设备先更新了：合并云端数据后重试一次 */
        state.version = data.version || 0;
        if (data.data) { applyRemote(data.data); }
        emit();
        return push(true);
      }
      state.error = data.error || "同步失败";
      emit();
      return false;
    }).catch(function () {
      state.syncing = false;
      state.error = "离线，联网后自动同步";
      emit();
      return false;
    });
  }

  var pulling = false;
  /** 拉取其他设备的更新：云端版本更新时才应用 */
  function pull() {
    if (!token() || !state.username || pulling) { return Promise.resolve(false); }
    if (state.dirty) { return push(false); }
    pulling = true;
    return request("/api/me").then(function (data) {
      pulling = false;
      if (!data.ok) {
        if (data._status === 401) { return logout(true).then(function () { return false; }); }
        return false;
      }
      if ((data.version || 0) > state.version) {
        state.username = data.user.username;
        state.userId = data.user.id || null; state.uid = data.user.uid || null;
        state.version = data.version || 0;
        withRemote(function () {
          Store.ensureCloudUser(data.user.username, data.user.nickname, data.user.createdAt, data.user.role, data.user.member);
        });
        if (data.data) { applyRemote(data.data); }
        state.lastSyncAt = Date.now();
        state.pulledAt = Date.now();
        state.error = null;
        saveMeta();
        emit();
        return true;
      }
      return false;
    }).catch(function () {
      pulling = false;
      return false;
    });
  }

  /* 自动拉取：切回页面、窗口聚焦、恢复联网、页面可见时每分钟检查 */
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { pull(); }
  });
  window.addEventListener("focus", pull);
  window.addEventListener("online", function () { state.online = true; emit(); pull(); push(true); });
  window.addEventListener("offline", function () { state.online = false; emit(); });
  /* 状态自动刷新：维护开关、账号会话（封禁/强制下线）15 秒内感知 */
  setInterval(function () {
    if (document.hidden) { return; }
    probe(true);
    pull();
  }, 15000);

  Store.setPersistHook(schedulePush);

  window.Cloud = {
    get state() { return state; },
    get loggedIn() { return Boolean(token() && state.username); },
    get token() { return token(); },
    get apiBase() { return apiBase(); },
    probe: probe,
    register: register,
    login: login,
    logout: logout,
    enablePush: enablePush,
    restore: restore,
    pushNow: function () { return push(true); },
    pullNow: pull,
    setToken: function (next) {
      lsSet(TOKEN_KEY, next); if (next) { cookieSet("ykx-chess-token", next); }
      emit();
    },
    api: function (path, method, body) {
      return request(path, { method: method || "GET", body: body });
    },
    onChange: function (fn) { listeners.push(fn); if (state.available !== null) { fn(state); } },
    get isOnline() { return state.online; },
    onStatusChange: function (fn) { listeners.push(fn); fn(state); }
  };

  loadMeta();
  restore();
})();
