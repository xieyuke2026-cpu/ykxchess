/* ==========================================================================
   ykx-chess 后端接口（Cloudflare Pages Functions + D1）
   路由：
     GET    /api/health          健康检查（前端用它判断后端是否可用，含 turnstileSiteKey）
     GET    /api/config          公开配置 { turnstileSiteKey }（未配置为 null）
     POST   /api/auth/register   注册 { username, password, nickname?, turnstileToken? }
                                 （env TURNSTILE_SECRET 配置时校验 Turnstile，未配置跳过）
     POST   /api/auth/login      登录 { username, password }
     POST   /api/auth/logout     登出（吊销当前会话）
     POST   /api/auth/recovery-code  生成/重置恢复码 { password }（只回传一次）
     POST   /api/auth/reset-with-recovery 恢复码重置密码 { username, recoveryCode, newPassword }
     POST   /api/auth/delete-account 注销账号 { password, confirmUsername }
     GET    /api/me              当前账号 + 云端数据
     PUT    /api/data            保存云端数据 { data, version }（乐观锁）
     POST   /api/rooms           创建联机房间 { side, timeMinutes }
     POST   /api/rooms/join      凭邀请码加入 { code }
     GET    /api/rooms/mine      我的房间列表
     GET    /api/rooms/:code     房间状态（轮询；?sinceVersion=N 或 If-None-Match
                                 版本未变时返回 { ok, unchanged:true, version }，
                                 完整响应 room.version + ETag 头）
     POST   /api/rooms/:code/move    走子 { move, ply }（服务器校验合法性）
     POST   /api/rooms/:code/resign  认输
     POST   /api/rooms/:code/draw    求和 { action: offer/accept/decline }
     POST   /api/rooms/:code/rematch 再来一局（交换执子）
     /api/admin/*                数据管理器接口（仅 developer 角色）
   鉴权：Authorization: Bearer <token>；token 只以 SHA-256 哈希存库。
   密码：PBKDF2-SHA256（10 万轮）+ 随机盐，明文不落库、不回传。
   需要在 Pages 项目里绑定 D1 数据库，变量名 DB（见 DEPLOY.md）。
   ========================================================================== */

const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100000;
const MAX_DATA_BYTES = 512 * 1024;
const LOCK_AFTER_FAILS = 5;
const LOCK_MINUTES = 10;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-None-Match",
  "Access-Control-Expose-Headers": "ETag",
  "Access-Control-Max-Age": "86400",
};

function json(body, status = 200, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS, ...(extraHeaders || {}) },
  });
}

function fail(status, error) {
  return json({ ok: false, error }, status);
}

/* ---------------- 编码 / 加密小工具 ---------------- */

const enc = new TextEncoder();

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function randomHex(bytes) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}

async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function hashPassword(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(saltHex), iterations, hash: "SHA-256" },
    key,
    256
  );
  return toHex(bits);
}

/** 常量时间比较，避免时序侧信道 */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ---------------- 恢复码 ----------------
   注册时生成一次性恢复码（只回传一次，库里只存 SHA-256 哈希）。
   忘记密码时凭用户名+恢复码重置，重置后恢复码轮换。无邮箱/手机号，
   恢复码丢失无法找回，客服不处理密码找回。 */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function genRecoveryCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join("");
  return chars.replace(/(.{4})(?=.)/g, "$1-");
}
function normalizeRecoveryCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}
async function recoveryHash(code) {
  return sha256Hex("ykx-recovery:" + normalizeRecoveryCode(code));
}
let accountSchemaReady = false;
async function ensureAccountSchema(db) {
  if (accountSchemaReady) return;
  try { await db.prepare("ALTER TABLE users ADD COLUMN recovery_hash TEXT").run(); } catch (e) { /* 已存在或测试假库 */ }
  accountSchemaReady = true;
}
async function issueRecoveryCode(db, userId) {
  await ensureAccountSchema(db);
  const code = genRecoveryCode();
  await db.prepare("UPDATE users SET recovery_hash = ? WHERE id = ?")
    .bind(await recoveryHash(code), userId).run();
  return code;
}

/* ---------------- 校验 ---------------- */

function validateUsername(name) {
  if (name.length < 2) return "用户名至少 2 个字符";
  if (name.length > 16) return "用户名最多 16 个字符";
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_-]+$/.test(name)) return "用户名仅支持中英文、数字、下划线与连字符";
  return null;
}

function validatePassword(pw) {
  if (typeof pw !== "string" || pw.length < 6) return "云端账号密码至少 6 位";
  if (pw.length > 128) return "密码太长了";
  return null;
}

async function readJson(request) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > 16384) return null;
  try {
    const text = await request.text();
    if (text.length > 16384) return null;
    const body = JSON.parse(text);
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

/* IP 限流：注册/登录/加入房间防刷 */
async function rateLimit(db, request, action, limit, windowMs) {
  const ip = await sha256Hex("ykx-ip:" + (request.headers.get("CF-Connecting-IP") || "unknown"));
  const now = Date.now();
  try {
    const row = await db.prepare(
      "SELECT COUNT(*) AS n FROM ip_events WHERE ip = ? AND action = ? AND created_at >= ?"
    ).bind(ip, action, now - windowMs).first();
    if (row && row.n >= limit) return "操作太频繁，请稍后再试";
    await db.prepare("INSERT INTO ip_events (ip, action, created_at) VALUES (?, ?, ?)")
      .bind(ip, action, now).run();
    if (Math.random() < 0.02) {
      await db.prepare("DELETE FROM ip_events WHERE created_at < ?").bind(now - 86400000).run();
    }
  } catch (e) { /* 限流表异常不阻塞正常使用 */ }
  return null;
}

/* ---------------- 会话 ---------------- */

async function createSession(db, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await db
    .prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, now, now + SESSION_DAYS * 86400000)
    .run();
  // 同时在线设备上限：普通 1 / 会员 3 / 开发者不限，超出踢最旧会话
  try {
    const u = await db.prepare("SELECT role, member FROM users WHERE id = ?").bind(userId).first();
    const limit = u && u.role === "developer" ? Infinity : u && u.member ? 3 : 1;
    if (limit !== Infinity) {
      const rows = await db
        .prepare("SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC")
        .bind(userId).all();
      const extra = (rows.results || []).slice(limit);
      for (const r of extra) {
        await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(r.token_hash).run();
      }
      if (extra.length) {
        await notify(db, userId, "session", "账号在其他设备登录",
          "你的账号刚在另一台设备登录，本设备已下线");
      }
    }
  } catch (e) { /* 上限清理失败不阻塞登录 */ }
  return token;
}

async function authUser(db, request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const row = await db
    .prepare(
      "SELECT u.id, u.uid, u.username, u.nickname, u.role, u.created_at, u.banned, u.ban_until, u.permissions, u.room_daily_limit, u.member, u.member_until, u.elo, u.equipped_title, u.chat_muted, u.chat_muted_until, s.expires_at, s.last_seen_at, s.token_hash " +
        "FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?"
    )
    .bind(await sha256Hex(match[1].trim()))
    .first();
  if (!row || row.expires_at < Date.now()) return null;
  if (row.member && row.member_until && row.member_until <= Date.now()) {
    await db.prepare("UPDATE users SET member = 0, member_until = NULL WHERE id = ?")
      .bind(row.id).run().catch(() => {});
    row.member = 0;
    row.member_until = null;
  }
  if (row.banned) {
    if (row.ban_until && row.ban_until <= Date.now()) {
      await db.prepare("UPDATE users SET banned = 0, ban_reason = NULL, ban_until = NULL WHERE id = ?")
        .bind(row.id).run();
      row.banned = 0;
    } else {
      return null;
    }
  }
  if (!row.last_seen_at || Date.now() - row.last_seen_at > 60000) {
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?")
      .bind(Date.now(), row.token_hash).run().catch(() => {});
  }
  return row;
}

function publicUser(row) {
  return { id: row.id, uid: row.uid || "", username: row.username, nickname: row.nickname, role: row.role || "user", member: Boolean(row.member), memberUntil: row.member_until || null, elo: row.role === "developer" ? DEV_ELO : (row.elo || 1200), createdAt: row.created_at, title: displayTitle(row) };
}

/* 云同步快照白名单清洗：只保留已知字段，未知键剥离、数值 clamp，
   不报错以兼容旧客户端。服务端权威数据（联机 ELO/会员/信誉等）不在快照内。 */
const SNAPSHOT_THEMES = ["wood", "marble", "leather", "midnight", "classic"];
const SNAPSHOT_PIECE_SETS = ["chessnut", "rhosgfx", "fantasy", "kiwensuwi", "celtic", "spatial", "firi"];
const SNAPSHOT_BOOL_SETTINGS = ["darkMode", "animationsEnabled", "soundEnabled", "showLegalMoves", "showCoords", "showThinkingBar", "boardFlip", "openingHeatEnabled", "a11yKeyboard", "a11yScreenReader", "a11yHighContrast", "a11yColorblind", "blockStrangerDms"];
const SNAPSHOT_NUM_SETTINGS = { panelOpacity: [0.3, 1], fontScale: [0.7, 1.6], difficulty: [0, 4], timeMinutes: [0, 180], analysisDepth: [1, 30], analysisTimeMs: [100, 60000], avatarIndex: [0, 99] };
const LESSON_ID_RE = /^lesson-([1-9]|1[0-9]|20)$/;

function snapNum(v, lo, hi) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
}
function snapStr(v, max) {
  return typeof v === "string" ? v.slice(0, max) : null;
}
function isPlainObj(v) { return v && typeof v === "object" && !Array.isArray(v); }

function sanitizeSnapshot(data) {
  const out = {};
  if (!isPlainObj(data)) return out;
  if (isPlainObj(data.settings)) {
    const s = {};
    for (const k of SNAPSHOT_BOOL_SETTINGS) if (typeof data.settings[k] === "boolean") s[k] = data.settings[k];
    if (SNAPSHOT_THEMES.includes(data.settings.theme)) s.theme = data.settings.theme;
    if (SNAPSHOT_PIECE_SETS.includes(data.settings.pieceSet)) s.pieceSet = data.settings.pieceSet;
    for (const [k, [lo, hi]] of Object.entries(SNAPSHOT_NUM_SETTINGS)) {
      const n = snapNum(data.settings[k], lo, hi);
      if (n !== null) s[k] = ["panelOpacity", "fontScale"].includes(k) ? n : Math.round(n);
    }
    out.settings = s;
  }
  if (data.profile === null) {
    out.profile = null;
  } else if (isPlainObj(data.profile)) {
    const p = {};
    const nick = snapStr(data.profile.nickname, 32);
    if (nick !== null) p.nickname = nick;
    const elo = snapNum(data.profile.elo, 0, 4000);
    if (elo !== null) p.elo = Math.round(elo);
    const av = snapNum(data.profile.avatarIndex, 0, 99);
    if (av !== null) p.avatarIndex = Math.round(av);
    if (isPlainObj(data.profile.stats)) {
      p.stats = {};
      for (const k of ["games", "wins", "losses", "draws"]) {
        const n = snapNum(data.profile.stats[k], 0, 1000000);
        p.stats[k] = n === null ? 0 : Math.floor(n);
      }
    }
    out.profile = p;
  }
  if (Array.isArray(data.gameLib)) {
    out.gameLib = data.gameLib.filter(isPlainObj).slice(0, 60).map((g) => {
      const r = {};
      const id = snapStr(g.id, 64); if (id !== null) r.id = id;
      const mode = snapStr(g.mode, 16); if (mode !== null) r.mode = mode;
      const diff = snapNum(g.difficulty, 0, 4); if (diff !== null) r.difficulty = Math.round(diff);
      if (g.playerSide === "white" || g.playerSide === "black") r.playerSide = g.playerSide;
      const result = snapStr(g.result, 16); if (result !== null) r.result = result;
      const reason = snapStr(g.reason, 64); if (reason !== null) r.reason = reason;
      const moves = snapNum(g.moves, 0, 10000); if (moves !== null) r.moves = Math.floor(moves);
      const opening = snapStr(g.opening, 64); if (opening !== null) r.opening = opening;
      const pgn = snapStr(g.pgn, 20000); if (pgn !== null) r.pgn = pgn;
      const fen = snapStr(g.fen, 128); if (fen !== null) r.fen = fen;
      const at = snapNum(g.at, 0, 4102444800000); if (at !== null) r.at = Math.floor(at);
      return r;
    });
  }
  if (isPlainObj(data.heat)) {
    const h = {};
    for (const k of Object.keys(data.heat).slice(0, 800)) {
      if (k.length > 128) continue;
      const n = snapNum(data.heat[k], 0, 100000);
      if (n !== null && n > 0) h[k] = Math.floor(n);
    }
    out.heat = h;
  }
  if (isPlainObj(data.course)) {
    const c = { completed: [], solved: {} };
    if (Array.isArray(data.course.completed)) {
      for (const id of data.course.completed) {
        if (typeof id === "string" && LESSON_ID_RE.test(id) && !c.completed.includes(id)) c.completed.push(id);
      }
    }
    if (isPlainObj(data.course.solved)) {
      for (const id of Object.keys(data.course.solved)) {
        if (!LESSON_ID_RE.test(id) || !Array.isArray(data.course.solved[id])) continue;
        const idxs = [];
        for (const idx of data.course.solved[id]) {
          const n = Math.floor(Number(idx));
          if (Number.isFinite(n) && n >= 0 && n <= 1000 && !idxs.includes(n)) idxs.push(n);
          if (idxs.length >= 50) break;
        }
        c.solved[id] = idxs;
      }
    }
    out.course = c;
  }
  return out;
}

async function loadData(db, userId) {
  const row = await db
    .prepare("SELECT data, version, updated_at FROM user_data WHERE user_id = ?")
    .bind(userId)
    .first();
  if (!row) return { data: null, version: 0, updatedAt: null };
  let data = null;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = null;
  }
  return { data, version: row.version, updatedAt: row.updated_at };
}

/* ---------------- 路由处理 ---------------- */

/* Turnstile 人机验证：env TURNSTILE_SECRET 未配置时跳过（兼容未配置环境，
   如本地/镜像站）；配置后必须带 turnstileToken 并通过 siteverify。
   secret/sitekey 只从 env 读，绝不硬编码。 */
const TURNSTILE_FAIL_MSG = "人机验证失败，请重试 / Human verification failed, please try again";
async function verifyTurnstile(env, token, request) {
  const secret = env && env.TURNSTILE_SECRET;
  if (!secret) return true;
  if (!token || typeof token !== "string") return false;
  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", token);
    const ip = request.headers.get("CF-Connecting-IP");
    if (ip) form.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data && data.success === true);
  } catch (e) {
    return false;
  }
}

async function handleRegister(db, request, env) {
  const rl = await rateLimit(db, request, "register", 5, 3600000);
  if (rl) return fail(429, rl);
  const body = await readJson(request);
  if (!body) return fail(400, "请求格式不正确");
  const username = String(body.username || "").trim();
  const nickname = String(body.nickname || "").trim().slice(0, 24) || username;
  const nameErr = validateUsername(username);
  if (nameErr) return fail(400, nameErr);
  if (/开发者|官方|管理员|admin|official|ykx-?chess|system/i.test(nickname) ||
      /开发者|官方|管理员|admin|official|ykx-?chess|system/i.test(username)) {
    return fail(400, "用户名或昵称包含保留词，换一个吧");
  }
  const pwErr = validatePassword(body.password);
  if (pwErr) return fail(400, pwErr);
  const turnstileToken = body.turnstileToken || body["cf-turnstile-response"];
  if (!(await verifyTurnstile(env, turnstileToken, request))) {
    return json({ ok: false, error: TURNSTILE_FAIL_MSG, message: TURNSTILE_FAIL_MSG }, 400);
  }

  const lower = username.toLowerCase();
  const exists = await db.prepare("SELECT id FROM users WHERE username_lower = ?").bind(lower).first();
  if (exists) return fail(409, "该用户名已被注册");

  const salt = randomHex(16);
  const hash = await hashPassword(body.password, salt, PBKDF2_ITERATIONS);
  const now = Date.now();
  let inserted = null;
  let newUid = "";
  for (let attempt = 0; attempt < 8 && !inserted; attempt++) {
    newUid = String(100000 + Math.floor(Math.random() * 900000));
    const uidTaken = await db.prepare("SELECT id FROM users WHERE uid = ?").bind(newUid).first();
    if (uidTaken) continue;
    try {
      inserted = await db
        .prepare(
          "INSERT INTO users (username, username_lower, nickname, salt, pass_hash, iterations, created_at, uid) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(username, lower, nickname, salt, hash, PBKDF2_ITERATIONS, now, newUid)
        .run();
    } catch (e) {
      if (!/uid/i.test(String(e && e.message || e))) return fail(409, "该用户名已被注册");
    }
  }
  if (!inserted) return fail(500, "注册失败，稍后再试");
  const userId = inserted.meta.last_row_id;
  const inviteUid = String(body.inviteUid || "").trim();
  if (/^\d{6}$/.test(inviteUid)) {
    try {
      const inviter = await db.prepare("SELECT id FROM users WHERE uid = ?").bind(inviteUid).first();
      if (inviter && inviter.id !== userId) {
        await db.prepare("UPDATE users SET invited_by = ? WHERE id = ?").bind(inviter.id, userId).run();
      }
    } catch (e) { /* 邀请人无效则忽略 */ }
  }
  try {
    const ip = request.headers.get("CF-Connecting-IP") || "";
    if (ip) {
      await db.prepare("UPDATE users SET register_ip = ? WHERE id = ?")
        .bind(await sha256Hex("ykx-ip:" + ip), userId).run();
    }
  } catch (e) { /* 列未建时忽略 */ }
  const inviteUntil = await grantInviteeReward(db, userId);
  let recoveryCode = null;
  try { recoveryCode = await issueRecoveryCode(db, userId); } catch (e) { /* 列未建时不阻塞注册 */ }
  await sentinelAlert(db, "register", "哨兵告警：新用户注册", "@" + username + "（" + nickname + "）刚刚注册", userId);
  const token = await createSession(db, userId);
  return json({
    ok: true,
    token,
    user: { id: userId, uid: newUid, username, nickname, role: "user", member: Boolean(inviteUntil), memberUntil: inviteUntil, elo: 1200, createdAt: now },
    data: null,
    version: 0,
    updatedAt: null,
    recoveryCode,
  });
}

async function handleLogin(db, request, developerOnly = false) {
  const rl = await rateLimit(db, request, "login", 30, 600000);
  if (rl) return fail(429, rl);
  const body = await readJson(request);
  if (!body) return fail(400, "请求格式不正确");
  const username = String(body.username || "").trim();
  const lower = username.toLowerCase();
  const now = Date.now();

  const guard = await db
    .prepare("SELECT fails, locked_until FROM login_guard WHERE username_lower = ?")
    .bind(lower)
    .first();
  if (guard && guard.locked_until > now) {
    const mins = Math.ceil((guard.locked_until - now) / 60000);
    return fail(429, `尝试太多次，请 ${mins} 分钟后再试`);
  }

  const user = await db
    .prepare("SELECT id, username, nickname, role, salt, pass_hash, iterations, created_at, banned, ban_reason, ban_until, member, elo FROM users WHERE username_lower = ?")
    .bind(lower)
    .first();

  let ok = false;
  if (typeof body.password === "string" && body.password.length <= 128) {
    if (user) {
      const hash = await hashPassword(body.password, user.salt, user.iterations);
      ok = safeEqual(hash, user.pass_hash);
    } else {
      await hashPassword(body.password, "0".repeat(32), PBKDF2_ITERATIONS);
    }
  }

  if (!ok) {
    const fails = (guard ? guard.fails : 0) + 1;
    const lockedUntil = fails >= LOCK_AFTER_FAILS ? now + LOCK_MINUTES * 60000 : 0;
    await db
      .prepare(
        "INSERT INTO login_guard (username_lower, fails, locked_until) VALUES (?, ?, ?) " +
          "ON CONFLICT(username_lower) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until"
      )
      .bind(lower, lockedUntil ? 0 : fails, lockedUntil)
      .run();
    return fail(401, "用户名或密码不正确");
  }

  if (developerOnly && user.role !== "developer") return fail(403, "需要开发者权限");
  if (user.banned && user.ban_until && user.ban_until <= Date.now()) {
    await db.prepare("UPDATE users SET banned = 0, ban_reason = NULL, ban_until = NULL WHERE id = ?")
      .bind(user.id).run();
    user.banned = 0;
  }
  if (user.banned) {
    const until = user.ban_until
      ? "（至 " + new Date(user.ban_until).toISOString().slice(0, 16).replace("T", " ") + " UTC）" : "";
    return fail(403, "该账号已被封禁" + until + (user.ban_reason ? "：" + user.ban_reason : "") + "。" + APPEAL_TEXT);
  }
  await db.prepare("DELETE FROM login_guard WHERE username_lower = ?").bind(lower).run();
  try {
    const meRow = await db.prepare("SELECT show_online FROM users WHERE id = ?").bind(user.id).first();
    const lastSeen = await db.prepare(
      "SELECT MAX(last_seen_at) AS t FROM sessions WHERE user_id = ?").bind(user.id).first();
    if ((!meRow || meRow.show_online !== 0) &&
        (!lastSeen || !lastSeen.t || Date.now() - lastSeen.t > 600000)) {
      const friends = await db.prepare(
        "SELECT CASE WHEN user_id = ? THEN friend_id ELSE user_id END AS fid " +
        "FROM friends WHERE status = 'accepted' AND (user_id = ? OR friend_id = ?)"
      ).bind(user.id, user.id, user.id).all();
      for (const f of friends.results || []) {
        await notify(db, f.fid, "friend_online", "好友上线", user.nickname + " 上线了");
      }
    }
  } catch (e) { /* 上线通知失败不阻塞登录 */ }
  const token = await createSession(db, user.id);
  const saved = await loadData(db, user.id);
  return json({ ok: true, token, user: publicUser(user), ...saved });
}

async function handleLogout(db, request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) {
    await db
      .prepare("DELETE FROM sessions WHERE token_hash = ?")
      .bind(await sha256Hex(match[1].trim()))
      .run();
  }
  return json({ ok: true });
}

async function handleMe(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const saved = await loadData(db, user.id);
  let hasRecoveryCode = false;
  try {
    await ensureAccountSchema(db);
    const r = await db.prepare("SELECT recovery_hash FROM users WHERE id = ?").bind(user.id).first();
    hasRecoveryCode = Boolean(r && r.recovery_hash);
  } catch (e) { /* 列未建 */ }
  return json({ ok: true, user: publicUser(user), hasRecoveryCode, ...saved });
}

async function handlePutData(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const text = await request.text();
  if (text.length > MAX_DATA_BYTES) return fail(413, "数据太大了");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "请求格式不正确");
  }
  if (!body || typeof body.data !== "object" || body.data === null) {
    return fail(400, "缺少 data");
  }
  const clientVersion = Number.isInteger(body.version) ? body.version : 0;
  const current = await loadData(db, user.id);
  if (clientVersion !== current.version) {
    return json(
      { ok: false, error: "云端数据已被其他设备更新", conflict: true, ...current },
      409
    );
  }
  const now = Date.now();
  const nextVersion = current.version + 1;
  const result = await db.prepare(
    "INSERT INTO user_data (user_id, data, version, updated_at) SELECT ?, ?, ?, ? " +
    "WHERE ? = 0 OR EXISTS (SELECT 1 FROM user_data WHERE user_id = ? AND version = ?) " +
    "ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, version = excluded.version, updated_at = excluded.updated_at " +
    "WHERE user_data.version = ?"
  ).bind(user.id, JSON.stringify(sanitizeSnapshot(body.data)), nextVersion, now, clientVersion, user.id, clientVersion, clientVersion).run();
  if (!result.meta?.changes) {
    return json({ ok: false, error: "云端数据已被其他设备更新", conflict: true, ...await loadData(db, user.id) }, 409);
  }
  return json({ ok: true, version: nextVersion, updatedAt: now });
}


/* ---------------- 联机对战房间 ---------------- */

import "../../assets/js/engine.js";
import { BANNED_ZH, BANNED_EN } from "./banned-words.js";
import { sendPush } from "./push.js";
const Engine = globalThis.ChessEngine;
const INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const ROOM_CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function roomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => ROOM_CODE_CHARS[b % ROOM_CODE_CHARS.length]).join("");
}

function parseMoves(row) {
  try {
    const m = JSON.parse(row.moves || "[]");
    return Array.isArray(m) ? m : [];
  } catch {
    return [];
  }
}

/** 计算当前剩余时间（毫秒）；超时则就地判负并返回 true 表示刚结束 */
function applyClock(row, now) {
  if (row.status !== "active" || !row.time_minutes) return false;
  const elapsed = Math.max(0, now - (row.last_move_at || now));
  if (row.turn === "white") row.white_ms = Math.max(0, row.white_ms - elapsed);
  else row.black_ms = Math.max(0, row.black_ms - elapsed);
  row.last_move_at = now;
  const remain = row.turn === "white" ? row.white_ms : row.black_ms;
  if (remain <= 0) {
    row.status = "finished";
    row.result = row.turn === "white" ? "0-1" : "1-0";
    row.reason = (row.turn === "white" ? "白方" : "黑方") + "超时";
    return true;
  }
  return false;
}

function publicRoom(row, userId) {
  const now = Date.now();
  const view = { ...row };
  applyClock(view, now);
  return {
    code: view.code,
    status: view.status,
    white: view.white_id ? { username: view.white_name } : null,
    black: view.black_id ? { username: view.black_name } : null,
    yourSide: view.white_id === userId ? "white" : view.black_id === userId ? "black" : null,
    fen: view.fen,
    moves: parseMoves(view),
    turn: view.turn,
    result: view.result,
    reason: view.reason,
    drawOfferBy: view.draw_offer_by
      ? view.draw_offer_by === view.white_id
        ? "white"
        : "black"
      : null,
    timeMinutes: view.time_minutes,
    whiteMs: view.time_minutes ? view.white_ms : null,
    blackMs: view.time_minutes ? view.black_ms : null,
    rematchCode: view.rematch_code || null,
    isPublic: view.is_public !== 0,
    isMatchmaking: Boolean(view.is_matchmaking),
    createdAt: view.created_at,
    updatedAt: view.updated_at,
    version: view.version || 0,
    serverNow: now,
  };
}

/* 轮询条件请求：客户端带上次见到的 room.version（?sinceVersion=N 或
   If-None-Match: "room-<code>-v<N>"），版本未变只回小包 unchanged，
   省流量。时钟字段随包带回，计时局不用完整响应也能校准。 */
function roomEtag(row) {
  return '"room-' + row.code + '-v' + (row.version || 0) + '"';
}
function requestedRoomVersion(request) {
  const url = new URL(request.url);
  const since = url.searchParams.get("sinceVersion");
  if (since !== null && /^\d+$/.test(since)) return Number(since);
  const inm = request.headers.get("If-None-Match") || "";
  const m = inm.match(/-v(\d+)"?\s*$/) || inm.match(/^"?(\d+)"?$/);
  return m ? Number(m[1]) : null;
}
function roomResponse(row, userId, request, extraView) {
  const etag = roomEtag(row);
  const want = requestedRoomVersion(request);
  if (want !== null && want === (row.version || 0)) {
    const view = publicRoom(row, userId);
    return json({
      ok: true, unchanged: true, version: view.version,
      turn: view.turn, whiteMs: view.whiteMs, blackMs: view.blackMs,
      serverNow: view.serverNow,
    }, 200, { ETag: etag });
  }
  return json({ ok: true, room: { ...publicRoom(row, userId), ...(extraView || {}) } }, 200, { ETag: etag });
}

async function loadRoom(db, code) {
  return db.prepare("SELECT * FROM rooms WHERE code = ?").bind(code).first();
}

async function saveRoom(db, row) {
  row.updated_at = Date.now();
  const oldVersion = row.version;
  row.version = (oldVersion || 0) + 1;
  const result = await db
    .prepare(
      "UPDATE rooms SET white_id=?, black_id=?, white_name=?, black_name=?, fen=?, moves=?, turn=?, " +
        "status=?, result=?, reason=?, draw_offer_by=?, white_ms=?, black_ms=?, last_move_at=?, " +
        "rematch_code=?, updated_at=?, version=? WHERE id=? AND version=?"
    )
    .bind(
      row.white_id, row.black_id, row.white_name, row.black_name, row.fen, row.moves, row.turn,
      row.status, row.result, row.reason, row.draw_offer_by, row.white_ms, row.black_ms,
      row.last_move_at, row.rematch_code, row.updated_at, row.version, row.id, oldVersion
    )
    .run();
  if (!result.meta?.changes) {
    const err = new Error("局面已更新，请刷新后重试");
    err.roomConflict = true;
    throw err;
  }
}

async function insertRoom(db, fields) {
  const now = Date.now();
  const row = {
    code: roomCode(),
    white_id: null, black_id: null, white_name: null, black_name: null,
    fen: INITIAL_FEN, moves: "[]", turn: "white", status: "waiting",
    result: null, reason: null, draw_offer_by: null,
    time_minutes: 0, white_ms: 0, black_ms: 0, last_move_at: now,
    rematch_code: null, created_at: now, updated_at: now, version: 1, created_by: null, is_public: 1, elo_applied: 0, is_matchmaking: 0,
    ...fields,
  };
  if (row.time_minutes > 0) {
    row.white_ms = row.time_minutes * 60000;
    row.black_ms = row.time_minutes * 60000;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const inserted = await db
        .prepare(
          "INSERT INTO rooms (code, white_id, black_id, white_name, black_name, fen, moves, turn, status, " +
            "result, reason, draw_offer_by, time_minutes, white_ms, black_ms, last_move_at, rematch_code, " +
            "created_at, updated_at, version, created_by, is_public, elo_applied, is_matchmaking) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          row.code, row.white_id, row.black_id, row.white_name, row.black_name, row.fen, row.moves,
          row.turn, row.status, row.result, row.reason, row.draw_offer_by, row.time_minutes,
          row.white_ms, row.black_ms, row.last_move_at, row.rematch_code, row.created_at,
          row.updated_at, row.version, row.created_by, row.is_public, row.elo_applied, row.is_matchmaking
        )
        .run();
      row.id = inserted.meta.last_row_id;
      if (row.created_by) {
        try {
          await db.prepare(
            "INSERT INTO room_creations (user_id, day, count) VALUES (?, ?, 1) " +
            "ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1"
          ).bind(row.created_by, startOfTodayBeijing(now)).run();
        } catch (e) { /* 计数失败不阻塞建房 */ }
      }
      return row;
    } catch {
      row.code = roomCode();
    }
  }
  return null;
}

const DEFAULT_ROOM_DAILY_LIMIT = 20;
const DEV_ELO = 676767; // 开发者专属 ELO（67）
const WAITING_ROOM_TTL_MS = 5 * 60000; // 普通房间 5 分钟无人加入自动取消（快速匹配退出即取消）

function userPermissions(user) {
  let parsed = {};
  try { parsed = JSON.parse(user.permissions || "{}") || {}; } catch { parsed = {}; }
  return {
    online: parsed.online !== false,
    createRoom: parsed.createRoom !== false,
  };
}

/** 北京时间今日零点的 epoch 毫秒 */
function startOfTodayBeijing(now) {
  const offset = 8 * 3600000;
  return Math.floor((now + offset) / 86400000) * 86400000 - offset;
}

async function checkRoomCreation(db, user) {
  if (user.role === "developer") return null;
  const perms = userPermissions(user);
  if (!perms.online) return "你的联机权限已被关闭";
  if (!perms.createRoom) return "你的创建房间权限已被关闭";
  const limit = user.room_daily_limit == null ? (user.member ? 50 : DEFAULT_ROOM_DAILY_LIMIT) : user.room_daily_limit;
  if (limit < 0) return null;
  if (limit === 0) return "你的每日建房上限为 0，无法创建房间";
  const row = await db
    .prepare("SELECT count AS n FROM room_creations WHERE user_id = ? AND day = ?")
    .bind(user.id, startOfTodayBeijing(Date.now()))
    .first();
  if (row && row.n >= limit) {
    return "今日创建房间已达上限（" + limit + " 个），明天再来";
  }
  return null;
}

async function handleCreateRoom(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  let side = ["white", "black", "random"].includes(body.side) ? body.side : "white";
  if (side === "random") side = Math.random() < 0.5 ? "white" : "black";
  const timeMinutes = [0, 3, 5, 10, 15, 30].includes(body.timeMinutes) ? body.timeMinutes : 0;
  const limitErr = await checkRoomCreation(db, user);
  if (limitErr) return fail(429, limitErr);
  const fields = { time_minutes: timeMinutes, created_by: user.id, is_public: body.isPublic === false ? 0 : 1 };
  if (side === "white") { fields.white_id = user.id; fields.white_name = user.nickname; }
  else { fields.black_id = user.id; fields.black_name = user.nickname; }
  const row = await insertRoom(db, fields);
  if (!row) return fail(500, "创建房间失败，稍后再试");
  return json({ ok: true, room: publicRoom(row, user.id) });
}

async function handleJoinRoom(db, request) {
  const rl = await rateLimit(db, request, "join", 30, 600000);
  if (rl) return fail(429, rl);
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  if (!userPermissions(user).online && user.role !== "developer") return fail(403, "你的联机权限已被关闭");
  const body = (await readJson(request)) || {};
  const code = String(body.code || "").trim().toUpperCase();
  const row = await loadRoom(db, code);
  if (!row) return fail(404, "房间不存在，检查一下邀请码");
  if (row.white_id === user.id || row.black_id === user.id) {
    return json({ ok: true, room: publicRoom(row, user.id) });
  }
  if (row.status !== "waiting") return fail(409, "这个房间已经开局或结束了");
  const sideCol = !row.white_id ? "white" : (!row.black_id ? "black" : null);
  if (!sideCol) return fail(409, "房间已满");
  const now = Date.now();
  const updated = await db.prepare(
    "UPDATE rooms SET " + sideCol + "_id = ?, " + sideCol + "_name = ?, status = 'active', " +
    "last_move_at = ?, updated_at = ?, version = version + 1 " +
    "WHERE id = ? AND status = 'waiting' AND " + sideCol + "_id IS NULL"
  ).bind(user.id, user.nickname, now, now, row.id).run();
  if (!updated.meta || updated.meta.changes !== 1) {
    return fail(409, "房间刚被别人加入了，刷新一下大厅");
  }
  row[sideCol + "_id"] = user.id;
  row[sideCol + "_name"] = user.nickname;
  row.status = "active";
  row.last_move_at = now;
  row.updated_at = now;
  row.version = (row.version || 0) + 1;
  return json({ ok: true, room: publicRoom(row, user.id) });
}

async function roomForParticipant(db, request, code) {
  const user = await authUser(db, request);
  if (!user) return { error: fail(401, "登录已过期，请重新登录") };
  const row = await loadRoom(db, code);
  if (!row) return { error: fail(404, "房间不存在") };
  if (row.white_id !== user.id && row.black_id !== user.id) {
    return { error: fail(403, "你不在这个房间里") };
  }
  return { user, row };
}

async function handleGetRoom(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  if (row.status === "waiting" && Date.now() - row.created_at > WAITING_ROOM_TTL_MS) {
    await db.prepare("DELETE FROM messages WHERE room_code = ?").bind(code).run();
    await db.prepare("DELETE FROM rooms WHERE id = ?").bind(row.id).run();
    return fail(410, "等待超时，房间已自动取消");
  }
  if (applyClock(row, Date.now()) && row.status === "finished") {
    await finishRoom(db, row);
  }
  if (row.status === "finished" && !row.elo_applied) {
    await applyRoomElo(db, row);
  }
  return roomResponse(row, user.id, request);
}

function insufficientMaterial(board) {
  const pieces = [];
  for (const rank of board) for (const p of rank) {
    if (p && p.toUpperCase() !== "K") pieces.push(p.toUpperCase());
  }
  return pieces.length === 0 || (pieces.length === 1 && "BN".includes(pieces[0]));
}

async function handleRoomMove(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const coord = String(body.move || "").trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(coord)) return fail(400, "走法格式不正确");
  if (row.status === "waiting") return fail(409, "对手还没加入");
  if (row.status !== "active") return fail(409, "对局已结束");
  const mySide = row.white_id === user.id ? "white" : "black";
  if (row.turn !== mySide) return fail(409, "还没轮到你");
  const moves = parseMoves(row);
  if (Number.isInteger(body.ply) && body.ply !== moves.length) {
    return json({ ok: false, error: "局面已更新", room: publicRoom(row, user.id) }, 409);
  }
  const now = Date.now();
  if (applyClock(row, now)) {
    await finishRoom(db, row);
    return json({ ok: false, error: "超时了", room: publicRoom(row, user.id) }, 409);
  }
  const st = Engine.stateFromFEN(row.fen);
  if (!st) return fail(500, "局面数据损坏");
  const legal = Engine.legalMoves(st);
  const FILES = "abcdefgh";
  const move = legal.find((m) => {
    const c = FILES[m.fc] + (8 - m.fr) + FILES[m.mv.c] + (8 - m.mv.r) +
      (m.mv.promote ? String(m.mv.promote).toLowerCase() : "");
    return c === coord;
  });
  if (!move) return fail(400, "这步棋不合法");
  const next = Engine.applyMove(st, move);
  moves.push(coord);
  row.moves = JSON.stringify(moves);
  row.fen = Engine.fenFromState(next);
  row.turn = next.turn;
  row.draw_offer_by = null;
  row.last_move_at = now;

  const replies = Engine.legalMoves(next);
  if (replies.length === 0) {
    row.status = "finished";
    if (Engine.quickInCheck(next.board, next.turn)) {
      row.result = next.turn === "white" ? "0-1" : "1-0";
      row.reason = "将杀";
    } else {
      row.result = "1/2-1/2";
      row.reason = "逼和";
    }
  } else if (insufficientMaterial(next.board)) {
    row.status = "finished"; row.result = "1/2-1/2"; row.reason = "子力不足判和";
  } else if ((next.halfmoveClock || 0) >= 100) {
    row.status = "finished"; row.result = "1/2-1/2"; row.reason = "50 步规则判和";
  } else {
    /* 三次重复：重放全部走法数局面出现次数 */
    let replay = Engine.initialState();
    const counts = {};
    const keyOf = (s) => Engine.fenFromState(s).split(" ").slice(0, 4).join(" ");
    counts[keyOf(replay)] = 1;
    let repeated = false;
    for (const c of moves) {
      const lm = Engine.legalMoves(replay).find((m) => {
        const cc = FILES[m.fc] + (8 - m.fr) + FILES[m.mv.c] + (8 - m.mv.r) +
          (m.mv.promote ? String(m.mv.promote).toLowerCase() : "");
        return cc === c;
      });
      if (!lm) break;
      replay = Engine.applyMove(replay, lm);
      const k = keyOf(replay);
      counts[k] = (counts[k] || 0) + 1;
      if (counts[k] >= 3) repeated = true;
    }
    if (repeated) {
      row.status = "finished"; row.result = "1/2-1/2"; row.reason = "三次重复判和";
    }
  }
  await finishRoom(db, row);
  return json({ ok: true, room: publicRoom(row, user.id) });
}

async function handleRoomResign(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  if (row.status === "active" || row.status === "waiting") {
    const mySide = row.white_id === user.id ? "white" : "black";
    row.status = "finished";
    row.result = mySide === "white" ? "0-1" : "1-0";
    row.reason = (mySide === "white" ? "白方" : "黑方") + "认输";
    await finishRoom(db, row);
  }
  return json({ ok: true, room: publicRoom(row, user.id) });
}

async function handleRoomDraw(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  const body = (await readJson(request)) || {};
  if (row.status !== "active") return fail(409, "对局不在进行中");
  if (body.action === "offer") {
    row.draw_offer_by = user.id;
  } else if (body.action === "accept") {
    if (!row.draw_offer_by || row.draw_offer_by === user.id) return fail(409, "没有待接受的求和");
    row.status = "finished";
    row.result = "1/2-1/2";
    row.reason = "协议和棋";
    row.draw_offer_by = null;
    await finishRoom(db, row);
    return json({ ok: true, room: publicRoom(row, user.id) });
  } else if (body.action === "decline") {
    row.draw_offer_by = null;
  } else {
    return fail(400, "未知操作");
  }
  await saveRoom(db, row);
  return json({ ok: true, room: publicRoom(row, user.id) });
}

async function handleRoomRematch(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  if (row.status !== "finished") return fail(409, "对局还没结束");
  const limitErr = await checkRoomCreation(db, user);
  if (limitErr && !row.rematch_code) return fail(429, limitErr);
  if (row.rematch_code) {
    const existing = await loadRoom(db, row.rematch_code);
    if (existing) return json({ ok: true, room: publicRoom(existing, user.id) });
  }
  const next = await insertRoom(db, {
    white_id: row.black_id, white_name: row.black_name,
    black_id: row.white_id, black_name: row.white_name,
    status: "active", time_minutes: row.time_minutes, created_by: user.id,
    is_public: row.is_public == null ? 1 : row.is_public,
  });
  if (!next) return fail(500, "创建房间失败，稍后再试");
  row.rematch_code = next.code;
  await saveRoom(db, row);
  return json({ ok: true, room: publicRoom(next, user.id) });
}

async function handleMyRooms(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  await expireWaitingRooms(db);
  const rows = await db
    .prepare("SELECT * FROM rooms WHERE white_id = ? OR black_id = ? ORDER BY updated_at DESC LIMIT 20")
    .bind(user.id, user.id)
    .all();
  return json({ ok: true, rooms: (rows.results || []).map((r) => publicRoom(r, user.id)) });
}

/* ---------------- 管理员接口（仅 developer） ---------------- */

async function adminUser(db, request) {
  const user = await authUser(db, request);
  if (!user) return { error: fail(401, "登录已过期，请重新登录") };
  if ((user.role || "user") !== "developer") return { error: fail(403, "需要开发者权限") };
  return { user };
}

async function adminLog(db, actor, action, target, detail) {
  try {
    await db.prepare("INSERT INTO admin_logs (actor, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(actor || "", action, target || "", String(detail || "").slice(0, 300), Date.now()).run();
    await db.prepare("DELETE FROM admin_logs WHERE created_at < ?").bind(Date.now() - 90 * 86400000).run();
  } catch (e) { /* 日志失败不影响操作 */ }
}

async function handleAdminLogs(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const rows = await db.prepare("SELECT * FROM admin_logs ORDER BY id DESC LIMIT 100").all();
  return json({ ok: true, logs: rows.results || [] });
}

async function handleAdminStats(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const days = [];
  const today = startOfTodayBeijing(Date.now());
  for (let i = 13; i >= 0; i--) {
    const start = today - i * 86400000;
    const end = start + 86400000;
    const [u, r, m] = await Promise.all([
      db.prepare("SELECT COUNT(*) AS c FROM users WHERE created_at >= ? AND created_at < ?").bind(start, end).first(),
      db.prepare("SELECT COUNT(*) AS c FROM rooms WHERE created_at >= ? AND created_at < ?").bind(start, end).first(),
      db.prepare("SELECT COUNT(*) AS c FROM messages WHERE created_at >= ? AND created_at < ?").bind(start, end).first(),
    ]);
    days.push({ date: new Date(start + 8 * 3600000).toISOString().slice(5, 10),
      users: u?.c || 0, rooms: r?.c || 0, messages: m?.c || 0 });
  }
  return json({ ok: true, days });
}

async function handleAdminUserDetail(db, request, id) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const uid = Number(id);
  const userRow = await db.prepare(
    "SELECT id, uid, username, nickname, role, elo, online_games, member, member_since, member_until, " +
    "banned, ban_reason, ban_until, chat_muted, chat_muted_until, invited_by, created_at, " +
    "COALESCE(credit, 100) AS credit FROM users WHERE id = ?"
  ).bind(uid).first().catch(() => null);
  const [rooms, messages, notifications, sessions, reportsMade, reportsAgainst, adminLogs] = await Promise.all([
    db.prepare("SELECT code, status, white_name, black_name, result, reason, created_at FROM rooms WHERE white_id = ? OR black_id = ? ORDER BY created_at DESC LIMIT 20")
      .bind(uid, uid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT room_code, text, deleted, created_at FROM messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 20")
      .bind(uid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT type, title, body, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20")
      .bind(uid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT created_at, expires_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20")
      .bind(uid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT r.id, r.reason, r.status, r.created_at, u.username AS target_name FROM reports r JOIN users u ON u.id = r.target_id WHERE r.reporter_id = ? ORDER BY r.id DESC LIMIT 20")
      .bind(uid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT r.id, r.reason, r.status, r.created_at, r.ai_review, u.username AS reporter_name FROM reports r JOIN users u ON u.id = r.reporter_id WHERE r.target_id = ? ORDER BY r.id DESC LIMIT 20")
      .bind(uid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT actor, action, detail, created_at FROM admin_logs WHERE target = ? ORDER BY id DESC LIMIT 30")
      .bind("user#" + uid).all().catch(() => ({ results: [] })),
  ]);
  let credit = null, creditLog = [], flags = [];
  try {
    const row = await loadCreditRow(db, uid);
    if (row) credit = row.role === "developer" ? 100 : row.credit;
    const logRows = await db.prepare(
      "SELECT delta, reason, created_at FROM credit_log WHERE user_id = ? ORDER BY id DESC LIMIT 30"
    ).bind(uid).all();
    creditLog = logRows.results || [];
    const flagRows = await db.prepare(
      "SELECT id, kind, detail, deduct, status, created_at, room_code, ai_review FROM moderation_flags WHERE user_id = ? ORDER BY id DESC LIMIT 30"
    ).bind(uid).all();
    flags = flagRows.results || [];
    for (const f of flags) {
      if (f.ai_review) { try { f.ai_review = JSON.parse(f.ai_review); } catch (e) { f.ai_review = null; } }
    }
  } catch (e) { /* 信誉表未建时为空 */ }
  for (const r of reportsAgainst.results || []) {
    if (r.ai_review) { try { r.ai_review = JSON.parse(r.ai_review); } catch (e) { r.ai_review = null; } }
  }
  // 全景时间线：注册/会话/对局/举报/标记/信誉/管理员操作/会员 合并排序
  const timeline = [];
  if (userRow) {
    timeline.push({ at: userRow.created_at, kind: "注册", text: "注册账号 @" + userRow.username +
      (userRow.invited_by ? "（受邀于 user#" + userRow.invited_by + "）" : "") });
    if (userRow.member_since) timeline.push({ at: userRow.member_since, kind: "会员",
      text: "成为会员" + (userRow.member_until ? "，至 " + new Date(userRow.member_until).toISOString().slice(0, 10) : "（永久）") });
    if (userRow.banned) timeline.push({ at: userRow.ban_until || Date.now(), kind: "封禁",
      text: "当前封禁：" + (userRow.ban_reason || "") + (userRow.ban_until ? "（至 " + new Date(userRow.ban_until).toISOString().slice(0, 16).replace("T", " ") + " UTC）" : "（永久）") });
  }
  for (const x of sessions.results || []) timeline.push({ at: x.created_at, kind: "登录",
    text: "登录会话" + (x.last_seen_at ? "，最近活跃 " + new Date(x.last_seen_at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "") });
  for (const x of rooms.results || []) timeline.push({ at: x.created_at, kind: "对局", roomCode: x.code,
    text: "对局 " + x.code + " " + (x.white_name || "?") + " vs " + (x.black_name || "?") +
      (x.result ? " " + x.result + " " + (x.reason || "") : " " + x.status) });
  for (const x of reportsMade.results || []) timeline.push({ at: x.created_at, kind: "举报",
    text: "举报 @" + x.target_name + "：" + x.reason + " [" + x.status + "]" });
  for (const x of reportsAgainst.results || []) timeline.push({ at: x.created_at, kind: "被举报",
    text: "被 @" + x.reporter_name + " 举报：" + x.reason + " [" + x.status + "]" +
      (x.ai_review ? "（AI 预审：" + (x.ai_review.abnormal ? "成立" : "不成立") + " " + x.ai_review.confidence + "%）" : "") });
  for (const x of flags) timeline.push({ at: x.created_at, kind: "异常标记", roomCode: x.room_code || null,
    text: "[" + x.status + "] " + x.detail + "（拟扣 " + x.deduct + "）" });
  for (const x of creditLog) timeline.push({ at: x.created_at, kind: "信誉",
    text: "信誉 " + (x.delta > 0 ? "+" : "") + x.delta + "：" + x.reason });
  for (const x of adminLogs.results || []) timeline.push({ at: x.created_at, kind: "管理员",
    text: x.actor + " " + x.action + (x.detail ? "：" + x.detail : "") });
  timeline.sort((a, b) => (b.at || 0) - (a.at || 0));
  const ipRow = await safeFirst(db, "SELECT register_ip FROM users WHERE id = ?", [uid]);
  const ipHashes = [];
  if (ipRow && ipRow.register_ip) {
    const sameIp = await safeFirst(db,
      "SELECT COUNT(*) AS n FROM users WHERE register_ip = ?", [ipRow.register_ip]);
    ipHashes.push({ hash: String(ipRow.register_ip).slice(0, 16) + "…",
      kind: "注册来源", accounts: Number(sameIp && sameIp.n) || 1,
      at: userRow ? userRow.created_at : null });
  }
  const [dmSent, dmRecv, puzzleRow, friendRow, winRow, drawRow] = await Promise.all([
    safeFirst(db, "SELECT COUNT(*) AS n FROM dms WHERE from_id = ?", [uid]),
    safeFirst(db, "SELECT COUNT(*) AS n FROM dms WHERE to_id = ?", [uid]),
    safeFirst(db, "SELECT COUNT(*) AS n FROM user_puzzle_done WHERE user_id = ?", [uid]),
    safeFirst(db, "SELECT COUNT(*) AS n FROM friends WHERE status = 'accepted' AND (user_id = ? OR friend_id = ?)", [uid, uid]),
    safeFirst(db, "SELECT COUNT(*) AS n FROM rooms WHERE status = 'finished' AND " +
      "((white_id = ? AND result = '1-0') OR (black_id = ? AND result = '0-1'))", [uid, uid]),
    safeFirst(db, "SELECT COUNT(*) AS n FROM rooms WHERE status = 'finished' AND result = '1/2-1/2' AND (white_id = ? OR black_id = ?)", [uid, uid]),
  ]);
  const stats = {
    credit, elo: userRow ? userRow.elo : null,
    onlineGames: userRow ? (userRow.online_games || 0) : 0,
    wins: Number(winRow && winRow.n) || 0,
    draws: Number(drawRow && drawRow.n) || 0,
    dmsSent: Number(dmSent && dmSent.n) || 0,
    dmsReceived: Number(dmRecv && dmRecv.n) || 0,
    puzzlesDone: Number(puzzleRow && puzzleRow.n) || 0,
    friends: Number(friendRow && friendRow.n) || 0,
    reportsMade: (reportsMade.results || []).length,
    reportsAgainst: (reportsAgainst.results || []).length,
    flags: flags.length,
    sessions: (sessions.results || []).length,
  };
  return json({ ok: true, user: userRow, rooms: rooms.results || [], messages: messages.results || [],
    notifications: notifications.results || [], sessions: sessions.results || [],
    reportsMade: reportsMade.results || [], reportsAgainst: reportsAgainst.results || [],
    credit, creditLog, flags, timeline: timeline.slice(0, 120), ipHashes, stats });
}

/* 数据导出：admin 拉全量行，前端生成 CSV */
async function handleAdminExport(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const type = new URL(request.url).searchParams.get("type") || "users";
  if (type === "users") {
    const rows = await db.prepare(
      "SELECT id, uid, username, nickname, role, member, member_until, elo, online_games, banned, " +
      "COALESCE(credit, 100) AS credit, invited_by, created_at FROM users ORDER BY id LIMIT 5000"
    ).all().catch(() => ({ results: [] }));
    return json({ ok: true, type, rows: rows.results || [] });
  }
  if (type === "games") {
    const rows = await db.prepare(
      "SELECT code, status, white_id, white_name, black_id, black_name, result, reason, moves, " +
      "time_minutes, is_public, created_at, updated_at FROM rooms ORDER BY created_at DESC LIMIT 5000"
    ).all().catch(() => ({ results: [] }));
    return json({ ok: true, type, rows: (rows.results || []).map((r) => ({
      ...r, plies: parseMoves(r).length, moves: parseMoves(r).join(" "),
    })) });
  }
  if (type === "credit") {
    const rows = await db.prepare(
      "SELECT c.id, c.user_id, u.username, c.delta, c.reason, c.created_at FROM credit_log c " +
      "LEFT JOIN users u ON u.id = c.user_id ORDER BY c.id DESC LIMIT 5000"
    ).all().catch(() => ({ results: [] }));
    return json({ ok: true, type, rows: rows.results || [] });
  }
  if (type === "analytics") {
    const days = new URL(request.url).searchParams.get("days");
    const data = await buildAnalytics(db, days);
    return json({ ok: true, type, rows: data.daily });
  }
  if (type === "risk") {
    const rows = (await buildRiskList(db)).map((r) => ({
      ...r, reasons: r.reasons.join("；"),
    }));
    return json({ ok: true, type, rows });
  }
  return fail(400, "未知导出类型");
}


/* ---------------- 哨兵 Sentinel：数据分析 / 风险评分 / AI 反馈 ----------------
   只读聚合，数据量小：按日 GROUP BY + 少量分组查询，不拉全表逐行。
   日活按会话 created_at / last_seen_at 估算（会话会被新设备登录替换，
   历史日活是下限）；谜题完成来自活动记录表，旧记录无时间戳，只计总量。 */

const DAY_MS = 86400000;
function beijingDayIndex(ms) { return Math.floor((ms + 8 * 3600000) / DAY_MS); }
function dayIndexLabel(idx) {
  return new Date(idx * DAY_MS).toISOString().slice(0, 10);
}
function bucketExpr(col) {
  return "CAST((" + col + " + 28800000) / 86400000 AS INTEGER)";
}
async function safeAll(db, sql, args) {
  try {
    const r = await db.prepare(sql).bind(...(args || [])).all();
    return r.results || [];
  } catch (e) { return []; }
}
async function safeFirst(db, sql, args) {
  try { return await db.prepare(sql).bind(...(args || [])).first(); }
  catch (e) { return null; }
}
function parseAiReview(v) {
  if (!v) return null;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch (e) { return null; }
}

/* AI 建议 vs 维护者最终处理的一致率（基于已有记录，能算多少算多少） */
async function aiFeedbackStats(db) {
  const flags = await safeAll(db,
    "SELECT status, deduct, ai_review FROM moderation_flags " +
    "WHERE ai_review IS NOT NULL ORDER BY id DESC LIMIT 1000");
  let fResolved = 0, fAgree = 0, fExact = 0, fConfAgree = 0, fConfDis = 0;
  for (const f of flags) {
    if (f.status !== "confirmed" && f.status !== "ignored") continue;
    const ai = parseAiReview(f.ai_review);
    if (!ai) continue;
    fResolved++;
    const agree = Boolean(ai.abnormal) === (f.status === "confirmed");
    if (agree) { fAgree++; fConfAgree += Number(ai.confidence) || 0; }
    else fConfDis += Number(ai.confidence) || 0;
    const finalDeduct = f.status === "confirmed" ? Math.abs(f.deduct || 0) : 0;
    if (String(ai.suggestedDeduct) === String(finalDeduct)) fExact++;
  }
  const reports = await safeAll(db,
    "SELECT id, status, ai_review FROM reports WHERE ai_review IS NOT NULL " +
    "ORDER BY id DESC LIMIT 1000");
  const logs = await safeAll(db,
    "SELECT target, detail FROM admin_logs WHERE action = '处理举报' " +
    "ORDER BY id DESC LIMIT 1000");
  const actionByReport = new Map();
  for (const l of logs) {
    if (!actionByReport.has(l.target)) actionByReport.set(l.target, l.detail);
  }
  let rResolved = 0, rAgree = 0, rExact = 0;
  for (const r of reports) {
    if (r.status === "open") continue;
    const ai = parseAiReview(r.ai_review);
    const action = actionByReport.get("report#" + r.id);
    if (!ai || !action) continue;
    rResolved++;
    const punished = ["warn", "mute", "ban"].includes(action);
    if (Boolean(ai.abnormal) === punished) rAgree++;
    if (ai.suggestedAction === action) rExact++;
  }
  const rate = (a, n) => (n ? Math.round((a / n) * 1000) / 10 : null);
  return {
    flags: {
      reviewed: flags.length, resolved: fResolved, agree: fAgree,
      disagree: fResolved - fAgree, agreementRate: rate(fAgree, fResolved),
      exactDeductRate: rate(fExact, fResolved),
      avgConfidenceAgree: fAgree ? Math.round(fConfAgree / fAgree) : null,
      avgConfidenceDisagree: (fResolved - fAgree)
        ? Math.round(fConfDis / (fResolved - fAgree)) : null,
    },
    reports: {
      reviewed: reports.length, resolved: rResolved, agree: rAgree,
      disagree: rResolved - rAgree, agreementRate: rate(rAgree, rResolved),
      exactActionRate: rate(rExact, rResolved),
    },
    overall: {
      resolved: fResolved + rResolved, agree: fAgree + rAgree,
      agreementRate: rate(fAgree + rAgree, fResolved + rResolved),
    },
  };
}

async function buildAnalytics(db, daysParam) {
  const days = Math.max(7, Math.min(90, Math.floor(Number(daysParam)) || 30));
  const now = Date.now();
  const todayIdx = beijingDayIndex(now);
  const startIdx = todayIdx - (days - 1);
  const rangeStart = startIdx * DAY_MS - 8 * 3600000;
  const dailyMap = new Map();
  for (let i = 0; i < days; i++) {
    const idx = startIdx + i;
    dailyMap.set(idx, {
      date: dayIndexLabel(idx), registrations: 0, cumulativeUsers: 0,
      dau: 0, rooms: 0, finishedRooms: 0, messages: 0, dms: 0, puzzles: 0,
    });
  }
  const fill = (rows, key) => {
    for (const r of rows) {
      const d = dailyMap.get(Number(r.d));
      if (d) d[key] = Number(r.n) || 0;
    }
  };
  const [regs, dauRows, roomRows, finishedRows, msgRows, dmRows, puzzleRows] =
    await Promise.all([
      safeAll(db, "SELECT " + bucketExpr("created_at") + " AS d, COUNT(*) AS n " +
        "FROM users WHERE created_at >= ? GROUP BY d", [rangeStart]),
      safeAll(db,
        "SELECT d, COUNT(DISTINCT user_id) AS n FROM (" +
        "SELECT user_id, " + bucketExpr("created_at") + " AS d FROM sessions WHERE created_at >= ? " +
        "UNION ALL SELECT user_id, " + bucketExpr("last_seen_at") + " AS d FROM sessions " +
        "WHERE last_seen_at IS NOT NULL AND last_seen_at >= ?) GROUP BY d",
        [rangeStart, rangeStart]),
      safeAll(db, "SELECT " + bucketExpr("created_at") + " AS d, COUNT(*) AS n " +
        "FROM rooms WHERE created_at >= ? GROUP BY d", [rangeStart]),
      safeAll(db, "SELECT " + bucketExpr("updated_at") + " AS d, COUNT(*) AS n " +
        "FROM rooms WHERE status = 'finished' AND updated_at >= ? GROUP BY d", [rangeStart]),
      safeAll(db, "SELECT " + bucketExpr("created_at") + " AS d, COUNT(*) AS n " +
        "FROM messages WHERE created_at >= ? GROUP BY d", [rangeStart]),
      safeAll(db, "SELECT " + bucketExpr("created_at") + " AS d, COUNT(*) AS n " +
        "FROM dms WHERE created_at >= ? GROUP BY d", [rangeStart]),
      safeAll(db, "SELECT " + bucketExpr("created_at") + " AS d, COUNT(*) AS n " +
        "FROM user_puzzle_done WHERE created_at IS NOT NULL AND created_at >= ? GROUP BY d",
        [rangeStart]),
    ]);
  fill(regs, "registrations"); fill(dauRows, "dau"); fill(roomRows, "rooms");
  fill(finishedRows, "finishedRooms"); fill(msgRows, "messages");
  fill(dmRows, "dms"); fill(puzzleRows, "puzzles");
  const before = await safeFirst(db,
    "SELECT COUNT(*) AS n FROM users WHERE created_at < ?", [rangeStart]);
  let cumulative = before ? Number(before.n) || 0 : 0;
  const daily = [...dailyMap.values()];
  for (const d of daily) { cumulative += d.registrations; d.cumulativeUsers = cumulative; }

  const summaryRow = await safeFirst(db,
    "SELECT (SELECT COUNT(*) FROM users) AS users, " +
    "(SELECT COUNT(*) FROM users WHERE member = 1 AND (member_until IS NULL OR member_until > ?)) AS members, " +
    "(SELECT COUNT(*) FROM users WHERE member_application = 'pending' AND member = 0) AS member_pending, " +
    "(SELECT COUNT(*) FROM users WHERE member = 1 AND member_until IS NOT NULL AND member_until > ? AND member_until <= ?) AS members_expiring_7d, " +
    "(SELECT COUNT(*) FROM users WHERE banned = 1) AS banned, " +
    "(SELECT COUNT(*) FROM users WHERE role = 'developer') AS developers, " +
    "(SELECT COUNT(DISTINCT user_id) FROM sessions WHERE last_seen_at >= ?) AS online_now, " +
    "(SELECT COUNT(DISTINCT user_id) FROM sessions WHERE last_seen_at >= ? OR created_at >= ?) AS wau, " +
    "(SELECT COUNT(DISTINCT user_id) FROM sessions WHERE last_seen_at >= ? OR created_at >= ?) AS mau, " +
    "(SELECT COUNT(*) FROM rooms) AS rooms, " +
    "(SELECT COUNT(*) FROM rooms WHERE status = 'finished') AS rooms_finished, " +
    "(SELECT COUNT(*) FROM rooms WHERE status = 'active') AS rooms_active, " +
    "(SELECT COUNT(*) FROM rooms WHERE status = 'waiting') AS rooms_waiting",
    [now, now, now + 7 * DAY_MS, now - 180000, now - 7 * DAY_MS, now - 7 * DAY_MS,
     now - 30 * DAY_MS, now - 30 * DAY_MS]) || {};
  const puzzleRow = await safeFirst(db,
    "SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS users FROM user_puzzle_done") || {};
  const activityRow = await safeFirst(db,
    "SELECT COUNT(*) AS participants, " +
    "SUM(CASE WHEN ai_games > 0 THEN 1 ELSE 0 END) AS ai_players, " +
    "SUM(CASE WHEN puzzles > 0 THEN 1 ELSE 0 END) AS puzzle_players, " +
    "SUM(CASE WHEN online_games > 0 THEN 1 ELSE 0 END) AS online_players, " +
    "COALESCE(SUM(ai_games),0) AS ai_games, COALESCE(SUM(puzzles),0) AS puzzles, " +
    "COALESCE(SUM(online_games),0) AS online_games, " +
    "SUM(CASE WHEN claimed_early = 1 THEN 1 ELSE 0 END) AS claimed_early, " +
    "SUM(CASE WHEN claimed_early_online = 1 THEN 1 ELSE 0 END) AS claimed_early_online, " +
    "SUM(CASE WHEN claimed_community = 1 THEN 1 ELSE 0 END) AS claimed_community, " +
    "SUM(CASE WHEN claimed_invite = 1 THEN 1 ELSE 0 END) AS claimed_invite, " +
    "SUM(CASE WHEN claimed_checkin = 1 THEN 1 ELSE 0 END) AS claimed_checkin, " +
    "SUM(CASE WHEN checkin_last = ? THEN 1 ELSE 0 END) AS checked_in_today, " +
    "COALESCE(MAX(checkin_streak),0) AS max_checkin_streak " +
    "FROM activity_progress", [beijingDay(now)]) || {};
  const flagRow = await safeFirst(db,
    "SELECT SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending, " +
    "SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed, " +
    "SUM(CASE WHEN status = 'ignored' THEN 1 ELSE 0 END) AS ignored " +
    "FROM moderation_flags") || {};
  const reportRow = await safeFirst(db,
    "SELECT SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open, " +
    "SUM(CASE WHEN status != 'open' THEN 1 ELSE 0 END) AS closed FROM reports") || {};
  const creditRows = await safeAll(db,
    "SELECT CASE WHEN COALESCE(credit,100) >= 100 THEN '100' " +
    "WHEN credit >= 80 THEN '80-99' WHEN credit >= 60 THEN '60-79' " +
    "WHEN credit >= 40 THEN '40-59' WHEN credit >= 20 THEN '20-39' " +
    "WHEN credit > 0 THEN '1-19' ELSE '0' END AS bucket, COUNT(*) AS n " +
    "FROM users WHERE role != 'developer' GROUP BY bucket");
  const creditDist = ["100", "80-99", "60-79", "40-59", "20-39", "1-19", "0"]
    .map((bucket) => ({
      bucket,
      count: Number((creditRows.find((r) => r.bucket === bucket) || {}).n) || 0,
    }));

  /* ELO 分布（排除开发者展示分） */
  const eloRows = await safeAll(db,
    "SELECT elo FROM users WHERE role != 'developer' ORDER BY elo ASC LIMIT 5000");
  const elos = eloRows.map((r) => Number(r.elo) || 1200);
  const eloBuckets = [
    { label: "<800", min: -Infinity, max: 800 },
    { label: "800-999", min: 800, max: 1000 },
    { label: "1000-1199", min: 1000, max: 1200 },
    { label: "1200-1399", min: 1200, max: 1400 },
    { label: "1400-1599", min: 1400, max: 1600 },
    { label: "1600-1799", min: 1600, max: 1800 },
    { label: "1800-1999", min: 1800, max: 2000 },
    { label: "2000+", min: 2000, max: Infinity },
  ].map((b) => ({
    label: b.label,
    count: elos.filter((e) => e >= b.min && e < b.max).length,
  }));
  const eloStats = {
    count: elos.length,
    avg: elos.length ? Math.round(elos.reduce((a, b) => a + b, 0) / elos.length) : null,
    median: elos.length ? elos[Math.floor(elos.length / 2)] : null,
    min: elos.length ? elos[0] : null,
    max: elos.length ? elos[elos.length - 1] : null,
    histogram: eloBuckets,
  };

  /* 近期已结束对局平均步数 / 结果分布（采样） */
  const recentGames = await safeAll(db,
    "SELECT moves, result, reason FROM rooms WHERE status = 'finished' " +
    "ORDER BY updated_at DESC LIMIT 300");
  let pliesSum = 0, pliesN = 0;
  const resultDist = {};
  for (const g of recentGames) {
    const n = parseMoves(g).length;
    if (n > 0) { pliesSum += n; pliesN++; }
    const key = g.result || "未记录";
    resultDist[key] = (resultDist[key] || 0) + 1;
  }

  /* 7 日留存粗算：注册满 7 天者中，注册 7 天后仍有会话活跃的比例（下限） */
  const cohortRows = await safeAll(db,
    "SELECT u.created_at AS created_at, " +
    "(SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen, " +
    "(SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login " +
    "FROM users u WHERE u.role != 'developer' AND u.created_at <= ? " +
    "ORDER BY u.created_at DESC LIMIT 5000", [now - 7 * DAY_MS]);
  let eligible = 0, returned = 0;
  const cohortMap = new Map();
  for (const r of cohortRows) {
    eligible++;
    const back = Math.max(r.last_seen || 0, r.last_login || 0) >=
      r.created_at + 7 * DAY_MS;
    if (back) returned++;
    const label = dayIndexLabel(beijingDayIndex(r.created_at));
    if (!cohortMap.has(label)) cohortMap.set(label, { date: label, eligible: 0, returned: 0 });
    const c = cohortMap.get(label);
    c.eligible++; if (back) c.returned++;
  }
  const cohorts = [...cohortMap.values()]
    .sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-14)
    .map((c) => ({
      ...c,
      rate: c.eligible ? Math.round((c.returned / c.eligible) * 1000) / 10 : null,
    }));


  /* ---- 数据分析算法（自研轻量，思路借鉴公开运营分析/异常检测实践） ---- */
  const allUsers = await safeAll(db,
    "SELECT u.id, u.created_at, u.member, u.member_since, u.online_games, " +
    "(SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen, " +
    "(SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login, " +
    "(SELECT MIN(r.created_at) FROM rooms r WHERE r.white_id = u.id OR r.black_id = u.id) AS first_room " +
    "FROM users u WHERE u.role != 'developer' ORDER BY u.id LIMIT 5000");
  const lastActive = (u) => Math.max(u.last_seen || 0, u.last_login || 0, u.created_at || 0);
  // 转化漏斗：访问无埋点，以注册为可测起点（口径标注）
  const fReg = allUsers.length;
  const fFirst = allUsers.filter((u) => u.first_room || (u.online_games || 0) > 0).length;
  const fNextDay = allUsers.filter((u) =>
    beijingDayIndex(lastActive(u)) > beijingDayIndex(u.created_at)).length;
  const fMember = allUsers.filter((u) => u.member || u.member_since).length;
  const pctOf = (a, n) => (n ? Math.round((a / n) * 1000) / 10 : null);
  const funnelSteps = [
    { key: "visit", label: "访问", count: null, note: "站内无访问埋点，见 Cloudflare Web Analytics" },
    { key: "register", label: "注册", count: fReg },
    { key: "firstGame", label: "首局联机", count: fFirst },
    { key: "nextDay", label: "次日回访", count: fNextDay },
    { key: "member", label: "会员领取", count: fMember },
  ];
  let prevCount = null;
  for (const st of funnelSteps) {
    st.rateFromFirst = st.count == null ? null : pctOf(st.count, fReg);
    st.rateFromPrev = st.count == null || prevCount == null ? null : pctOf(st.count, prevCount);
    if (st.count != null) prevCount = st.count;
  }
  const funnel = { steps: funnelSteps,
    note: "口径：访问无站内埋点（看 Cloudflare 统计）；注册起为全量非开发者账号；首局=有联机房间记录；次日回访=最后活跃日期晚于注册日（下限）；会员=当前会员或曾开通" };
  // 留存曲线 D1/D3/D7/D14/D30
  const retentionCurve = [1, 3, 7, 14, 30].map((day) => {
    const elig = allUsers.filter((u) => u.created_at <= now - day * DAY_MS);
    const ret = elig.filter((u) => lastActive(u) >= u.created_at + day * DAY_MS).length;
    return { day, eligible: elig.length, returned: ret, rate: pctOf(ret, elig.length) };
  });
  // 活跃时段热力（北京时间，近30天会话+对局+私信事件）
  const hourRows = await safeAll(db,
    "SELECT h, COUNT(*) AS n FROM (" +
    "SELECT CAST(strftime('%H', (created_at + 28800000) / 1000, 'unixepoch') AS INTEGER) AS h FROM sessions WHERE created_at >= ? " +
    "UNION ALL SELECT CAST(strftime('%H', (created_at + 28800000) / 1000, 'unixepoch') AS INTEGER) FROM rooms WHERE created_at >= ? " +
    "UNION ALL SELECT CAST(strftime('%H', (created_at + 28800000) / 1000, 'unixepoch') AS INTEGER) FROM dms WHERE created_at >= ?" +
    ") GROUP BY h", [now - 30 * DAY_MS, now - 30 * DAY_MS, now - 30 * DAY_MS]);
  const hourMap = new Map(hourRows.map((r) => [Number(r.h), Number(r.n) || 0]));
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: hourMap.get(h) || 0 }));
  const peak = hours.reduce((a, b) => (b.count > a.count ? b : a), hours[0]);
  const hourHeatmap = { hours, peakHour: peak.count ? peak.hour : null,
    note: "口径：近30天登录会话+建房+私信事件按北京时间小时聚合" };
  // ELO 正态拟合（均值/标准差 -> 各桶期望人数）
  let eloFit = { mean: eloStats.avg, std: null, median: eloStats.median, buckets: [] };
  if (elos.length >= 2 && eloStats.avg != null) {
    const mean = elos.reduce((a, b) => a + b, 0) / elos.length;
    const std = Math.sqrt(elos.reduce((a, b) => a + (b - mean) ** 2, 0) / elos.length) || 1;
    const cdf = (x) => 0.5 * (1 + Math.tanh(0.7978845608 * (x / std) * (1 + 0.044715 * (x / std) ** 2)));
    eloFit = { mean: Math.round(mean), std: Math.round(std), median: eloStats.median,
      buckets: eloBuckets.map((b, i) => {
        const lo = i === 0 ? 0 : cdf(b.min - mean);
        const hi = i === eloBuckets.length - 1 ? 1 : cdf(b.max - mean);
        return { label: b.label, count: b.count,
          expected: Math.round((hi - lo) * elos.length * 10) / 10 };
      }),
      note: "正态分布拟合期望人数（样本小仅供参考）" };
  }
  // 增长趋势预测：近14天注册线性回归 + 7日移动平均，预测未来7天累计
  const regSeries = daily.slice(-14).map((d) => d.registrations);
  const nReg = regSeries.length;
  const xMean = (nReg - 1) / 2;
  const yMean = nReg ? regSeries.reduce((a, b) => a + b, 0) / nReg : 0;
  let num = 0, den = 0;
  regSeries.forEach((y, x) => { num += (x - xMean) * (y - yMean); den += (x - xMean) ** 2; });
  const slope = den ? num / den : 0;
  const dailyAvg7 = Math.round((daily.slice(-7).reduce((a, d) => a + d.registrations, 0) / 7) * 100) / 100;
  let forecastUsers = cumulative;
  const forecast = Array.from({ length: 7 }, (_, i) => {
    const add = Math.max(0, yMean + slope * (nReg + i - xMean));
    forecastUsers += add;
    return { date: dayIndexLabel(todayIdx + i + 1),
      newUsers: Math.round(add * 10) / 10, users: Math.round(forecastUsers) };
  });
  const growthForecast = { dailyAvg7, slopePerDay: Math.round(slope * 1000) / 1000,
    forecast, note: "近14天注册线性回归外推7天，样本小仅供参考" };
  // 用户分层
  const seg = { active: 0, dormant: 0, churned: 0, newUsers: 0 };
  for (const u of allUsers) {
    const idle = now - lastActive(u);
    if (now - u.created_at < 7 * DAY_MS) seg.newUsers++;
    if (idle < 7 * DAY_MS) seg.active++;
    else if (idle < 30 * DAY_MS) seg.dormant++;
    else seg.churned++;
  }
  const userSegments = { ...seg, total: allUsers.length,
    definitions: "活跃=7天内有活跃；沉睡=7-30天未活跃；流失=30天以上未活跃；新用户=注册7天内（与活跃可重叠）。活跃口径为会话下限" };

  const today = daily[daily.length - 1] || {};
  return {
    ok: true, generatedAt: now, rangeDays: days, daily,
    summary: {
      users: Number(summaryRow.users) || 0,
      members: Number(summaryRow.members) || 0,
      memberRate: summaryRow.users
        ? Math.round((summaryRow.members / summaryRow.users) * 1000) / 10 : null,
      memberPending: Number(summaryRow.member_pending) || 0,
      membersExpiring7d: Number(summaryRow.members_expiring_7d) || 0,
      banned: Number(summaryRow.banned) || 0,
      developers: Number(summaryRow.developers) || 0,
      onlineNow: Number(summaryRow.online_now) || 0,
      dauToday: today.dau || 0,
      wau: Number(summaryRow.wau) || 0,
      mau: Number(summaryRow.mau) || 0,
      newToday: today.registrations || 0,
      rooms: Number(summaryRow.rooms) || 0,
      roomsFinished: Number(summaryRow.rooms_finished) || 0,
      roomsActive: Number(summaryRow.rooms_active) || 0,
      roomsWaiting: Number(summaryRow.rooms_waiting) || 0,
      roomsToday: today.rooms || 0,
      puzzlesDone: Number(puzzleRow.total) || 0,
      puzzleUsers: Number(puzzleRow.users) || 0,
      puzzlesToday: today.puzzles || 0,
      avgPlies: pliesN ? Math.round((pliesSum / pliesN) * 10) / 10 : null,
      pendingFlags: Number(flagRow.pending) || 0,
      openReports: Number(reportRow.open) || 0,
    },
    elo: eloStats,
    creditDistribution: creditDist,
    resultDistribution: resultDist,
    activity: {
      participants: Number(activityRow.participants) || 0,
      aiPlayers: Number(activityRow.ai_players) || 0,
      puzzlePlayers: Number(activityRow.puzzle_players) || 0,
      onlinePlayers: Number(activityRow.online_players) || 0,
      aiGames: Number(activityRow.ai_games) || 0,
      puzzles: Number(activityRow.puzzles) || 0,
      onlineGames: Number(activityRow.online_games) || 0,
      claimed: {
        early: Number(activityRow.claimed_early) || 0,
        earlyOnline: Number(activityRow.claimed_early_online) || 0,
        community: Number(activityRow.claimed_community) || 0,
        invite: Number(activityRow.claimed_invite) || 0,
        checkin: Number(activityRow.claimed_checkin) || 0,
      },
      checkedInToday: Number(activityRow.checked_in_today) || 0,
      maxCheckinStreak: Number(activityRow.max_checkin_streak) || 0,
    },
    retention: {
      eligible, returned7d: returned,
      rate: eligible ? Math.round((returned / eligible) * 1000) / 10 : null,
      cohorts,
    },
    flags: {
      pending: Number(flagRow.pending) || 0,
      confirmed: Number(flagRow.confirmed) || 0,
      ignored: Number(flagRow.ignored) || 0,
    },
    reports: {
      open: Number(reportRow.open) || 0,
      closed: Number(reportRow.closed) || 0,
    },
    funnel, retentionCurve, hourHeatmap, eloFit, growthForecast, userSegments,
  };
}

async function handleAdminAnalytics(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const days = new URL(request.url).searchParams.get("days");
  return json(await buildAnalytics(db, days));
}

/* 风险评分：多信号加权，只排序提示人工处理，不自动处罚 */
async function buildRiskList(db) {
  const now = Date.now();
  const users = await safeAll(db,
    "SELECT id, uid, username, nickname, role, banned, elo, online_games, " +
    "created_at, COALESCE(credit, 100) AS credit, register_ip FROM users " +
    "WHERE role != 'developer' ORDER BY id LIMIT 5000");
  const byId = new Map();
  const ipGroupSize = new Map();
  for (const u of users) {
    if (u.register_ip) {
      ipGroupSize.set(u.register_ip, (ipGroupSize.get(u.register_ip) || 0) + 1);
    }
    byId.set(u.id, {
      id: u.id, uid: u.uid || "", username: u.username, nickname: u.nickname,
      banned: Boolean(u.banned), elo: u.elo || 1200,
      onlineGames: u.online_games || 0, createdAt: u.created_at,
      credit: u.credit == null ? 100 : u.credit,
      ipGroup: 0, pendingFlags: 0, confirmedFlags: 0, pendingDeduct: 0,
      aiAbnormalConfidence: 0, openReports: 0, totalReports: 0,
      dms24h: 0, dmRecipients24h: 0, eloGain7d: 0, score: 0, reasons: [], reasonDetails: [],
    });
  }
  for (const u of users) {
    const entry = byId.get(u.id);
    if (entry && u.register_ip) entry.ipGroup = ipGroupSize.get(u.register_ip) || 0;
  }
  const flags = await safeAll(db,
    "SELECT user_id, kind, deduct, status, ai_review FROM moderation_flags " +
    "ORDER BY id DESC LIMIT 1000");
  for (const f of flags) {
    const e = byId.get(f.user_id);
    if (!e) continue;
    if (f.status === "pending") {
      e.pendingFlags++;
      e.pendingDeduct += Math.abs(f.deduct || 0);
      const ai = parseAiReview(f.ai_review);
      if (ai && ai.abnormal) {
        e.aiAbnormalConfidence = Math.max(
          e.aiAbnormalConfidence, Number(ai.confidence) || 0);
      }
    } else if (f.status === "confirmed") e.confirmedFlags++;
  }
  const reportRows = await safeAll(db,
    "SELECT target_id, status, COUNT(*) AS n FROM reports GROUP BY target_id, status");
  for (const r of reportRows) {
    const e = byId.get(r.target_id);
    if (!e) continue;
    e.totalReports += Number(r.n) || 0;
    if (r.status === "open") e.openReports += Number(r.n) || 0;
  }
  const dmRows = await safeAll(db,
    "SELECT from_id, COUNT(*) AS n, COUNT(DISTINCT to_id) AS recipients " +
    "FROM dms WHERE created_at >= ? GROUP BY from_id", [now - DAY_MS]);
  for (const r of dmRows) {
    const e = byId.get(r.from_id);
    if (e) { e.dms24h = Number(r.n) || 0; e.dmRecipients24h = Number(r.recipients) || 0; }
  }
  const eloRows = await safeAll(db,
    "SELECT user_id, elo FROM elo_history WHERE created_at >= ? " +
    "ORDER BY created_at ASC LIMIT 5000", [now - 7 * DAY_MS]);
  const eloFirst = new Map();
  for (const r of eloRows) {
    if (!eloFirst.has(r.user_id)) eloFirst.set(r.user_id, Number(r.elo) || 0);
  }
  for (const [uid, first] of eloFirst) {
    const e = byId.get(uid);
    if (e) e.eloGain7d = e.elo - first;
  }
  const list = [];
  for (const e of byId.values()) {
    let score = 0;
    if (e.pendingFlags) {
      score += Math.min(36, e.pendingFlags * 18);
      e.reasons.push("待审标记 " + e.pendingFlags + " 条"); e.reasonDetails.push({label:"待审标记 "+e.pendingFlags+" 条",points:Math.round(Math.min(36,e.pendingFlags*18))});
    }
    if (e.aiAbnormalConfidence) {
      score += e.aiAbnormalConfidence * 0.15;
      e.reasons.push("AI 评审疑似异常（置信度 " + e.aiAbnormalConfidence + "%）"); e.reasonDetails.push({label:"AI 评审疑似异常（置信度 "+e.aiAbnormalConfidence+"%）",points:Math.round(e.aiAbnormalConfidence*0.15)});
    }
    if (e.confirmedFlags) {
      score += Math.min(20, e.confirmedFlags * 10);
      e.reasons.push("历史确认标记 " + e.confirmedFlags + " 条"); e.reasonDetails.push({label:"历史确认标记 "+e.confirmedFlags+" 条",points:Math.min(20,e.confirmedFlags*10)});
    }
    if (e.openReports) {
      score += Math.min(24, e.openReports * 12);
      e.reasons.push("待处理举报 " + e.openReports + " 条"); e.reasonDetails.push({label:"待处理举报 "+e.openReports+" 条",points:Math.min(24,e.openReports*12)});
    }
    if (e.credit < 100) {
      score += Math.min(20, (100 - e.credit) * 0.4);
      e.reasons.push("信誉分 " + e.credit); e.reasonDetails.push({label:"信誉分 "+e.credit,points:Math.round(Math.min(20,(100-e.credit)*0.4))});
    }
    if (e.ipGroup >= 3) {
      score += e.ipGroup >= 5 ? 15 : 10;
      e.reasons.push("同注册来源账号 " + e.ipGroup + " 个"); e.reasonDetails.push({label:"同注册来源账号 "+e.ipGroup+" 个",points:e.ipGroup>=5?15:10});
    }
    if (e.dms24h >= 50 || e.dmRecipients24h >= 10) {
      score += 10;
      e.reasons.push("24 小时私信 " + e.dms24h + " 条 / " +
        e.dmRecipients24h + " 位收件人");
      e.reasonDetails.push({label:"24 小时私信 "+e.dms24h+" 条 / "+e.dmRecipients24h+" 位收件人",points:10});
    }
    if (e.eloGain7d >= 150) {
      score += e.eloGain7d >= 250 ? 15 : 10;
      e.reasons.push("近 7 天 ELO +" + e.eloGain7d); e.reasonDetails.push({label:"近 7 天 ELO +"+e.eloGain7d,points:e.eloGain7d>=250?15:10});
    }
    if (e.pendingFlags && now - e.createdAt < DAY_MS) {
      score += 5;
      e.reasons.push("新注册账号"); e.reasonDetails.push({label:"新注册账号",points:5});
    }
    e.score = Math.min(100, Math.round(score));
    e.level = e.score >= 60 ? "high" : e.score >= 35 ? "medium" : "low";
    if (e.score > 0) list.push(e);
  }
  list.sort((a, b) => b.score - a.score || b.pendingFlags - a.pendingFlags);
  return list.slice(0, 50);
}

async function handleAdminRisk(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const [risk, aiFeedback] = await Promise.all([
    buildRiskList(db), aiFeedbackStats(db),
  ]);
  return json({ ok: true, generatedAt: Date.now(), risk, aiFeedback });
}

/* 单条标记的风险分（列表排序用） */
function flagRiskScore(f) {
  let score = Math.abs(f.deduct || 0) * 3;
  if (f.kind === "abnormal_account") score += 12;
  if (f.kind === "manual_review") score += 18;
  const ai = parseAiReview(f.ai_review);
  if (ai) score += ai.abnormal ? (Number(ai.confidence) || 0) * 0.5 : -10;
  if (f.credit != null && f.credit < 80) score += (80 - f.credit) * 0.3;
  return Math.max(0, Math.min(100, Math.round(score)));
}

async function handleAdminOverview(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const now = Date.now();
  const counts = await db
    .prepare(
      "SELECT (SELECT COUNT(*) FROM users) AS users, " +
        "(SELECT COUNT(*) FROM sessions WHERE expires_at > ?) AS sessions, " +
        "(SELECT COUNT(*) FROM rooms) AS rooms, " +
        "(SELECT COUNT(*) FROM rooms WHERE status='active') AS active_rooms, " +
        "(SELECT COUNT(*) FROM rooms WHERE status='waiting') AS waiting_rooms, " +
        "(SELECT COUNT(*) FROM user_data) AS data_rows, " +
        "(SELECT COUNT(*) FROM push_subscriptions) AS push_subs, " +
        "(SELECT COUNT(*) FROM friends WHERE status='accepted') AS friendships, " +
        "(SELECT COUNT(*) FROM reports WHERE status='open') AS open_reports, " +
        "(SELECT COUNT(*) FROM notifications WHERE is_read=0) AS unread_notifs, " +
        "(SELECT COUNT(*) FROM messages) AS messages"
    )
    .bind(now)
    .first();
  return json({ ok: true, counts, serverNow: now });
}

async function handleAdminUsers(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const rows = await db
    .prepare(
      "SELECT u.id, u.uid, u.username, u.nickname, u.role, u.created_at, u.banned, u.ban_reason, u.ban_until, " +
        "u.permissions, u.room_daily_limit, u.member, u.member_since, u.member_until, u.member_application, u.chat_muted, u.chat_muted_until, u.elo, u.online_games, COALESCE(u.credit, 100) AS credit, COALESCE(u.credit_penalty_level, 0) AS credit_penalty_level, " +
        "(SELECT COUNT(*) FROM rooms r WHERE r.created_by = u.id AND r.created_at >= ?) AS rooms_today, " +
        "(SELECT locked_until FROM login_guard g WHERE g.username_lower = u.username_lower) AS locked_until, " +
        "d.version AS data_version, d.updated_at AS data_updated_at, LENGTH(d.data) AS data_bytes, " +
        "(SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS sessions, " +
        "(SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at " +
        "FROM users u LEFT JOIN user_data d ON d.user_id = u.id ORDER BY u.id"
    )
    .bind(startOfTodayBeijing(Date.now()), Date.now())
    .all();
  const now = Date.now();
  const users = (rows.results || []).map((u) => ({
    ...u,
    online: Boolean(u.last_seen_at && now - u.last_seen_at < 180000),
  }));
  return json({ ok: true, users });
}

async function handleAdminSetRole(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const role = body.role === "developer" ? "developer" : "user";
  if (Number(id) === user.id && role !== "developer") {
    return fail(400, "不能取消自己的开发者权限");
  }
  await db.prepare("UPDATE users SET role = ? WHERE id = ?").bind(role, Number(id)).run();
  await adminLog(db, user.username, "设置角色", "user#" + id, role);
  return json({ ok: true });
}

async function handleAdminResetPassword(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const pwErr = validatePassword(body.password);
  if (pwErr) return fail(400, pwErr);
  const salt = randomHex(16);
  const hash = await hashPassword(body.password, salt, PBKDF2_ITERATIONS);
  await db
    .prepare("UPDATE users SET salt = ?, pass_hash = ?, iterations = ? WHERE id = ?")
    .bind(salt, hash, PBKDF2_ITERATIONS, Number(id))
    .run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(Number(id)).run();
  await adminLog(db, user.username, "重置密码", "user#" + id, "");
  return json({ ok: true });
}

async function handleAdminDeleteUser(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (Number(id) === user.id) return fail(400, "不能删除自己");
  const target = await deleteUserData(db, Number(id));
  await adminLog(db, user.username, "删除用户", "user#" + id,
    target ? target.username_lower : "");
  return json({ ok: true });
}

async function handleAdminBan(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (Number(id) === user.id) return fail(400, "不能封禁自己");
  const body = (await readJson(request)) || {};
  const banned = body.banned ? 1 : 0;
  const major = banned && Boolean(body.major);
  const reason = banned ? String(body.reason || (major ? "重大违规" : "")).slice(0, 100) : null;
  let banUntil = null;
  if (banned && !major && body.durationHours) {
    const hours = Number(body.durationHours);
    if (hours > 0 && hours <= 24 * 365) banUntil = Date.now() + hours * 3600000;
  }
  if (major) {
    await applyCredit(db, Number(id), -100, "重大违规：" + (reason || "重大违规"), { forceZero: true, skipNotify: true });
  }
  await db
    .prepare("UPDATE users SET banned = ?, ban_reason = ?, ban_until = ? WHERE id = ?")
    .bind(banned, reason, banUntil, Number(id))
    .run();
  if (banned) {
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(Number(id)).run();
    await notify(db, id, "ban", "账号已被封禁",
      (reason || "违反社区规则") + (banUntil ? "（至 " + new Date(banUntil).toISOString().slice(0, 16).replace("T", " ") + " UTC）" : "（永久）") + "。" + APPEAL_TEXT);
  } else {
    try {
      const cur = await db.prepare("SELECT COALESCE(credit, 100) AS credit FROM users WHERE id = ?")
        .bind(Number(id)).first();
      if (cur && cur.credit <= 0) {
        await db.prepare("UPDATE users SET credit = 40, credit_penalty_level = 3 WHERE id = ?")
          .bind(Number(id)).run();
        await db.prepare("INSERT INTO credit_log (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)")
          .bind(Number(id), 40, "解封恢复信誉", Date.now()).run();
      }
    } catch (e) { /* 信誉列未建时忽略 */ }
    await notify(db, id, "unban", "账号已解封", "欢迎回来");
  }
  await adminLog(db, user.username, major ? "重大违规封禁" : banned ? "封禁" : "解封", "user#" + id,
    (reason || "") + (banUntil ? " 至 " + new Date(banUntil).toISOString() : banned ? " 永久" : ""));
  return json({ ok: true });
}

async function handleAdminPermissions(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const permissions = JSON.stringify({
    online: body.online !== false,
    createRoom: body.createRoom !== false,
  });
  let limit = body.roomDailyLimit;
  if (limit === null || limit === undefined || limit === "") limit = null;
  else {
    limit = Number(limit);
    if (!Number.isInteger(limit) || limit < -1 || limit > 10000) {
      return fail(400, "每日上限需为 -1（不限）到 10000 的整数，留空为默认 20");
    }
  }
  await db
    .prepare("UPDATE users SET permissions = ?, room_daily_limit = ? WHERE id = ?")
    .bind(permissions, limit, Number(id))
    .run();
  await adminLog(db, user.username, "设置权限", "user#" + id,
    permissions + " 每日建房 " + (limit === null ? "默认" : limit));
  return json({ ok: true });
}

async function handleAdminForceLogout(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (Number(id) === user.id) return fail(400, "不能强制下线自己");
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(Number(id)).run();
  await adminLog(db, user.username, "强制下线", "user#" + id, "");
  await notify(db, id, "force-logout", "你已被强制下线", "重新登录即可继续使用");
  return json({ ok: true });
}

async function handleAdminUnlock(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const target = await db
    .prepare("SELECT username_lower FROM users WHERE id = ?")
    .bind(Number(id))
    .first();
  if (target) {
    await db.prepare("DELETE FROM login_guard WHERE username_lower = ?").bind(target.username_lower).run();
  }
  await adminLog(db, user.username, "解锁登录", "user#" + id, "");
  return json({ ok: true });
}

async function handleAdminRooms(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const rows = await db
    .prepare("SELECT * FROM rooms ORDER BY updated_at DESC LIMIT 50")
    .all();
  return json({
    ok: true,
    rooms: (rows.results || []).map((r) => ({ id: r.id, ...publicRoom(r, -1) })),
  });
}

async function handleAdminDeleteRoom(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const room = await db.prepare("SELECT code FROM rooms WHERE id = ?").bind(Number(id)).first();
  if (room) {
    await db.prepare("DELETE FROM messages WHERE room_code = ?").bind(room.code).run();
  }
  await db.prepare("DELETE FROM rooms WHERE id = ?").bind(Number(id)).run();
  await adminLog(db, user.username, "删除房间", room ? room.code : "room#" + id, "");
  return json({ ok: true });
}



/* ---------------- ELO / 排行榜 / 会员 ---------------- */

async function applyRoomElo(db, row) {
  if (row.status !== "finished" || row.elo_applied) return;
  if (!row.white_id || !row.black_id || !row.result) return;
  const moves = parseMoves(row);
  if (moves.length < 4) { // 太短的局不计分，防刷分
    try { await db.prepare("UPDATE rooms SET elo_applied = 1 WHERE id = ? AND elo_applied = 0").bind(row.id).run(); } catch (e) {}
    row.elo_applied = 1; return;
  }
  const white = await db.prepare("SELECT id, elo, online_games FROM users WHERE id = ?").bind(row.white_id).first();
  const black = await db.prepare("SELECT id, elo, online_games FROM users WHERE id = ?").bind(row.black_id).first();
  if (!white || !black) return;
  const scoreW = row.result === "1-0" ? 1 : row.result === "0-1" ? 0 : 0.5;
  const expectedW = 1 / (1 + Math.pow(10, ((black.elo || 1200) - (white.elo || 1200)) / 400));
  const deltaW = Math.round(((white.online_games || 0) < 30 ? 32 : 16) * (scoreW - expectedW));
  const deltaB = Math.round(((black.online_games || 0) < 30 ? 32 : 16) * (expectedW - scoreW));
  // D1 batch executes as one transaction. The temporary claim is never visible outside it.
  const update = (id, delta, win, draw, loss) => db.prepare(
    "UPDATE users SET elo = elo + ?, online_games = online_games + 1, online_wins = online_wins + ?, " +
    "online_draws = online_draws + ?, online_losses = online_losses + ? WHERE id = ? " +
    "AND EXISTS (SELECT 1 FROM rooms WHERE id = ? AND elo_applied = 2)"
  ).bind(delta, win, draw, loss, id, row.id);
  const result = await db.batch([
    db.prepare("UPDATE rooms SET elo_applied = 2 WHERE id = ? AND status = 'finished' AND elo_applied = 0").bind(row.id),
    update(white.id, deltaW, +(scoreW === 1), +(scoreW === 0.5), +(scoreW === 0)),
    update(black.id, deltaB, +(scoreW === 0), +(scoreW === 0.5), +(scoreW === 1)),
    db.prepare("UPDATE rooms SET elo_applied = 1 WHERE id = ? AND elo_applied = 2").bind(row.id),
  ]);
  if (!result[0].meta?.changes) return;
  row.elo_applied = 1;
  try {
    await db.prepare("INSERT INTO elo_history (user_id, elo, created_at) VALUES (?, ?, ?), (?, ?, ?)")
      .bind(white.id, (white.elo || 1200) + deltaW, Date.now(),
            black.id, (black.elo || 1200) + deltaB, Date.now()).run();
  } catch (e) { /* 历史记录失败不阻塞结算 */ }
  try {
    for (const pid of [white.id, black.id]) {
      await db.prepare(
        "INSERT INTO activity_progress (user_id, online_games) VALUES (?, 1) " +
        "ON CONFLICT(user_id) DO UPDATE SET online_games = online_games + 1"
      ).bind(pid).run();
    }
  } catch (e) { /* 活动进度失败不阻塞结算 */ }
}

async function finishRoom(db, row) {
  await saveRoom(db, row);
  await applyRoomElo(db, row);
}

async function handleLeaderboard(db, request) {
  const user = await authUser(db, request);
  const period = new URL(request.url).searchParams.get("period");
  if (period === "day" || period === "week") {
    const since = period === "day" ? startOfTodayBeijing(Date.now())
      : Date.now() - 7 * 86400000;
    const rows = await db.prepare(
      "SELECT u.id, u.uid, u.username, u.nickname, u.role, u.member, u.elo, u.equipped_title, " +
      "(SELECT elo FROM elo_history h WHERE h.user_id = u.id AND h.created_at < ? " +
      " ORDER BY h.created_at DESC LIMIT 1) AS elo_before, " +
      "(SELECT COUNT(*) FROM elo_history h WHERE h.user_id = u.id AND h.created_at >= ?) AS games_period " +
      "FROM users u WHERE u.banned = 0 AND EXISTS " +
      "(SELECT 1 FROM elo_history h WHERE h.user_id = u.id AND h.created_at >= ?) LIMIT 50"
    ).bind(since, since, since).all();
    const leaders = (rows.results || []).map((r) => ({
      id: r.id, uid: r.uid || "", username: r.username, nickname: r.nickname,
      role: r.role || "user", member: Boolean(r.member),
      elo: r.role === "developer" ? DEV_ELO : (r.elo || 1200),
      title: displayTitle(r),
      gain: (r.elo || 1200) - (r.elo_before == null ? 1200 : r.elo_before),
      games: r.games_period || 0,
    })).sort((a, b) => b.gain - a.gain)
      .map((r, i) => ({ rank: i + 1, ...r }));
    return json({ ok: true, leaders, period });
  }
  const rows = await db
    .prepare(
      "SELECT id, uid, username, nickname, role, member, elo, equipped_title, online_games, online_wins, online_draws, online_losses " +
      "FROM users WHERE online_games > 0 AND banned = 0 ORDER BY elo DESC, online_games DESC LIMIT 50"
    )
    .all();
  const leaders = (rows.results || [])
    .map((r) => ({ ...r, displayElo: r.role === "developer" ? DEV_ELO : (r.elo || 1200) }))
    .sort((a, b) => b.displayElo - a.displayElo);
  let me = null;
  if (user) {
    const mine = await db
      .prepare("SELECT elo, online_games, member, member_until, member_application FROM users WHERE id = ?")
      .bind(user.id).first();
    const rankRow = await db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE online_games > 0 AND banned = 0 AND elo > ?")
      .bind(mine.elo || 1200).first();
    const totalRow = await db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE online_games > 0 AND banned = 0")
      .first();
    me = {
      elo: user.role === "developer" ? DEV_ELO : (mine.elo || 1200),
      games: mine.online_games || 0,
      member: Boolean(mine.member), memberUntil: mine.member_until || null,
      application: mine.member_application || null,
      rank: user.role === "developer" ? 1 : ((mine.online_games || 0) > 0 ? (rankRow.n || 0) + 1 : null),
      totalRanked: totalRow.n || 0,
    };
  }
  return json({
    ok: true,
    leaders: leaders.map((r, i) => ({
      rank: i + 1, id: r.id, uid: r.uid || "", username: r.username, nickname: r.nickname,
      role: r.role || "user", member: Boolean(r.member), elo: r.displayElo, title: displayTitle(r),
      games: r.online_games, wins: r.online_wins, draws: r.online_draws, losses: r.online_losses,
    })),
    me,
  });
}

async function handleMemberApply(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const mine = await db
    .prepare("SELECT elo, online_games, member, member_application FROM users WHERE id = ?")
    .bind(user.id).first();
  if (mine.member) return fail(409, "你已经是会员了");
  if (mine.member_application === "pending") return fail(409, "申请已提交，等待开发者审批");
  if ((mine.online_games || 0) < 5) return fail(403, "联机对局满 5 局后才能申请会员");
  const totalRow = await db
    .prepare("SELECT COUNT(*) AS n FROM users WHERE online_games > 0 AND banned = 0").first();
  const rankRow = await db
    .prepare("SELECT COUNT(*) AS n FROM users WHERE online_games > 0 AND banned = 0 AND elo > ?")
    .bind(mine.elo || 1200).first();
  const rank = (rankRow.n || 0) + 1;
  const cutoff = Math.max(1, Math.ceil((totalRow.n || 0) * 0.05));
  if (rank > cutoff) {
    return fail(403, `会员申请需 ELO 排名全服前 5%（当前第 ${rank} 名 / 共 ${totalRow.n} 人，前 ${cutoff} 名可申请）`);
  }
  await db.prepare("UPDATE users SET member_application = 'pending' WHERE id = ?").bind(user.id).run();
  return json({ ok: true, rank, totalRanked: totalRow.n });
}

async function handleAdminMember(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const action = body.action;
  if (action === "approve" || action === "add" || action === "grant") {
    const days = Number(body.days) || 0;
    const cur = await db.prepare("SELECT member, member_until FROM users WHERE id = ?")
      .bind(Number(id)).first();
    const base = cur && cur.member && cur.member_until && cur.member_until > Date.now()
      ? cur.member_until : Date.now();
    const until = days > 0 ? base + days * 86400000 : null;
    await db.prepare(
      "UPDATE users SET member = 1, member_since = COALESCE(member_since, ?), " +
      "member_until = ?, member_application = 'approved' WHERE id = ?")
      .bind(Date.now(), until, Number(id)).run();
    await notify(db, id, "member", "会员已开通",
      days > 0 ? "会员有效期至 " + new Date(until).toISOString().slice(0, 10)
               : "永久会员，每日建房上限 50、聊天上限 200 条/局");
    await adminLog(db, user.username, "开通会员", "user#" + id,
      days > 0 ? days + " 天" : "永久");
  } else if (action === "reject") {
    await db.prepare("UPDATE users SET member_application = 'rejected' WHERE id = ?").bind(Number(id)).run();
    await notify(db, id, "member", "会员申请未通过", "继续提升 ELO 后可再次申请");
    await adminLog(db, user.username, "拒绝会员申请", "user#" + id, "");
  } else if (action === "remove") {
    await db.prepare("UPDATE users SET member = 0, member_until = NULL, member_application = NULL WHERE id = ?").bind(Number(id)).run();
    await notify(db, id, "member", "会员已被取消", "");
    await adminLog(db, user.username, "取消会员", "user#" + id, "");
  } else {
    return fail(400, "未知操作");
  }
  return json({ ok: true });
}

async function handleAdminMute(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const hours = Number(body.hours) || 0;
  const until = body.muted && hours > 0 ? Date.now() + hours * 3600000 : null;
  await db.prepare("UPDATE users SET chat_muted = ?, chat_muted_until = ? WHERE id = ?")
    .bind(body.muted ? 1 : 0, until, Number(id)).run();
  await notify(db, id, body.muted ? "mute" : "unmute",
    body.muted ? "你已被禁言" : "禁言已解除",
    body.muted
      ? "房间聊天暂时不能发言" + (until ? "，至 " + new Date(until).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "")
      : "可以正常聊天了");
  await adminLog(db, user.username, body.muted ? "禁言" : "解除禁言", "user#" + id,
    until ? hours + " 小时" : body.muted ? "永久" : "");
  return json({ ok: true, mutedUntil: until });
}

/* ---------------- 公开大厅 / 自动匹配 / 观战 ---------------- */

async function handleLobby(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  await expireWaitingRooms(db);
  const rows = await db
    .prepare(
      "SELECT * FROM rooms WHERE status = 'waiting' AND is_public = 1 AND created_at >= ? " +
      "ORDER BY created_at DESC LIMIT 30"
    )
    .bind(Date.now() - 30 * 60000)
    .all();
  return json({
    ok: true,
    rooms: (rows.results || [])
      .filter((r) => r.white_id !== user.id && r.black_id !== user.id)
      .map((r) => publicRoom(r, user.id)),
  });
}

async function handleMatchmaking(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  await expireWaitingRooms(db);
  if (!userPermissions(user).online && user.role !== "developer") {
    return fail(403, "你的联机权限已被关闭");
  }
  const body = (await readJson(request)) || {};
  const timeMinutes = [0, 3, 5, 10, 15, 30].includes(body.timeMinutes) ? body.timeMinutes : 0;
  const waiting = await db
    .prepare(
      "SELECT * FROM rooms WHERE status = 'waiting' AND is_public = 1 " +
      "AND created_at >= ? ORDER BY created_at ASC LIMIT 20"
    )
    .bind(Date.now() - 30 * 60000)
    .all();
  const rows = waiting.results || [];
  const own = rows.find((r) => r.white_id === user.id || r.black_id === user.id);
  if (own) return json({ ok: true, matched: false, room: publicRoom(own, user.id) });
  const others = rows.filter((r) => r.white_id !== user.id && r.black_id !== user.id);
  const target = others.find((r) => r.time_minutes === timeMinutes) || others[0];
  if (target) {
    const sideCol = !target.white_id ? "white" : "black";
    const claimNow = Date.now();
    const claim = await db.prepare(
      "UPDATE rooms SET " + sideCol + "_id = ?, " + sideCol + "_name = ?, status = 'active', last_move_at = ?, " +
      "updated_at = ?, version = version + 1 " +
      "WHERE id = ? AND status = 'waiting' AND " + sideCol + "_id IS NULL"
    ).bind(user.id, user.nickname, claimNow, claimNow, target.id).run();
    if (claim.meta && claim.meta.changes) {
      const fresh = await loadRoom(db, target.code);
      return json({ ok: true, matched: true, room: publicRoom(fresh || target, user.id) });
    }
    // 被别人抢先匹配，落到下面新建等待房
  }
  const limitErr = await checkRoomCreation(db, user);
  if (limitErr) return fail(429, limitErr);
  const side = Math.random() < 0.5 ? "white" : "black";
  const fields = { time_minutes: timeMinutes, created_by: user.id, is_public: 1, is_matchmaking: 1 };
  if (side === "white") { fields.white_id = user.id; fields.white_name = user.nickname; }
  else { fields.black_id = user.id; fields.black_name = user.nickname; }
  const row = await insertRoom(db, fields);
  if (!row) return fail(500, "匹配失败，稍后再试");
  return json({ ok: true, matched: false, room: publicRoom(row, user.id) });
}

async function handleSpectate(db, request, code) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const row = await loadRoom(db, code);
  if (!row) return fail(404, "房间不存在");
  if (row.white_id === user.id || row.black_id === user.id) {
    return roomResponse(row, user.id, request);
  }
  if (!row.is_public) return fail(403, "这是私人房间，不能观战");
  return roomResponse(row, -1, request, { spectator: true });
}

/* ---------------- 房间聊天（带审查） ---------------- */

/* 命中词只记录类别、不存原文，申诉时可核对类别 */
const CHAT_BANNED_CATEGORIES = [
  ["辱骂/脏话", ["傻逼", "煞笔", "sb", "nmsl", "cnm", "操你", "草你", "妈的"]],
  ["站外联系/广告", ["加微信", "加qq", "加q", "刷单"]],
  ["赌博", ["赌博", "博彩"]],
  ["色情", ["色情", "裸聊"]],
  ["作弊服务", ["代练", "外挂出售"]],
];
const BANNED_EN_SET = new Set([
  ...BANNED_EN,
  // cuss 里评级为 1 的核心脏词，手动补上
  "fuck", "fucking", "shit", "bitch", "asshole", "bastard",
  "dick", "pussy", "cunt", "motherfucker", "whore", "slut",
]);

/* 返回命中类别（不返回/不保存原文与命中词本身） */
function chatViolation(text) {
  const lower = text.toLowerCase().replace(/\s+/g, "");
  for (const [category, words] of CHAT_BANNED_CATEGORIES) {
    for (const word of words) {
      if (lower.includes(word)) return category;
    }
  }
  for (const word of BANNED_ZH) {
    if (lower.includes(word)) return "中文敏感词";
  }
  // 英文按词匹配，避免 class/analysis 这类误伤；短语做子串匹配
  const tokens = text.toLowerCase().match(/[a-z][a-z'-]*/g) || [];
  for (const token of tokens) {
    if (BANNED_EN_SET.has(token)) return "英文敏感词";
  }
  const spaced = " " + text.toLowerCase().replace(/\s+/g, " ") + " ";
  for (const word of BANNED_EN) {
    if (word.includes(" ") && spaced.includes(word)) return "英文敏感词";
  }
  if (/(1[3-9]\d{9})/.test(text)) return "联系方式（手机号）";
  if (/(https?:\/\/|www\.)/i.test(text)) return "链接";
  return null;
}

async function handleChatList(db, request, code) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const row = await loadRoom(db, code);
  if (!row) return fail(404, "房间不存在");
  const participant = row.white_id === user.id || row.black_id === user.id;
  if (!participant && !row.is_public) return fail(403, "私人房间聊天不可见");
  const rows = await db
    .prepare(
      "SELECT id, user_id, nickname, role, member, text, created_at FROM messages " +
      "WHERE room_code = ? AND deleted = 0 ORDER BY id DESC LIMIT 50"
    )
    .bind(code)
    .all();
  return json({ ok: true, messages: (rows.results || []).reverse() });
}

async function handleChatSend(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const text = String(body.text || "").trim().slice(0, 200);
  if (!text) return fail(400, "消息不能为空");
  const me = await db
    .prepare("SELECT role, member, chat_muted, chat_muted_until FROM users WHERE id = ?").bind(user.id).first();
  if (me.chat_muted && me.chat_muted_until && me.chat_muted_until <= Date.now()) {
    await db.prepare("UPDATE users SET chat_muted = 0, chat_muted_until = NULL WHERE id = ?").bind(user.id).run();
    me.chat_muted = 0;
  }
  if (me.chat_muted && me.role !== "developer") {
    return fail(403, "你已被禁言" + (me.chat_muted_until
      ? "，至 " + new Date(me.chat_muted_until).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""));
  }
  const violation = chatViolation(text);
  if (violation) {
    await deductViolation(db, user, "违规留言（类别：" + violation + "）");
    return fail(400, "消息未通过审查（类别：" + violation + "），信誉分 -2；原文不保存，申诉时请说明类别与时间");
  }
  if (me.role !== "developer") {
    const limit = me.member ? 200 : 50;
    const countRow = await db
      .prepare("SELECT COUNT(*) AS n FROM messages WHERE room_code = ? AND user_id = ?")
      .bind(code, user.id).first();
    if ((countRow.n || 0) >= limit) {
      return fail(429, `本局聊天已达上限（${limit} 条）` + (me.member ? "" : "，会员上限 200 条"));
    }
    const last = await db
      .prepare("SELECT created_at FROM messages WHERE room_code = ? AND user_id = ? ORDER BY id DESC LIMIT 1")
      .bind(code, user.id).first();
    if (last && Date.now() - last.created_at < 2000) {
      return fail(429, "发得太快了，慢一点");
    }
  }
  const inserted = await db
    .prepare(
      "INSERT INTO messages (room_code, user_id, nickname, role, member, text, created_at, deleted) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, 0)"
    )
    .bind(code, user.id, user.nickname, me.role || "user", me.member ? 1 : 0, text, Date.now())
    .run();
  return json({ ok: true, id: inserted.meta.last_row_id });
}

async function handleAdminMessages(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const rows = await db
    .prepare(
      "SELECT id, room_code, user_id, nickname, text, created_at, deleted FROM messages " +
      "ORDER BY id DESC LIMIT 50"
    )
    .all();
  return json({ ok: true, messages: rows.results || [] });
}

async function handleAdminDeleteMessage(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  await db.prepare("UPDATE messages SET deleted = 1 WHERE id = ?").bind(Number(id)).run();
  await adminLog(db, user.username, "删除聊天", "message#" + id, "");
  return json({ ok: true });
}

/* ---------------- 修改密码 ---------------- */

async function handleChangePassword(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  const pwErr = validatePassword(body.newPassword);
  if (pwErr) return fail(400, pwErr);
  const row = await db
    .prepare("SELECT salt, pass_hash, iterations FROM users WHERE id = ?").bind(user.id).first();
  const hash = await hashPassword(String(body.oldPassword || ""), row.salt, row.iterations);
  if (!safeEqual(hash, row.pass_hash)) return fail(401, "原密码不正确");
  const salt = randomHex(16);
  const newHash = await hashPassword(body.newPassword, salt, PBKDF2_ITERATIONS);
  await db.prepare("UPDATE users SET salt = ?, pass_hash = ?, iterations = ? WHERE id = ?")
    .bind(salt, newHash, PBKDF2_ITERATIONS, user.id).run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  const token = await createSession(db, user.id);
  return json({ ok: true, token });
}



async function handleRecoveryCode(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  const row = await db.prepare("SELECT salt, pass_hash, iterations FROM users WHERE id = ?").bind(user.id).first();
  const hash = await hashPassword(String(body.password || ""), row.salt, row.iterations);
  if (!safeEqual(hash, row.pass_hash)) return fail(401, "密码不正确");
  const recoveryCode = await issueRecoveryCode(db, user.id);
  return json({ ok: true, recoveryCode });
}

async function handleResetWithRecovery(db, request) {
  const rl = await rateLimit(db, request, "recovery", 5, 600000);
  if (rl) return fail(429, rl);
  const body = (await readJson(request)) || {};
  const pwErr = validatePassword(body.newPassword);
  if (pwErr) return fail(400, pwErr);
  const lower = String(body.username || "").trim().toLowerCase();
  await ensureAccountSchema(db);
  const user = await db.prepare(
    "SELECT id, username, banned, recovery_hash FROM users WHERE username_lower = ?"
  ).bind(lower).first();
  const given = await recoveryHash(body.recoveryCode);
  if (!user || !user.recovery_hash || !safeEqual(given, user.recovery_hash)) {
    return fail(401, "用户名或恢复码不正确");
  }
  if (user.banned) return fail(403, "该账号已被封禁。" + APPEAL_TEXT);
  const salt = randomHex(16);
  const newHash = await hashPassword(body.newPassword, salt, PBKDF2_ITERATIONS);
  await db.prepare("UPDATE users SET salt = ?, pass_hash = ?, iterations = ? WHERE id = ?")
    .bind(salt, newHash, PBKDF2_ITERATIONS, user.id).run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await db.prepare("DELETE FROM login_guard WHERE username_lower = ?").bind(lower).run().catch(() => {});
  const recoveryCode = await issueRecoveryCode(db, user.id);
  return json({ ok: true, recoveryCode });
}

/* 删除用户及关联数据（admin 删除与自助注销共用） */
async function deleteUserData(db, id) {
  const target = await db.prepare("SELECT username_lower FROM users WHERE id = ?").bind(Number(id)).first();
  await db.prepare("DELETE FROM messages WHERE room_code IN (SELECT code FROM rooms WHERE white_id = ? OR black_id = ?)")
    .bind(Number(id), Number(id)).run();
  await db.prepare("DELETE FROM rooms WHERE white_id = ? OR black_id = ?").bind(Number(id), Number(id)).run();
  await db.prepare("DELETE FROM messages WHERE user_id = ?").bind(Number(id)).run();
  await db.prepare("DELETE FROM notifications WHERE user_id = ?").bind(Number(id)).run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(Number(id)).run();
  await db.prepare("DELETE FROM user_data WHERE user_id = ?").bind(Number(id)).run();
  if (target) {
    await db.prepare("DELETE FROM login_guard WHERE username_lower = ?").bind(target.username_lower).run();
  }
  for (const sql of [
    "DELETE FROM friends WHERE user_id = ? OR friend_id = ?",
    "DELETE FROM dms WHERE from_id = ? OR to_id = ?",
    "DELETE FROM push_subscriptions WHERE user_id = ?",
    "DELETE FROM reports WHERE reporter_id = ? OR target_id = ?",
    "DELETE FROM activity_progress WHERE user_id = ?",
    "DELETE FROM user_titles WHERE user_id = ?",
    "DELETE FROM user_puzzle_done WHERE user_id = ?",
    "DELETE FROM suggestions WHERE user_id = ?",
    "DELETE FROM nnue_usage WHERE user_id = ?",
    "DELETE FROM elo_history WHERE user_id = ?",
    "DELETE FROM room_creations WHERE user_id = ?",
    "UPDATE users SET invited_by = NULL WHERE invited_by = ?",
    "DELETE FROM credit_log WHERE user_id = ?",
    "DELETE FROM moderation_flags WHERE user_id = ?",
  ]) {
    const binds = (sql.match(/\?/g) || []).length;
    await db.prepare(sql).bind(...Array(binds).fill(Number(id))).run().catch(() => {});
  }
  await db.prepare("DELETE FROM users WHERE id = ?").bind(Number(id)).run();
  return target;
}

async function handleDeleteAccount(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  if (user.role === "developer") return fail(403, "开发者账号不能自助注销");
  const body = (await readJson(request)) || {};
  if (String(body.confirmUsername || "").trim().toLowerCase() !== user.username.toLowerCase()) {
    return fail(400, "请输入你的用户名以确认注销");
  }
  const row = await db.prepare("SELECT salt, pass_hash, iterations FROM users WHERE id = ?").bind(user.id).first();
  const hash = await hashPassword(String(body.password || ""), row.salt, row.iterations);
  if (!safeEqual(hash, row.pass_hash)) return fail(401, "密码不正确");
  await deleteUserData(db, user.id);
  return json({ ok: true });
}

async function handleRoomCancel(db, request, code) {
  const { user, row, error } = await roomForParticipant(db, request, code);
  if (error) return error;
  if (row.status === "active") return fail(409, "对局已开始，不能取消房间（可以认输）");
  if (row.status === "finished") return fail(409, "对局已结束");
  await db.prepare("DELETE FROM messages WHERE room_code = ?").bind(code).run();
  await db.prepare("DELETE FROM rooms WHERE id = ?").bind(row.id).run();
  return json({ ok: true });
}


async function expireWaitingRooms(db) {
  const cutoff = Date.now() - WAITING_ROOM_TTL_MS;
  await db.prepare(
    "DELETE FROM messages WHERE room_code IN (SELECT code FROM rooms WHERE status = 'waiting' AND created_at < ?)"
  ).bind(cutoff).run();
  await db.prepare("DELETE FROM rooms WHERE status = 'waiting' AND created_at < ?").bind(cutoff).run();
}

/* ---------------- 通知中心 ---------------- */

let pushEnv = null;
async function notify(db, userId, type, title, body) {
  try {
    await db.prepare(
      "INSERT INTO notifications (user_id, type, title, body, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(Number(userId), type, title, body || "", Date.now()).run();
  } catch (e) { /* 通知失败不影响主操作 */ }
  try {
    if (pushEnv && pushEnv.VAPID_PRIVATE) {
      const subs = await db.prepare(
        "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?"
      ).bind(Number(userId)).all();
      for (const sub of subs.results || []) {
        try {
          const status = await sendPush(pushEnv, sub,
            JSON.stringify({ title, body: body || "" }));
          if (status === 404 || status === 410) {
            await db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(sub.id).run();
          }
        } catch (e) { /* 单条订阅失败不影响其余 */ }
      }
    }
  } catch (e) { /* 推送失败不影响主操作 */ }
}


/* 哨兵告警：新注册/新举报/异常标记 -> 开发者站内通知+推送（notify 内含推送） */
async function sentinelAlertsEnabled(db) {
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'sentinel_alerts'").first();
    if (!row) return true;
    const v = JSON.parse(row.value);
    return v.enabled !== false;
  } catch (e) { return true; }
}
async function sentinelAlert(db, kind, title, body, excludeUserId) {
  try {
    if (!(await sentinelAlertsEnabled(db))) return;
    const devs = await db.prepare("SELECT id FROM users WHERE role = 'developer'").all();
    for (const d of devs.results || []) {
      if (excludeUserId && d.id === excludeUserId) continue;
      await notify(db, d.id, "sentinel_" + kind, title, body);
    }
  } catch (e) { /* 告警失败不阻塞主流程 */ }
}
async function handleAdminAlerts(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") return json({ ok: true, enabled: await sentinelAlertsEnabled(db) });
  const body = (await readJson(request)) || {};
  const enabled = body.enabled !== false;
  await db.prepare("INSERT INTO settings (key, value) VALUES ('sentinel_alerts', ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify({ enabled })).run();
  await adminLog(db, user.username, "哨兵告警开关", "", enabled ? "开" : "关");
  return json({ ok: true, enabled });
}
async function handleAdminRealtime(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const now = Date.now();
  const today = startOfTodayBeijing(now);
  const c = async (sql, args) => {
    const r = await safeFirst(db, sql, args);
    return Number(r && r.n) || 0;
  };
  const [online, activeRooms, waitingRooms, registrations, games, reports, pendingFlags, dms, messages, openReports, totalUsers] = await Promise.all([
    c("SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE last_seen_at >= ?", [now - 180000]),
    c("SELECT COUNT(*) AS n FROM rooms WHERE status = 'active'"),
    c("SELECT COUNT(*) AS n FROM rooms WHERE status = 'waiting'"),
    c("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", [today]),
    c("SELECT COUNT(*) AS n FROM rooms WHERE created_at >= ?", [today]),
    c("SELECT COUNT(*) AS n FROM reports WHERE created_at >= ?", [today]),
    c("SELECT COUNT(*) AS n FROM moderation_flags WHERE status = 'pending'"),
    c("SELECT COUNT(*) AS n FROM dms WHERE created_at >= ?", [now - 3600000]),
    c("SELECT COUNT(*) AS n FROM messages WHERE created_at >= ?", [now - 3600000]),
    c("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    c("SELECT COUNT(*) AS n FROM users"),
  ]);
  return json({ ok: true, online, activeRooms, waitingRooms, totalUsers,
    today: { registrations, games, reports, pendingFlags, openReports },
    lastHour: { dms, messages }, serverTime: now,
    alertsEnabled: await sentinelAlertsEnabled(db) });
}
async function handleAdminUsersBatch(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const action = body.action;
  if (!["member", "notify", "mute", "ban"].includes(action)) return fail(400, "未知批量操作");
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
    .map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
  if (!ids.length) return fail(400, "请选择用户");
  const days = Math.max(0, Math.min(3650, Number(body.days) || 0));
  const hours = Math.max(0, Math.min(24 * 365, Number(body.hours) || (Number(body.minutes) ? Number(body.minutes) / 60 : (action === "ban" && days ? days * 24 : 0))));
  const title = String(body.title || "").trim().slice(0, 80);
  const text = String(body.body || "").trim().slice(0, 500);
  if (action === "notify" && !title) return fail(400, "通知标题不能为空");
  const results = [];
  for (const id of ids) {
    const target = await db.prepare("SELECT id, username, role, member, member_until FROM users WHERE id = ?")
      .bind(id).first().catch(() => null);
    if (!target) { results.push({ id, ok: false, error: "用户不存在" }); continue; }
    if (target.role === "developer" && (action === "ban" || action === "mute")) {
      results.push({ id, username: target.username, ok: false, error: "开发者账号跳过" }); continue;
    }
    if (id === user.id && action === "ban") {
      results.push({ id, username: target.username, ok: false, error: "不能封禁自己" }); continue;
    }
    try {
      if (action === "member") {
        const base = target.member && target.member_until && target.member_until > Date.now()
          ? target.member_until : Date.now();
        const until = days > 0 ? base + days * 86400000 : null;
        await db.prepare("UPDATE users SET member = 1, member_since = COALESCE(member_since, ?), member_until = ? WHERE id = ?")
          .bind(Date.now(), until, id).run();
        await notify(db, id, "member", "会员已开通",
          days > 0 ? "会员有效期至 " + new Date(until).toISOString().slice(0, 10) : "永久会员");
      } else if (action === "notify") {
        await notify(db, id, "admin", title, text);
      } else if (action === "mute") {
        const until = hours > 0 ? Date.now() + hours * 3600000 : null;
        await db.prepare("UPDATE users SET chat_muted = 1, chat_muted_until = ? WHERE id = ?")
          .bind(until, id).run();
        await notify(db, id, "mute", "你已被禁言",
          "房间聊天暂时不能发言" + (until ? "，至 " + new Date(until).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""));
      } else if (action === "ban") {
        const reason = String(body.reason || "违反社区规则").slice(0, 100);
        const until = hours > 0 ? Date.now() + hours * 3600000 : null;
        await db.prepare("UPDATE users SET banned = 1, ban_reason = ?, ban_until = ? WHERE id = ?")
          .bind(reason, until, id).run();
        await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
        await notify(db, id, "ban", "账号已被封禁",
          reason + (until ? "（至 " + new Date(until).toISOString().slice(0, 16).replace("T", " ") + " UTC）" : "（永久）") + "。" + APPEAL_TEXT);
      }
      results.push({ id, username: target.username, ok: true });
    } catch (e) {
      results.push({ id, username: target.username, ok: false, error: "操作失败" });
    }
  }
  const done = results.filter((r) => r.ok).length;
  await adminLog(db, user.username, "批量操作:" + action, done + "/" + ids.length + " 人",
    action === "member" ? (days > 0 ? days + " 天" : "永久") : action === "notify" ? title : hours > 0 ? hours + " 小时" : "永久");
  return json({ ok: true, action, done, total: ids.length, results });
}
/* 阈值模拟：按参数重算各规则命中数（只读预览，不写标记） */
async function simulateThresholds(db, p) {
  const now = Date.now();
  const rooms = await safeAll(db,
    "SELECT code, white_id, black_id, moves, result, reason, updated_at FROM rooms " +
    "WHERE status = 'finished' AND white_id IS NOT NULL AND black_id IS NOT NULL " +
    "AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1000", [now - 7 * 86400000]);
  let shortResign = 0;
  const pair = new Map();
  for (const r of rooms) {
    const plies = parseMoves(r).length;
    const resign = r.reason === "白方认输" || r.reason === "黑方认输";
    if (resign && plies >= 4 && plies < p.shortGamePlies) shortResign++;
    if (r.result === "1-0" || r.result === "0-1") {
      const w = r.result === "1-0" ? r.white_id : r.black_id;
      const l = r.result === "1-0" ? r.black_id : r.white_id;
      const k = w + ">" + l;
      if (!pair.has(k)) pair.set(k, []);
      pair.get(k).push(r.updated_at);
    }
  }
  let oneWay = 0;
  for (const times of pair.values()) {
    if (times.length >= p.sameOpponentGames &&
        Math.max(...times) - Math.min(...times) <= 86400000) oneWay += 2;
  }
  let bulkRegister = 0;
  const groups = await safeAll(db,
    "SELECT register_ip, COUNT(*) AS n FROM users WHERE register_ip IS NOT NULL " +
    "GROUP BY register_ip HAVING n >= ?", [Math.max(2, p.bulkRegisterCount)]);
  for (const g of groups) {
    const members = await safeAll(db,
      "SELECT id, created_at FROM users WHERE register_ip = ? ORDER BY created_at", [g.register_ip]);
    let hit = 0;
    for (let i = 0; i < members.length; i++) {
      const inWin = members.filter((m) => m.created_at >= members[i].created_at &&
        m.created_at < members[i].created_at + p.bulkRegisterWindowMin * 60000);
      hit = Math.max(hit, inWin.length);
    }
    if (hit >= p.bulkRegisterCount) bulkRegister += hit - 1;
  }
  const dmRow = await safeFirst(db,
    "SELECT COUNT(*) AS n FROM (SELECT from_id FROM dms WHERE created_at >= ? " +
    "GROUP BY from_id HAVING COUNT(*) >= ?)", [now - 3600000, p.dmPerHour]);
  return { shortResign, oneWay, bulkRegister, dmSpam: Number(dmRow && dmRow.n) || 0 };
}
const SIM_DEFAULTS = { shortGamePlies: 20, sameOpponentGames: 5, bulkRegisterCount: 3, bulkRegisterWindowMin: 60, dmPerHour: 90 };
async function handleAdminAlgorithmSimulate(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const raw = body.params || body || {};
  const clamp = (v, d, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.max(lo, Math.min(hi, Math.round(n))) : d;
  };
  const params = {
    shortGamePlies: clamp(raw.shortGamePlies, SIM_DEFAULTS.shortGamePlies, 5, 60),
    sameOpponentGames: clamp(raw.sameOpponentGames, SIM_DEFAULTS.sameOpponentGames, 2, 20),
    bulkRegisterCount: clamp(raw.bulkRegisterCount, SIM_DEFAULTS.bulkRegisterCount, 2, 20),
    bulkRegisterWindowMin: clamp(raw.bulkRegisterWindowMin, SIM_DEFAULTS.bulkRegisterWindowMin, 5, 10080),
    dmPerHour: clamp(raw.dmPerHour, SIM_DEFAULTS.dmPerHour, 5, 500),
  };
  const [current, simulated] = await Promise.all([
    simulateThresholds(db, SIM_DEFAULTS), simulateThresholds(db, params)]);
  return json({ ok: true, defaults: SIM_DEFAULTS, params, current, simulated });
}

async function handlePushSubscribe(db, request, env) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  if (request.method === "GET") {
    return json({ ok: true, publicKey: env.VAPID_PUBLIC || "" });
  }
  const body = (await readJson(request)) || {};
  if (body.action === "unsubscribe") {
    await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
      .bind(String(body.endpoint || ""), user.id).run();
    return json({ ok: true });
  }
  const sub = body.subscription || {};
  const keys = sub.keys || {};
  if (!sub.endpoint || !keys.p256dh || !keys.auth) return fail(400, "订阅信息不完整");
  const endpoint = String(sub.endpoint);
  let epUrl = null;
  try { epUrl = new URL(endpoint); } catch (e) { /* invalid */ }
  const pushHostOk = epUrl && epUrl.protocol === "https:" && (
    epUrl.hostname === "fcm.googleapis.com" ||
    epUrl.hostname.endsWith(".push.apple.com") ||
    epUrl.hostname === "updates.push.services.mozilla.com" ||
    epUrl.hostname.endsWith(".notify.windows.com"));
  if (!pushHostOk || endpoint.length > 1024 ||
      String(keys.p256dh).length > 200 || String(keys.auth).length > 100) {
    return fail(400, "订阅信息不完整");
  }
  const mine = await db.prepare(
    "SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ? AND endpoint <> ?"
  ).bind(user.id, endpoint).first();
  if (mine && mine.n >= 5) return fail(429, "推送订阅设备过多");
  await db.prepare(
    "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) " +
    "ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth " +
    "WHERE push_subscriptions.user_id = excluded.user_id"
  ).bind(user.id, endpoint, String(keys.p256dh), String(keys.auth), Date.now()).run();
  return json({ ok: true });
}

async function handleNotifications(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const rows = await db.prepare(
    "SELECT id, type, title, body, is_read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50"
  ).bind(user.id).all();
  const list = (rows.results || []).map((r) => ({
    id: r.id, type: r.type, title: r.title, body: r.body,
    read: Boolean(r.is_read), createdAt: r.created_at,
  }));
  return json({ ok: true, notifications: list, unread: list.filter((n) => !n.read).length });
}

async function handleNotificationsRead(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  await db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0")
    .bind(user.id).run();
  return json({ ok: true });
}

/* ---------------- 维护模式 ---------------- */
let maintenanceCache = { value: false, message: "", at: 0 };

async function getMaintenance(db) {
  if (Date.now() - maintenanceCache.at < 10000) return maintenanceCache;
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'maintenance'").first();
    const parsed = row ? JSON.parse(row.value) : {};
    const now = Date.now();
    const schedule = parsed.schedule || null;
    const inSchedule = Boolean(schedule && schedule.start <= now && now < schedule.end);
    maintenanceCache = {
      value: Boolean(parsed.on) || inSchedule,
      message: String((inSchedule && schedule.message) || parsed.message || ""),
      schedule: schedule && schedule.end > now ? schedule : null,
      at: now,
    };
  } catch (e) {
    maintenanceCache = { value: false, message: "", schedule: null, at: Date.now() };
  }
  return maintenanceCache;
}

async function handleAdminBroadcast(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const title = String(body.title || "").trim().slice(0, 80);
  const text = String(body.body || "").trim().slice(0, 500);
  if (!title) return fail(400, "通知标题不能为空");
  const rows = await db.prepare("SELECT id FROM users WHERE banned = 0").all();
  let sent = 0;
  for (const u of rows.results || []) {
    await notify(db, u.id, "broadcast", title, text);
    sent++;
  }
  await adminLog(db, user.username, "全站通知", sent + " 人", title);
  return json({ ok: true, sent });
}

async function handleAdminNotify(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const title = String(body.title || "").trim().slice(0, 80);
  const text = String(body.body || "").trim().slice(0, 500);
  if (!title) return fail(400, "通知标题不能为空");
  const ids = [...new Set((Array.isArray(body.userIds) ? body.userIds : [])
    .map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  if (!ids.length) return fail(400, "请选择接收用户");
  let sent = 0;
  for (const id of ids) {
    const exists = await db.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
    if (!exists) continue;
    await notify(db, id, "admin", title, text);
    sent++;
  }
  await adminLog(db, user.username, "定向通知", sent + " 人", title);
  return json({ ok: true, sent });
}


/* ---------------- 好友 / 举报 ---------------- */

async function handleFriends(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  if (request.method === "GET") {
    const rows = await db.prepare(
      "SELECT f.id, f.status, f.user_id, f.friend_id, u.username, u.nickname, u.role, u.member, u.elo, u.uid, u.show_online, u.equipped_title, " +
      "(SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at " +
      "FROM friends f JOIN users u ON u.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END " +
      "WHERE f.user_id = ? OR f.friend_id = ? ORDER BY f.created_at DESC"
    ).bind(user.id, user.id, user.id).all();
    const list = (rows.results || []).map((r) => ({
      id: r.id, status: r.status,
      direction: r.user_id === user.id ? "outgoing" : "incoming",
      userId: r.user_id === user.id ? r.friend_id : r.user_id,
      username: r.username, nickname: r.nickname, role: r.role,
      member: Boolean(r.member), elo: r.role === "developer" ? 676767 : r.elo, uid: r.uid || "", title: displayTitle(r), online: r.show_online === 0 ? null : Boolean(r.last_seen_at && Date.now() - r.last_seen_at < 180000),
    }));
    return json({ ok: true, friends: list });
  }
  const body = (await readJson(request)) || {};
  if (body.action === "add") {
    const name = String(body.username || "").trim();
    const target = await db.prepare(
      /^\d{6}$/.test(String(body.username || "").trim())
        ? "SELECT id, username FROM users WHERE uid = ?"
        : "SELECT id, username FROM users WHERE username_lower = ?")
      .bind(name.toLowerCase()).first();
    if (!target) return fail(404, "找不到这个用户");
    if (target.id === user.id) return fail(400, "不能加自己");
    const existing = await db.prepare(
      "SELECT id, status FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)"
    ).bind(user.id, target.id, target.id, user.id).first();
    if (existing) return fail(409, existing.status === "accepted" ? "已经是好友了" : "已发送过申请");
    if (user.role !== "developer") {
      const pend = await db.prepare(
        "SELECT COUNT(*) AS n FROM friends WHERE status = 'pending' AND user_id = ?"
      ).bind(user.id).first();
      if (pend && pend.n >= 30) return fail(429, "待处理的好友申请过多");
    }
    if (user.role !== "developer") {
      const cap = user.member ? 100 : 15;
      const cnt = await db.prepare(
        "SELECT COUNT(*) AS n FROM friends WHERE status = 'accepted' AND (user_id = ? OR friend_id = ?)"
      ).bind(user.id, user.id).first();
      if (cnt && cnt.n >= cap) {
        return fail(429, (user.member ? "会员" : "普通用户") + "好友上限 " + cap + " 人");
      }
    }
    await db.prepare("INSERT INTO friends (user_id, friend_id, status, created_at) VALUES (?, ?, 'pending', ?)")
      .bind(user.id, target.id, Date.now()).run();
    await notify(db, target.id, "friend", "好友申请", user.nickname + " 想加你为好友");
    return json({ ok: true });
  }
  if (body.action === "challenge") {
    const targetId = Number(body.userId);
    const code = String(body.code || "").toUpperCase();
    if (!targetId || targetId === user.id || !/^[A-Z0-9]{6}$/.test(code)) {
      return fail(400, "参数不完整");
    }
    const rel = await db.prepare(
      "SELECT id FROM friends WHERE status = 'accepted' AND " +
      "((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))"
    ).bind(user.id, targetId, targetId, user.id).first();
    if (!rel) return fail(403, "只能邀请好友对战");
    const room = await db.prepare(
      "SELECT id FROM rooms WHERE code = ? AND status = 'waiting' AND (white_id = ? OR black_id = ?)"
    ).bind(code, user.id, user.id).first();
    if (!room) return fail(400, "房间不存在或已开始");
    const recent = await db.prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'challenge' AND created_at >= ?"
    ).bind(targetId, Date.now() - 60000).first();
    if (recent && recent.n >= 5) return fail(429, "邀请太频繁，稍后再试");
    await notify(db, targetId, "challenge", "对战邀请",
      user.nickname + " 邀请你对战，邀请码 " + code + "，在联机页输入邀请码加入");
    return json({ ok: true });
  }
  if (body.action === "accept" || body.action === "remove") {
    const fid = Number(body.id);
    const row = await db.prepare("SELECT * FROM friends WHERE id = ?").bind(fid).first();
    if (!row || (row.user_id !== user.id && row.friend_id !== user.id)) return fail(404, "记录不存在");
    if (body.action === "accept") {
      if (row.friend_id !== user.id) return fail(403, "只有对方能同意");
      await db.prepare("UPDATE friends SET status = 'accepted' WHERE id = ?").bind(fid).run();
      await notify(db, row.user_id, "friend", "好友申请已通过", user.nickname + " 已同意你的好友申请");
    } else {
      await db.prepare("DELETE FROM friends WHERE id = ?").bind(fid).run();
    }
    return json({ ok: true });
  }
  return fail(400, "未知操作");
}

async function handleReport(db, request, ctx) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  const targetId = Number(body.targetId);
  const reason = String(body.reason || "").trim().slice(0, 200);
  if (!targetId) return fail(400, "举报对象无效");
  if (targetId === user.id) return fail(400, "不能举报自己");
  if (!reason) return fail(400, "请填写举报原因");
  const target = await db.prepare("SELECT id FROM users WHERE id = ?").bind(targetId).first();
  if (!target) return fail(404, "用户不存在");
  const recent = await db.prepare(
    "SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ?"
  ).bind(user.id, Date.now() - 86400000).first();
  if (recent && recent.n >= 10) return fail(429, "今天举报次数已达上限");
  const ins = await db.prepare(
    "INSERT INTO reports (reporter_id, target_id, reason, context, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)"
  ).bind(user.id, targetId, reason, String(body.context || "").slice(0, 200), Date.now()).run();
  await sentinelAlert(db, "report", "哨兵告警：新举报", "@" + user.username + " 举报了 user#" + targetId + "：" + reason, user.id);
  // 新举报自动 AI 预审：失败绝不阻塞举报成功
  try {
    const cfg = await loadAiConfig(db);
    if (cfg.apiKey && cfg.autoReportReview) {
      let reportId = ins.meta && ins.meta.last_row_id;
      if (!reportId) {
        const row = await db.prepare(
          "SELECT id FROM reports WHERE reporter_id = ? AND target_id = ? ORDER BY id DESC LIMIT 1"
        ).bind(user.id, targetId).first().catch(() => null);
        reportId = row && row.id;
      }
      if (reportId) {
        const job = (async () => {
          const report = await db.prepare("SELECT * FROM reports WHERE id = ?")
            .bind(reportId).first().catch(() => null);
          if (report) await reviewReport(db, cfg, report, "system");
        })().catch(() => {});
        if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(job);
        else await job;
      }
    }
  } catch (e) { /* 预审失败忽略 */ }
  return json({ ok: true });
}

async function handleAdminReports(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") {
    const rows = await db.prepare(
      "SELECT r.*, a.username AS reporter_name, b.username AS target_name FROM reports r " +
      "JOIN users a ON a.id = r.reporter_id JOIN users b ON b.id = r.target_id " +
      "ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 100"
    ).all();
    for (const r of rows.results || []) {
      if (r.ai_review) { try { r.ai_review = JSON.parse(r.ai_review); } catch (e) { r.ai_review = null; } }
    }
    return json({ ok: true, reports: rows.results || [] });
  }
  const body = (await readJson(request)) || {};
  const action = ["warn", "mute", "ban", "close", "open"].includes(body.action)
    ? body.action : (body.status === "open" ? "open" : "close");
  const report = await db.prepare("SELECT id, target_id, status FROM reports WHERE id = ?")
    .bind(Number(body.id)).first();
  if (!report) return fail(404, "举报不存在");
  if (action !== "open" && report.status !== "open") return fail(409, "举报已处理");
  const targetId = report.target_id;
  if (action === "warn") {
    await notify(db, targetId, "warn", "违规警告",
      "你的行为被举报并经开发者确认属实，请遵守社区规则。信誉分 -5。" + APPEAL_TEXT);
    await applyCredit(db, targetId, -5, "举报处理：警告");
  } else if (action === "mute") {
    const until = Date.now() + 24 * 3600000;
    await db.prepare("UPDATE users SET chat_muted = 1, chat_muted_until = ? WHERE id = ?")
      .bind(until, targetId).run();
    await notify(db, targetId, "mute", "你已被禁言",
      "举报处理：禁言 24 小时，信誉分 -10。" + APPEAL_TEXT);
    await applyCredit(db, targetId, -10, "举报处理：禁言");
  } else if (action === "ban") {
    await applyCredit(db, targetId, -100, "重大违规：举报处理封禁", { forceZero: true, skipNotify: true });
    await db.prepare("UPDATE users SET banned = 1, ban_reason = ?, ban_until = NULL WHERE id = ?")
      .bind("重大违规（举报处理）", targetId).run();
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId).run();
    await notify(db, targetId, "ban", "账号已被封禁",
      "重大违规，永久封禁，信誉分清零。" + APPEAL_TEXT);
  }
  await db.prepare("UPDATE reports SET status = ? WHERE id = ?")
    .bind(action === "open" ? "open" : "closed", Number(body.id)).run();
  await adminLog(db, user.username, "处理举报", "report#" + body.id, action);
  return json({ ok: true });
}

async function handleAdminCleanup(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const now = Date.now();
  let deleted = 0;
  if (body.target === "sessions") {
    const r = await db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();
    deleted = r.meta?.changes || 0;
  } else if (body.target === "rooms") {
    const r = await db.prepare(
      "DELETE FROM rooms WHERE status = 'finished' AND updated_at < ?"
    ).bind(now - 30 * 86400000).run();
    deleted = r.meta?.changes || 0;
  } else if (body.target === "messages") {
    const r = await db.prepare("DELETE FROM messages WHERE created_at < ?")
      .bind(now - 90 * 86400000).run();
    deleted = r.meta?.changes || 0;
  } else if (body.target === "ip_events") {
    const r = await db.prepare("DELETE FROM ip_events WHERE created_at < ?")
      .bind(now - 86400000).run();
    deleted = r.meta?.changes || 0;
  } else {
    return fail(400, "未知清理目标");
  }
  await adminLog(db, user.username, "数据清理", body.target, "删除 " + deleted + " 条");
  return json({ ok: true, deleted });
}

async function handleAdminMaintenance(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") {
    maintenanceCache.at = 0;
    const m = await getMaintenance(db);
    return json({ ok: true, maintenance: m.value, message: m.message, schedule: m.schedule });
  }
  const body = (await readJson(request)) || {};
  let schedule = null;
  if (body.schedule && body.schedule.start && body.schedule.end) {
    const start = Number(body.schedule.start);
    const end = Number(body.schedule.end);
    if (!(end > start)) return fail(400, "维护结束时间必须晚于开始时间");
    schedule = { start, end, message: String(body.schedule.message || "").slice(0, 200) };
  }
  const value = JSON.stringify({
    on: Boolean(body.on),
    message: String(body.message || "").slice(0, 200),
    schedule,
  });
  await db.prepare(
    "INSERT INTO settings (key, value) VALUES ('maintenance', ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(value).run();
  maintenanceCache.at = 0;
  const m = await getMaintenance(db);
  await adminLog(db, user.username, "维护设置", "", value);
  return json({ ok: true, maintenance: m.value, message: m.message, schedule: m.schedule });
}

/* ---------------- 活动 / 头衔 ---------------- */

const TITLES = {
  early_bird: "早起的棋手有兵吃！",
  community: "社区贡献达人",
  invite: "棋友召集人",
  checkin: "天天见",
  member: "会员",
  developer: "开发者",
};
const ACTIVITY_DEFAULTS = {
  early: { enabled: true, start: Date.UTC(2026, 11, 26, 16, 0, 0), end: Date.UTC(2027, 0, 17, 15, 59, 59) },
  community: { enabled: true, start: Date.UTC(2026, 11, 26, 16, 0, 0), end: Date.UTC(2027, 0, 17, 15, 59, 59) },
  invite: { enabled: true, start: Date.UTC(2026, 11, 26, 16, 0, 0), end: Date.UTC(2027, 0, 17, 15, 59, 59) },
  checkin: { enabled: true, start: Date.UTC(2026, 11, 26, 16, 0, 0), end: Date.UTC(2027, 0, 17, 15, 59, 59) },
};

/* 谜题服务端校验表：与 assets/js/app.js 的 PUZZLES 一一对应（下标即 puzzleIdx），
   由脚本从前端题库生成：[fen] = 无标准解的一步将杀题（服务端重放验将杀）；
   [fen, "uci uci ..."] = 带标准解（全序列，含黑方应招）。
   改题库时必须同步重生成此表，tests/api.test.mjs 有一致性核对。 */
const PUZZLE_CHECKS = [
  ["6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/Q3K3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/1R2K3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/1Q2K3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/2R1K3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/2Q1K3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/3RK3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/3QK3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/K3Q3 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/4K2Q w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/R3K3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/Q3K3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/1R2K3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/1Q2K3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/2R1K3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/2Q1K3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/3RK3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/3QK3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/K3R3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/K3Q3 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/4KR2 w - - 0 1"],
  ["7k/6pp/8/8/8/8/8/4KQ2 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/2R1K3 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/2Q1K3 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/3RK3 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/3QK3 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/K3R3 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/K3Q3 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/4KR2 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/4KQ2 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/4K1R1 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/4K1Q1 w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/4K2R w - - 0 1"],
  ["k7/pp6/8/8/8/8/8/4K2Q w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/Q3K3 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/3RK3 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/3QK3 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/K3R3 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/K3Q3 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/4KR2 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/4KQ2 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/4K1R1 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/4K1Q1 w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/4K2R w - - 0 1"],
  ["1k6/ppp5/8/8/8/8/8/4K2Q w - - 0 1"],
  ["r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1"],
  ["7k/5Qpp/8/8/8/8/8/6K1 w - - 0 1"],
  ["6k1/5ppp/8/8/8/8/8/3Q2K1 w - - 0 1"],
  ["5k2/3Rppp1/6p1/5rN1/8/8/8/K7 w - - 0 1","d7d8"],
  ["5k2/4ppp1/8/2K1n3/7R/3P4/8/8 w - - 0 1","h4h8"],
  ["8/1n3Kpk/8/4P3/8/1R6/1P6/8 w - - 0 1","b3h3"],
  ["6b1/5r1k/5P2/5K2/8/1B6/3R4/8 w - - 0 1","d2h2"],
  ["7k/5K2/7p/8/2p2P2/8/7R/8 w - - 0 1","h2h6"],
  ["2R5/1k6/ppp1Q3/1b6/8/5K2/8/8 w - - 0 1","e6d7"],
  ["4k1n1/4pp2/3p4/8/6Q1/8/6PK/8 w - - 0 1","g4c8"],
  ["2k5/1ppp3p/8/1n6/8/5Q2/2P3K1/8 w - - 0 1","f3f8"],
  ["5R2/5rpk/6p1/3Q4/8/4K3/8/8 w - - 0 1","d5h1"],
  ["5K1k/6p1/8/4r3/6Q1/8/3P4/8 w - - 0 1","g4g7"],
  ["8/4pK1k/4P3/6pp/8/8/4Q3/8 w - - 0 1","e2h5"],
  ["8/2B3pp/4Kpkp/5ppp/2n1P3/8/8/8 w - - 0 1","e4f5"],
  ["8/4ppp1/2K1pkp1/4ppn1/5P2/8/3B4/8 w - - 0 1","f4g5"],
  ["8/2pp4/3kpK2/2ppn3/1N3P2/2p5/8/8 w - - 0 1","f4e5"],
  ["kr6/1p6/pK2N3/2P5/1p6/8/8/8 w - - 0 1","e6c7"],
  ["3N1kn1/4p1p1/1p6/7B/8/8/8/3K4 w - - 0 1","d8e6"],
  ["n2N4/kn6/pp6/8/8/8/1KB5/8 w - - 0 1","d8c6"],
  ["4K1kq/5ppp/5B2/5N2/8/2p5/8/8 w - - 0 1","f5e7"],
  ["kn6/pp6/N7/3P4/8/K7/8/8 w - - 0 1","a6c7"],
  ["6nk/6pp/P7/6N1/8/7K/8/8 w - - 0 1","g5f7"],
  ["2k5/P1pp4/8/5n2/P7/8/4P3/6K1 w - - 0 1","a7a8q"],
  ["3k4/2pp1P2/1b6/8/3R4/5K2/8/8 w - - 0 1","f7f8q"],
  ["k7/ppK5/4p3/r2B4/8/2P5/8/8 w - - 0 1","d5b7"],
  ["5n1k/5Kpp/8/8/8/2B1p3/7N/8 w - - 0 1","c3g7"],
  ["5K1k/7p/5bp1/8/5N1B/8/5P2/8 w - - 0 1","h4f6"],
  ["kb6/p7/3N4/8/2B5/8/8/4K3 w - - 0 1","c4d5"],
  ["4n2k/5Pp1/3Q3p/8/2p5/2K5/8/8 w - - 0 1","f7e8q h8h7 d6g6"],
  ["r2k4/2pp4/2P5/8/8/7R/3R2K1/8 w - - 0 1","d2d7 d8c8 h3h8"],
  ["1kn5/pp1R4/8/6p1/8/1R6/8/2K5 w - - 0 1","d7b7 b8a8 b7b8"],
  ["1k6/ppp5/8/3r4/4R3/2B2P2/5K2/8 w - - 0 1","e4e8 d5d8 e8d8"],
  ["B4k2/1Q2ppp1/8/3P4/2q5/6K1/3P4/8 w - - 0 1","b7b8 c4c8 b8c8"],
  ["6k1/3P2pp/5p1q/8/8/3KR2P/8/8 w - - 0 1","d7d8q g8f7 d8e8"],
  ["5k2/3rppp1/8/8/8/1R6/6BK/8 w - - 0 1","b3b8 d7d8 b8d8"],
  ["8/7k/5Kp1/8/P6r/8/3R3R/8 w - - 0 1","h2h4 h7g8 d2d8"],
  ["7k/5K1p/4n1p1/8/2p5/3P4/3Q2N1/8 w - - 0 1","d2c3 e6g7 c3g7"],
  ["8/6nk/4Q1pp/8/6Nn/6p1/8/7K w - - 0 1","g4f6 h7h8 e6g8"],
  ["k7/p2K4/1p4P1/r7/Q7/8/8/8 w - - 0 1","a4c6 a8b8 c6c8"],
  ["1k1K4/rpp1Q3/p7/8/1N6/8/8/8 w - - 0 1","e7c7 b8a8 c7c8"],
  ["k7/pp1R4/3Rn3/8/3P4/7K/8/8 w - - 0 1","d7d8 e6d8 d6d8"],
  ["k7/ppK5/8/2R5/8/R7/8/8 w - - 0 1","a3a7 a8a7 c5a5"],
  ["k7/1p6/p7/3r4/1R2Q3/8/5K2/8 w - - 0 1","e4d5 a8b8 d5b7"],
  ["6k1/6p1/1N3pKP/8/8/3B4/8/8 w - - 0 1","h6g7 f6f5 d3c4"],
  ["7k/8/3Q2pp/2P5/6b1/6B1/8/6K1 w - - 0 1","d6g6 h6h5 g3e5"],
  ["k7/2K5/pp6/pP3R2/8/8/2P5/8 w - - 0 1","c7b6 a8b8 f5f8"],
  ["8/qpkp4/1n1R1p2/P2P4/8/3p3K/8/8 w - - 0 1","a5b6 c7d6 b6a7"],
  ["8/3Nk1q1/5p2/Pp1pP3/1Nb5/8/8/1K6 w - - 0 1","e5f6 e7d7 f6g7"],
  ["r1k5/1b6/P7/pR6/P1p5/K2pp3/8/8 w - - 0 1","a6b7 c8b8 b7a8q"],
  ["8/6pq/1p4k1/3B4/1p6/4K3/5P2/8 w - - 0 1","d5e4 g6f7 e4h7"],
  ["7Q/8/3k4/4p3/3P4/q5p1/4P3/6K1 w - - 0 1","h8f8 d6c7 f8a3"],
  ["8/6q1/8/2B2p1p/p5k1/8/3P4/1KR5 w - - 0 1","c1g1 g4f4 g1g7"],
  ["8/8/R2p4/3k2q1/8/pP2p2P/8/1K6 w - - 0 1","a6a5 d5c6 a5g5"],
  ["8/6R1/8/4p3/2p4k/K1p1P3/8/7q w - - 0 1","g7h7 h4g5 h7h1"],
  ["3Q4/3p4/r2p2N1/7P/6k1/2p5/8/4r1BK w - - 0 1","d8h4 g4f5 h4e1"],
  ["2r5/8/1p6/8/1p2k2r/7p/Q6P/K7 w - - 0 1","a2e6 e4d4 e6c8"],
  ["8/1r5p/4k1p1/p1P5/2P4Q/8/7K/8 w - - 0 1","h4e4 e6d7 e4b7"],
  ["6k1/5N2/3p2pp/P3p2p/5Bq1/8/8/1K6 w - - 0 1","f7h6 g8f8 h6g4"],
  ["4N3/p5p1/p3k2p/2P4q/8/1K4p1/8/8 w - - 0 1","e8g7 e6d7 g7h5"],
  ["8/p7/4k2p/2p5/N2Bp3/3qp2K/P7/8 w - - 0 1","a4c5 e6e7 c5d3"],
  ["3N4/1p6/8/q1k2p2/1p4p1/1p6/4KP2/8 w - - 0 1","d8b7 c5b6 b7a5"],
  ["6k1/p7/2N2p2/1p1q4/6P1/3p4/2PK2R1/8 w - - 0 1","c6e7 g8f8 e7d5"],
  ["8/k7/1r1N1R1p/1p6/8/1P5K/8/8 w - - 0 1","d6c8 a7a8 c8b6"],
  ["3R1Nr1/2p5/4p3/Pp2k3/8/BK1p4/8/8 w - - 0 1","f8d7 e5d5 d8g8"],
  ["8/1p2r1p1/1k6/4N3/p3R1P1/N1p5/8/3K4 w - - 0 1","e5c4 b6a7 e4e7"],
  ["8/2k1p3/1r2Q3/7p/3np2p/4N3/6P1/6K1 w - - 0 1","e3d5 c7b8 e6b6"],
  ["8/3p3p/8/3k4/8/P2p1pq1/1P4N1/2K3R1 w - - 0 1","g2e3 d5c6 g1g3"],
  ["2RB2q1/4Rn1p/7p/8/1P3k2/8/8/7K w - - 0 1","d8c7 f7d6 c8g8"],
  ["8/5qB1/1p2N3/2PB1k1p/8/8/2K4P/8 w - - 0 1","e6d4 f5g6 d5f7"],
  ["4q2Q/5k1p/8/1N2P3/4p3/8/8/7K w - - 0 1","b5d6 f7e6 h8e8"]
];

function uciOfEngineMove(m) {
  const FILES = "abcdefgh";
  return FILES[m.fc] + (8 - m.fr) + FILES[m.mv.c] + (8 - m.mv.r) +
    (m.mv.promote ? String(m.mv.promote).toLowerCase() : "");
}

/* 验证上报的走法序列（UCI 数组，含黑方应招）：
   - 带标准解：与标准解逐手一致（升变后缀可省略，兼容只报 coord 的客户端）；
   - 无标准解（一步将杀题）：恰好一手、合法且将杀。
   返回 true/false；moves 缺失由调用方按旧客户端降级处理。 */
function verifyPuzzleMoves(idx, moves) {
  const entry = PUZZLE_CHECKS[idx];
  if (!entry || !Array.isArray(moves) || moves.length === 0 || moves.length > 16) return false;
  const norm = moves.map((m) => String(m || "").trim().toLowerCase());
  if (norm.some((m) => !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m))) return false;
  if (entry[1]) {
    const solution = entry[1].split(" ");
    if (norm.length !== solution.length) return false;
    return norm.every((m, i) => m === solution[i] ||
      (m.length === 4 && solution[i].length === 5 && solution[i].startsWith(m)));
  }
  if (norm.length !== 1) return false;
  const st = Engine.stateFromFEN(entry[0]);
  if (!st) return false;
  const move = Engine.legalMoves(st).find((m) => {
    const uci = uciOfEngineMove(m);
    return uci === norm[0] ||
      (norm[0].length === 4 && uci.length === 5 && uci.startsWith(norm[0]));
  });
  if (!move) return false;
  const next = Engine.applyMove(st, move);
  return Engine.legalMoves(next).length === 0 && Engine.quickInCheck(next.board, next.turn);
}

function displayTitle(row) {
  const key = row && row.equipped_title;
  if (!key || !TITLES[key]) return null;
  if (key === "member" && !row.member) return null;
  if (key === "developer" && row.role !== "developer") return null;
  return { key, name: TITLES[key] };
}

let activitySchemaReady = false;
async function ensureActivitySchema(db) {
  if (activitySchemaReady) return;
  const stmts = [
    "CREATE TABLE IF NOT EXISTS user_titles (user_id INTEGER NOT NULL, title_key TEXT NOT NULL, earned_at INTEGER NOT NULL, UNIQUE(user_id, title_key))",
    "CREATE TABLE IF NOT EXISTS activity_progress (user_id INTEGER PRIMARY KEY, ai_games INTEGER NOT NULL DEFAULT 0, puzzles INTEGER NOT NULL DEFAULT 0, online_games INTEGER NOT NULL DEFAULT 0, claimed_early INTEGER NOT NULL DEFAULT 0, claimed_early_online INTEGER NOT NULL DEFAULT 0, claimed_community INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS user_puzzle_done (user_id INTEGER NOT NULL, puzzle_idx INTEGER NOT NULL, UNIQUE(user_id, puzzle_idx))",
    "CREATE TABLE IF NOT EXISTS suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL)",
    "ALTER TABLE users ADD COLUMN equipped_title TEXT",
    "ALTER TABLE users ADD COLUMN invited_by INTEGER",
    "ALTER TABLE users ADD COLUMN invite_reward_granted INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE activity_progress ADD COLUMN claimed_invite INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE activity_progress ADD COLUMN claimed_checkin INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE activity_progress ADD COLUMN checkin_streak INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE activity_progress ADD COLUMN checkin_last TEXT",
    "ALTER TABLE user_puzzle_done ADD COLUMN created_at INTEGER",
    "CREATE TABLE IF NOT EXISTS nnue_usage (user_id INTEGER NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id, day))",
  ];
  for (const sql of stmts) {
    try { await db.prepare(sql).run(); } catch (e) { /* 已存在或测试假库，忽略 */ }
  }
  activitySchemaReady = true;
}

let announcementSchemaReady = false;
async function ensureAnnouncementSchema(db) {
  if (announcementSchemaReady) return;
  try { await db.prepare("ALTER TABLE announcements ADD COLUMN image_url TEXT").run(); } catch (e) { /* 已存在或测试假库，忽略 */ }
  announcementSchemaReady = true;
}
function cleanAnnouncementImage(v) {
  const s = String(v || "").trim().slice(0, 500);
  if (!s) return null;
  if (/^https:\/\/[^\s"'<>]+$/.test(s)) return s;
  if (/^assets\/[A-Za-z0-9._\-/]+$/.test(s) && !s.includes("..")) return s;
  return null;
}

async function getActivityConfig(db) {
  const cfg = JSON.parse(JSON.stringify(ACTIVITY_DEFAULTS));
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'activities'").first();
    const parsed = row ? JSON.parse(row.value) : null;
    if (parsed) {
      for (const k of ["early", "community", "invite", "checkin"]) {
        if (parsed[k]) {
          if (typeof parsed[k].enabled === "boolean") cfg[k].enabled = parsed[k].enabled;
          if (Number(parsed[k].start)) cfg[k].start = Number(parsed[k].start);
          if (Number(parsed[k].end)) cfg[k].end = Number(parsed[k].end);
        }
      }
    }
  } catch (e) { /* 用默认配置 */ }
  return cfg;
}

function activityOpen(cfg, key) {
  const now = Date.now();
  return Boolean(cfg[key].enabled && cfg[key].start <= now && now <= cfg[key].end);
}

async function loadProgress(db, userId) {
  await db.prepare("INSERT OR IGNORE INTO activity_progress (user_id) VALUES (?)").bind(userId).run();
  const row = await db.prepare("SELECT * FROM activity_progress WHERE user_id = ?").bind(userId).first();
  return row || { user_id: userId, ai_games: 0, puzzles: 0, online_games: 0,
    claimed_early: 0, claimed_early_online: 0, claimed_community: 0,
    claimed_invite: 0, claimed_checkin: 0, checkin_streak: 0, checkin_last: null };
}

async function grantMemberDays(db, userId, days) {
  const cur = await db.prepare("SELECT member, member_until FROM users WHERE id = ?").bind(userId).first();
  if (cur && cur.member && !cur.member_until) return null; // 永久会员不降级
  const base = cur && cur.member && cur.member_until && cur.member_until > Date.now()
    ? cur.member_until : Date.now();
  const until = base + days * 86400000;
  await db.prepare(
    "UPDATE users SET member = 1, member_since = COALESCE(member_since, ?), member_until = ? WHERE id = ?"
  ).bind(Date.now(), until, userId).run();
  return until;
}

// 受邀注册奖励：被邀请人 7 天会员，只发一次（标记列原子抢占，防重复）
async function grantInviteeReward(db, userId) {
  try {
    const cfg = await getActivityConfig(db);
    if (!activityOpen(cfg, "invite")) return null;
  } catch (e) { return null; }
  try {
    const r = await db.prepare(
      "UPDATE users SET invite_reward_granted = 1 WHERE id = ? AND invited_by IS NOT NULL AND COALESCE(invite_reward_granted, 0) = 0"
    ).bind(userId).run();
    if (!r.meta || !r.meta.changes) return null;
  } catch (e) { return null; }
  const until = await grantMemberDays(db, userId, 7);
  await notify(db, userId, "activity", "受邀注册奖励",
    "7 天会员已到账" + (until ? "，有效期至 " + new Date(until).toISOString().slice(0, 10) : "（永久会员不变）"));
  return until;
}

async function grantTitle(db, userId, key) {
  await db.prepare("INSERT OR IGNORE INTO user_titles (user_id, title_key, earned_at) VALUES (?, ?, ?)")
    .bind(userId, key, Date.now()).run();
}

async function activityState(db, user) {
  await grantInviteeReward(db, user.id); // 存量被邀请人懒补发
  const cfg = await getActivityConfig(db);
  const progress = await loadProgress(db, user.id);
  const suggRows = await db.prepare(
    "SELECT id, body, status, created_at FROM suggestions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
  ).bind(user.id).all();
  const suggestions = suggRows.results || [];
  const validCount = suggestions.filter((x) => x.status === "valid").length;
  const titleRows = await db.prepare(
    "SELECT title_key, earned_at FROM user_titles WHERE user_id = ? ORDER BY earned_at"
  ).bind(user.id).all();
  const owned = (titleRows.results || []).map((r) => ({ key: r.title_key, name: TITLES[r.title_key] || r.title_key, earnedAt: r.earned_at }));
  if (user.member) owned.push({ key: "member", name: TITLES.member });
  if (user.role === "developer") owned.push({ key: "developer", name: TITLES.developer });
  let inviteCount = 0;
  try {
    const inv = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE invited_by = ?")
      .bind(user.id).first();
    inviteCount = inv ? inv.n : 0;
  } catch (e) { /* 列未建时为 0 */ }
  const oldUser = user.created_at < cfg.early.start;
  const registeredInWindow = user.created_at >= cfg.early.start && user.created_at <= cfg.early.end;
  return {
    uid: user.uid || "",
    config: cfg,
    progress: {
      aiGames: progress.ai_games || 0, puzzles: progress.puzzles || 0,
      onlineGames: progress.online_games || 0,
    },
    claimed: {
      early: Boolean(progress.claimed_early),
      earlyOnline: Boolean(progress.claimed_early_online),
      community: Boolean(progress.claimed_community),
      invite: Boolean(progress.claimed_invite),
      checkin: Boolean(progress.claimed_checkin),
    },
    inviteCount,
    checkinStreak: progress.checkin_streak || 0,
    checkinLast: progress.checkin_last || null,
    checkedInToday: progress.checkin_last === beijingDay(Date.now()),
    oldUser,
    canClaim: {
      early: activityOpen(cfg, "early") && !progress.claimed_early &&
        (oldUser || (registeredInWindow && progress.ai_games >= 3 && progress.puzzles >= 5)),
      earlyOnline: activityOpen(cfg, "early") && !progress.claimed_early_online &&
        (oldUser || (progress.claimed_early && progress.online_games >= 1)),
      community: activityOpen(cfg, "community") && !progress.claimed_community &&
        suggestions.length >= 2 && validCount >= 1,
      invite: activityOpen(cfg, "invite") && !progress.claimed_invite && inviteCount >= 1,
      checkin: activityOpen(cfg, "checkin") && !progress.claimed_checkin &&
        (progress.checkin_streak || 0) >= 7,
    },
    suggestions: suggestions.map((x) => ({ id: x.id, body: x.body, status: x.status, createdAt: x.created_at })),
    suggestionCounts: { total: suggestions.length, valid: validCount },
    titles: owned,
    equippedTitle: displayTitle(user),
  };
}

async function handleActivity(db, request) {
  const cfg = await getActivityConfig(db);
  const user = await authUser(db, request);
  if (!user) return json({ ok: true, loggedIn: false, config: cfg });
  const state = await activityState(db, user);
  return json({ ok: true, loggedIn: true, ...state });
}

async function handleActivityProgress(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  const cfg = await getActivityConfig(db);
  if (body.type === "puzzle") {
    const idx = Number(body.puzzleIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= PUZZLE_CHECKS.length) {
      return fail(400, "谜题编号无效");
    }
    /* 服务端验证走法序列，验证通过才记进度（活动奖励的依据）；
       旧客户端不带 moves：降级不记、不报错；走法错误同样不记。 */
    if (!Array.isArray(body.moves) || body.moves.length === 0) {
      return json({ ok: true, counted: false, verified: false, reason: "moves_required" });
    }
    if (!verifyPuzzleMoves(idx, body.moves)) {
      return json({ ok: true, counted: false, verified: false, reason: "moves_mismatch" });
    }
    if (!activityOpen(cfg, "early")) {
      return json({ ok: true, counted: false, verified: true });
    }
    await loadProgress(db, user.id);
    const r = await db.prepare(
      "INSERT OR IGNORE INTO user_puzzle_done (user_id, puzzle_idx, created_at) VALUES (?, ?, ?)"
    ).bind(user.id, idx, Date.now()).run();
    const cnt = await db.prepare(
      "SELECT COUNT(*) AS n FROM user_puzzle_done WHERE user_id = ?"
    ).bind(user.id).first();
    await db.prepare("UPDATE activity_progress SET puzzles = ? WHERE user_id = ?")
      .bind(cnt ? cnt.n : 0, user.id).run();
    return json({
      ok: true, counted: Boolean(r.meta && r.meta.changes),
      verified: true, puzzles: cnt ? cnt.n : 0,
    });
  }
  if (!activityOpen(cfg, "early")) return json({ ok: true, counted: false });
  await loadProgress(db, user.id);
  if (body.type === "ai_game") {
    if (!(Number(body.moves) >= 10)) return json({ ok: true, counted: false });
    await db.prepare(
      "UPDATE activity_progress SET ai_games = MIN(ai_games + 1, 999) WHERE user_id = ?"
    ).bind(user.id).run();
    return json({ ok: true, counted: true });
  }
  return fail(400, "未知进度类型");
}

async function handleActivityClaim(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  const which = body.activity;
  const state = await activityState(db, user);
  const col = { early: "claimed_early", earlyOnline: "claimed_early_online", community: "claimed_community", invite: "claimed_invite", checkin: "claimed_checkin" }[which];
  if (!col) return fail(400, "未知活动");
  if (state.claimed[which]) return fail(409, "已经领取过了");
  if (!state.canClaim[which]) return fail(403, "还没达到领取条件");
  const r = await db.prepare(
    "UPDATE activity_progress SET " + col + " = 1 WHERE user_id = ? AND " + col + " = 0"
  ).bind(user.id).run();
  if (!r.meta || !r.meta.changes) return fail(409, "已经领取过了");
  let days = 0;
  let titleKey = null;
  if (which === "early") { days = 7; titleKey = "early_bird"; }
  if (which === "earlyOnline") { days = 3; }
  if (which === "community") { days = 7; titleKey = "community"; }
  if (which === "invite") { days = 7; titleKey = "invite"; }
  if (which === "checkin") { days = 7; titleKey = "checkin"; }
  const until = await grantMemberDays(db, user.id, days);
  if (titleKey) await grantTitle(db, user.id, titleKey);
  await notify(db, user.id, "activity", "活动奖励已到账",
    days + " 天会员" + (titleKey ? " + 头衔「" + TITLES[titleKey] + "」" : "") +
    (until ? "，会员有效期至 " + new Date(until).toISOString().slice(0, 10) : "（永久会员不变）"));
  await adminLog(db, user.username, "活动领取", which, days + " 天" + (titleKey ? " + " + titleKey : ""));
  return json({ ok: true, days, title: titleKey ? { key: titleKey, name: TITLES[titleKey] } : null, memberUntil: until });
}

async function handleActivityCheckin(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const cfg = await getActivityConfig(db);
  if (!activityOpen(cfg, "checkin")) return fail(403, "每日打卡活动未开启或已结束");
  const progress = await loadProgress(db, user.id);
  const today = beijingDay(Date.now());
  const yesterday = beijingDay(Date.now() - 86400000);
  if (progress.checkin_last === today) {
    return json({ ok: true, checkedIn: true, already: true, streak: progress.checkin_streak || 0 });
  }
  const streak = progress.checkin_last === yesterday ? (progress.checkin_streak || 0) + 1 : 1;
  await db.prepare("UPDATE activity_progress SET checkin_streak = ?, checkin_last = ? WHERE user_id = ?")
    .bind(streak, today, user.id).run();
  return json({ ok: true, checkedIn: true, already: false, streak });
}

async function handleActivitySuggest(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const cfg = await getActivityConfig(db);
  if (!activityOpen(cfg, "community")) return fail(403, "社区意见收集活动未开启或已结束");
  const body = (await readJson(request)) || {};
  const text = String(body.body || "").trim();
  if (text.length < 10) return fail(400, "建议至少 10 个字");
  if (text.length > 500) return fail(400, "建议最多 500 个字");
  const suggestViolation = chatViolation(text);
  if (suggestViolation) {
    await deductViolation(db, user, "违规留言（类别：" + suggestViolation + "）");
    return fail(400, "建议未通过审查（类别：" + suggestViolation + "），信誉分 -2；原文不保存，申诉时请说明类别与时间");
  }
  const cnt = await db.prepare(
    "SELECT COUNT(*) AS n FROM suggestions WHERE user_id = ?"
  ).bind(user.id).first();
  if (cnt && cnt.n >= 20) return fail(429, "建议提交已达上限（20 条）");
  await db.prepare("INSERT INTO suggestions (user_id, body, status, created_at) VALUES (?, ?, 'pending', ?)")
    .bind(user.id, text, Date.now()).run();
  return json({ ok: true });
}

async function handleEquipTitle(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  const body = (await readJson(request)) || {};
  const key = body.titleKey ? String(body.titleKey) : null;
  if (key) {
    if (!TITLES[key]) return fail(400, "头衔不存在");
    if (key === "member" && !user.member) return fail(403, "还不是会员");
    if (key === "developer" && user.role !== "developer") return fail(403, "不是开发者");
    if (key !== "member" && key !== "developer") {
      const own = await db.prepare(
        "SELECT title_key FROM user_titles WHERE user_id = ? AND title_key = ?"
      ).bind(user.id, key).first();
      if (!own) return fail(403, "还没获得这个头衔");
    }
  }
  await db.prepare("UPDATE users SET equipped_title = ? WHERE id = ?").bind(key, user.id).run();
  return json({ ok: true, equippedTitle: key ? { key, name: TITLES[key] } : null });
}

async function handleAdminActivities(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") {
    return json({ ok: true, config: await getActivityConfig(db) });
  }
  const body = (await readJson(request)) || {};
  const cfg = await getActivityConfig(db);
  for (const k of ["early", "community"]) {
    if (body[k]) {
      if (typeof body[k].enabled === "boolean") cfg[k].enabled = body[k].enabled;
      if (Number(body[k].start)) cfg[k].start = Number(body[k].start);
      if (Number(body[k].end)) cfg[k].end = Number(body[k].end);
      if (!(cfg[k].end > cfg[k].start)) return fail(400, "活动结束时间必须晚于开始时间");
    }
  }
  await db.prepare(
    "INSERT INTO settings (key, value) VALUES ('activities', ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(JSON.stringify(cfg)).run();
  await adminLog(db, user.username, "活动设置", "", JSON.stringify(cfg));
  return json({ ok: true, config: cfg });
}

async function handleAdminSuggestions(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") {
    const rows = await db.prepare(
      "SELECT s.id, s.user_id, s.body, s.status, s.created_at, u.username, u.nickname " +
      "FROM suggestions s JOIN users u ON u.id = s.user_id " +
      "ORDER BY (s.status = 'pending') DESC, s.created_at DESC LIMIT 200"
    ).all();
    return json({ ok: true, suggestions: rows.results || [] });
  }
  const body = (await readJson(request)) || {};
  const status = ["valid", "invalid", "pending"].includes(body.status) ? body.status : null;
  if (!status || !Number(body.id)) return fail(400, "参数不完整");
  const row = await db.prepare("SELECT user_id FROM suggestions WHERE id = ?").bind(Number(body.id)).first();
  if (!row) return fail(404, "建议不存在");
  await db.prepare("UPDATE suggestions SET status = ? WHERE id = ?").bind(status, Number(body.id)).run();
  if (status === "valid") {
    await notify(db, row.user_id, "activity", "建议被认定为有效",
      "你的建议已被开发者认定为有效，可去活动页领取社区贡献奖励");
  }
  await adminLog(db, user.username, "审核建议", "suggestion#" + body.id, status);
  return json({ ok: true });
}



/* ---------------- 信誉度 / 异常检测 ----------------
   信誉分 0-100，默认 100。扣分跨档自动处罚（开发者豁免）：
   <90 警告 / <80 再次警告 / <60 封 1 天 / <40 封 7 天 / <20 封 30 天 / <=0 永久封禁。
   异常对局与异常账号由检测标记进待审列表，admin 确认后才扣分。 */

const APPEAL_TEXT =
  "申诉联系：Reddit u/MotionLab-Physics、GitHub 仓库 xieyuke2026-cpu/ykxchess、邮箱 ykxstudio@muse.ai。" +
  " Appeal: Reddit u/MotionLab-Physics, GitHub xieyuke2026-cpu/ykxchess, email ykxstudio@muse.ai.";
const CREDIT_BAN_DAYS = [0, 0, 1, 7, 30, 0]; // 按档位 0-5，5 为永久

function creditLevel(credit) {
  if (credit <= 0) return 5;
  if (credit < 20) return 4;
  if (credit < 40) return 3;
  if (credit < 60) return 2;
  if (credit < 80) return 1;
  return 0;
}

let creditSchemaReady = false;
async function ensureCreditSchema(db) {
  if (creditSchemaReady) return;
  const stmts = [
    "ALTER TABLE users ADD COLUMN credit INTEGER NOT NULL DEFAULT 100",
    "ALTER TABLE users ADD COLUMN credit_penalty_level INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN credit_recovered_day TEXT",
    "ALTER TABLE users ADD COLUMN register_ip TEXT",
    "CREATE TABLE IF NOT EXISTS credit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_credit_log_user ON credit_log (user_id, created_at)",
    "CREATE TABLE IF NOT EXISTS moderation_flags (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, deduct INTEGER NOT NULL DEFAULT 5, status TEXT NOT NULL DEFAULT 'pending', dedupe_key TEXT UNIQUE, created_at INTEGER NOT NULL, resolved_at INTEGER)",
    "ALTER TABLE moderation_flags ADD COLUMN room_code TEXT",
    "ALTER TABLE moderation_flags ADD COLUMN ai_review TEXT",
    "ALTER TABLE moderation_flags ADD COLUMN ai_review_at INTEGER",
    "ALTER TABLE reports ADD COLUMN ai_review TEXT",
    "ALTER TABLE reports ADD COLUMN ai_review_at INTEGER",
  ];
  for (const sql of stmts) {
    try { await db.prepare(sql).run(); } catch (e) { /* 已存在或测试假库，忽略 */ }
  }
  creditSchemaReady = true;
}

async function loadCreditRow(db, userId) {
  return db.prepare(
    "SELECT id, role, banned, ban_until, COALESCE(credit, 100) AS credit, " +
    "COALESCE(credit_penalty_level, 0) AS credit_penalty_level, credit_recovered_day " +
    "FROM users WHERE id = ?"
  ).bind(Number(userId)).first();
}

/* 每日恢复：无违规日子每天 +1（上限 100），懒结算。信誉清零（重大违规）不恢复。 */
async function settleCreditRecovery(db, userId) {
  try {
    const row = await loadCreditRow(db, userId);
    if (!row || row.role === "developer") return row;
    const today = beijingDay(Date.now());
    if (!row.credit_recovered_day) {
      await db.prepare("UPDATE users SET credit_recovered_day = ? WHERE id = ?")
        .bind(today, row.id).run();
      return row;
    }
    if (row.credit_recovered_day >= today || row.credit <= 0 || row.credit >= 100) {
      if (row.credit_recovered_day < today) {
        await db.prepare("UPDATE users SET credit_recovered_day = ? WHERE id = ?")
          .bind(today, row.id).run();
      }
      return row;
    }
    const days = Math.floor(
      (Date.parse(today + "T00:00:00Z") - Date.parse(row.credit_recovered_day + "T00:00:00Z")) / 86400000
    );
    const gain = Math.max(0, Math.min(days, 100 - row.credit));
    const next = row.credit + gain;
    await db.prepare(
      "UPDATE users SET credit = ?, credit_penalty_level = ?, credit_recovered_day = ? WHERE id = ?"
    ).bind(next, creditLevel(next), today, row.id).run();
    if (gain > 0) {
      await db.prepare("INSERT INTO credit_log (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)")
        .bind(row.id, gain, "每日恢复", Date.now()).run();
    }
    row.credit = next;
    row.credit_penalty_level = creditLevel(next);
    return row;
  } catch (e) { return null; }
}

/* 调整信誉分并按阶梯处罚。delta 可正可负；opts.forceZero 清零；opts.skipNotify 跳过处罚通知（调用方自发）。 */
async function applyCredit(db, userId, delta, reason, opts) {
  opts = opts || {};
  try {
    await settleCreditRecovery(db, userId);
    const row = await loadCreditRow(db, userId);
    if (!row || row.role === "developer") return null;
    const before = row.credit;
    const after = opts.forceZero ? 0 : Math.max(0, Math.min(100, before + delta));
    const realDelta = after - before;
    const oldLevel = row.credit_penalty_level || 0;
    const newLevel = creditLevel(after);
    const storedLevel = realDelta > 0 ? newLevel : Math.max(oldLevel, newLevel);
    await db.prepare("UPDATE users SET credit = ?, credit_penalty_level = ? WHERE id = ?")
      .bind(after, storedLevel, row.id).run();
    if (realDelta !== 0) {
      await db.prepare("INSERT INTO credit_log (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)")
        .bind(row.id, realDelta, String(reason || "信誉调整").slice(0, 200), Date.now()).run();
    }
    const crossedWarn = realDelta < 0 && ((before >= 90 && after < 90) || (before >= 80 && after < 80));
    if (realDelta < 0 && (crossedWarn || newLevel > oldLevel)) {
      if (newLevel <= 1) {
        if (!opts.skipNotify) {
          await notify(db, row.id, "credit", "信誉警告",
            "你的信誉分已降至 " + after + (after < 80
              ? "，已低于 80，请遵守社区规则，继续违规降至 60 以下将封禁 1 天。"
              : "，已低于 90 进入警告档，请遵守社区规则，继续违规将再次警告直至封禁。") +
            " Credit score " + after + ": please follow the community rules; further violations may lead to a ban." + APPEAL_TEXT);
        }
      } else if (newLevel > oldLevel) {
        const days = CREDIT_BAN_DAYS[newLevel];
        const until = newLevel >= 5 ? null : Date.now() + days * 86400000;
        await db.prepare("UPDATE users SET banned = 1, ban_reason = ?, ban_until = ? WHERE id = ?")
          .bind("信誉分过低（" + after + "）", until, row.id).run();
        await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id).run();
        if (!opts.skipNotify) {
          await notify(db, row.id, "ban", "账号已被封禁",
            "信誉分降至 " + after + "，" + (until
              ? "封禁 " + days + " 天（至 " + new Date(until).toISOString().slice(0, 16).replace("T", " ") + " UTC）"
              : "永久封禁") + "。" + APPEAL_TEXT);
        }
        await adminLog(db, "system", "信誉阶梯封禁", "user#" + row.id,
          "credit " + before + " -> " + after + (until ? " 至 " + new Date(until).toISOString() : " 永久"));
      }
    }
    return { before, after, level: newLevel };
  } catch (e) { return null; }
}

/* 违规留言被审查拦截：每次 -2，每人每天最多扣 10（防误伤刷爆），开发者豁免 */
async function deductViolation(db, user, source) {
  if (!user || user.role === "developer") return;
  try {
    const row = await db.prepare(
      "SELECT COALESCE(SUM(-delta), 0) AS used FROM credit_log " +
      "WHERE user_id = ? AND reason LIKE '违规留言%' AND created_at >= ?"
    ).bind(user.id, startOfTodayBeijing(Date.now())).first();
    const used = row ? row.used : 0;
    if (used >= 10) return;
    await applyCredit(db, user.id, -Math.min(2, 10 - used), source || "违规留言");
  } catch (e) { /* 信誉表异常不阻塞拦截本身 */ }
}

async function handleMyCredit(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录已过期，请重新登录");
  await settleCreditRecovery(db, user.id);
  const row = await loadCreditRow(db, user.id).catch(() => null);
  const credit = user.role === "developer" ? 100 : (row ? row.credit : 100);
  let log = [];
  try {
    const rows = await db.prepare(
      "SELECT delta, reason, created_at FROM credit_log WHERE user_id = ? ORDER BY id DESC LIMIT 20"
    ).bind(user.id).all();
    log = (rows.results || []).map((r) => ({ delta: r.delta, reason: r.reason, createdAt: r.created_at }));
  } catch (e) { /* 表未建时为空 */ }
  return json({
    ok: true, credit, level: creditLevel(credit), log,
    appeal: {
      reddit: "https://www.reddit.com/user/MotionLab-Physics",
      github: "https://github.com/xieyuke2026-cpu/ykxchess",
      email: "ykxstudio@muse.ai",
    },
  });
}

async function handleAdminCredit(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const delta = Number(body.delta);
  if (!Number.isInteger(delta) || delta === 0 || delta < -100 || delta > 100) {
    return fail(400, "调整值需为 -100 到 100 的非零整数");
  }
  const target = await db.prepare("SELECT id, role FROM users WHERE id = ?").bind(Number(id)).first();
  if (!target) return fail(404, "用户不存在");
  if (target.role === "developer") return fail(400, "开发者信誉豁免，不能调整");
  const reason = "管理员调整" + (body.reason ? "：" + String(body.reason).slice(0, 100) : "");
  const r = await applyCredit(db, Number(id), delta, reason);
  await adminLog(db, user.username, "调整信誉", "user#" + id,
    delta + (r ? "（" + r.before + " -> " + r.after + "）" : ""));
  return json({ ok: true, credit: r ? r.after : null });
}

/* ---- 异常检测：只标记待审，不自动扣分 ---- */

async function addFlag(db, userId, kind, detail, deduct, dedupeKey, roomCode) {
  try {
    const r = await db.prepare(
      "INSERT OR IGNORE INTO moderation_flags (user_id, kind, detail, deduct, status, dedupe_key, created_at, room_code) " +
      "VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)"
    ).bind(Number(userId), kind, String(detail).slice(0, 300), deduct, dedupeKey, Date.now(), roomCode || null).run();
    if (!(r.meta && r.meta.changes)) return 0;
    if (r.meta.last_row_id) return r.meta.last_row_id;
    const row = await db.prepare("SELECT id FROM moderation_flags WHERE dedupe_key = ?")
      .bind(dedupeKey).first().catch(() => null);
    return row ? row.id : 0;
  } catch (e) { return 0; }
}

async function scanAnomalies(db) {
  const createdIds = [];
  let addFlagId = 0;
  const now = Date.now();
  const weekAgo = now - 7 * 86400000;
  // 信誉恢复顺带结算
  try {
    const low = await db.prepare(
      "SELECT id FROM users WHERE COALESCE(credit, 100) < 100 AND COALESCE(credit, 100) > 0 LIMIT 200"
    ).all();
    for (const u of low.results || []) await settleCreditRecovery(db, u.id);
  } catch (e) { /* 忽略 */ }

  // 异常对局：短局认输（计分局 <10 步认输）、同对手短时间多局单向胜负
  try {
    const rooms = await db.prepare(
      "SELECT id, code, white_id, black_id, moves, result, reason, created_at, updated_at FROM rooms " +
      "WHERE status = 'finished' AND white_id IS NOT NULL AND black_id IS NOT NULL AND updated_at >= ? " +
      "ORDER BY updated_at DESC LIMIT 500"
    ).bind(weekAgo).all();
    const pairGames = new Map();
    for (const r of rooms.results || []) {
      const plies = parseMoves(r).length;
      const resignSide = r.reason === "白方认输" ? r.white_id
        : r.reason === "黑方认输" ? r.black_id : null;
      if (resignSide && plies >= 4 && plies < 20) {
        if ((addFlagId = await addFlag(db, resignSide, "abnormal_game",
          "短局认输：房间 " + r.code + " 仅 " + plies + " 步认输（计分局）", 5,
          "short_resign:" + r.code, r.code))) createdIds.push(addFlagId);
      }
      if (r.result === "1-0" || r.result === "0-1") {
        const winner = r.result === "1-0" ? r.white_id : r.black_id;
        const loser = r.result === "1-0" ? r.black_id : r.white_id;
        const key = winner + ">" + loser;
        if (!pairGames.has(key)) pairGames.set(key, []);
        pairGames.get(key).push(r);
      }
    }
    for (const [key, games] of pairGames) {
      if (games.length < 5) continue;
      const [winner, loser] = key.split(">").map(Number);
      const span = Math.max(...games.map((g) => g.updated_at)) - Math.min(...games.map((g) => g.updated_at));
      if (span > 86400000) continue;
      const day = beijingDay(Math.max(...games.map((g) => g.updated_at)));
      if ((addFlagId = await addFlag(db, loser, "abnormal_game",
        "同对手单向输赢：24 小时内对 user#" + winner + " 连输 " + games.length + " 局", 5,
        "oneway:" + loser + ":" + winner + ":" + day, games[0].code))) createdIds.push(addFlagId);
      if ((addFlagId = await addFlag(db, winner, "abnormal_game",
        "同对手单向输赢：24 小时内对 user#" + loser + " 连赢 " + games.length + " 局", 5,
        "oneway:" + winner + ":" + loser + ":" + day, games[0].code))) createdIds.push(addFlagId);
    }
  } catch (e) { /* 检测失败不阻塞 */ }

  // 异常账号：同 IP 多注册、邀请环/同 IP 邀请、新号高频私信或举报
  try {
    const ipGroups = await db.prepare(
      "SELECT register_ip, COUNT(*) AS n FROM users WHERE register_ip IS NOT NULL " +
      "GROUP BY register_ip HAVING n >= 3"
    ).all();
    for (const g of ipGroups.results || []) {
      const members = await db.prepare(
        "SELECT id, created_at FROM users WHERE register_ip = ? ORDER BY created_at"
      ).bind(g.register_ip).all();
      const list = members.results || [];
      const span = list.length ? list[list.length - 1].created_at - list[0].created_at : 0;
      if (span > 7 * 86400000) continue;
      for (const m of list.slice(1)) {
        if ((addFlagId = await addFlag(db, m.id, "abnormal_account",
          "同 IP 短时间多注册（共 " + g.n + " 个账号）", 10,
          "same_ip:" + m.id + ":" + g.n))) createdIds.push(addFlagId);
      }
    }
  } catch (e) { /* register_ip 列未建时跳过 */ }
  try {
    const invited = await db.prepare(
      "SELECT u.id, u.invited_by, u.register_ip AS ip, v.register_ip AS inviter_ip, v.invited_by AS inviter_invited_by " +
      "FROM users u JOIN users v ON v.id = u.invited_by WHERE u.invited_by IS NOT NULL LIMIT 500"
    ).all();
    for (const r of invited.results || []) {
      if (r.inviter_invited_by === r.id) {
        if ((addFlagId = await addFlag(db, r.id, "abnormal_account",
          "邀请环：与邀请人 user#" + r.invited_by + " 互邀", 10, "invite_ring:" + r.id))) createdIds.push(addFlagId);
      } else if (r.ip && r.inviter_ip && r.ip === r.inviter_ip) {
        if ((addFlagId = await addFlag(db, r.id, "abnormal_account",
          "同 IP 邀请：与邀请人 user#" + r.invited_by + " 注册 IP 相同", 10,
          "invite_same_ip:" + r.id))) createdIds.push(addFlagId);
      }
    }
  } catch (e) { /* 忽略 */ }
  try {
    const fresh = await db.prepare(
      "SELECT id FROM users WHERE created_at >= ? LIMIT 200"
    ).bind(now - 86400000).all();
    for (const u of fresh.results || []) {
      const dms = await db.prepare(
        "SELECT COUNT(*) AS n FROM dms WHERE from_id = ? AND created_at >= ?"
      ).bind(u.id, now - 3600000).first().catch(() => null);
      const reps = await db.prepare(
        "SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at >= ?"
      ).bind(u.id, now - 3600000).first().catch(() => null);
      if (dms && dms.n >= 30) {
        if ((addFlagId = await addFlag(db, u.id, "abnormal_account",
          "新号高频私信：1 小时内 " + dms.n + " 条", 10,
          "fresh_dm:" + u.id + ":" + beijingDay(now)))) createdIds.push(addFlagId);
      }
      if (reps && reps.n >= 5) {
        if ((addFlagId = await addFlag(db, u.id, "abnormal_account",
          "新号高频举报：1 小时内 " + reps.n + " 次", 10,
          "fresh_report:" + u.id + ":" + beijingDay(now)))) createdIds.push(addFlagId);
      }
    }
  } catch (e) { /* 忽略 */ }

  // 刷分强化 + 引擎嫌疑代理指标 + ELO 暴涨（后两者只标记人工复盘，拟扣 0）
  // 后端无引擎逐手比对：用限时局时钟消耗估算平均每步用时，结合胜率与局长，
  // 只作统计特征提示，绝不自动扣分，确认标记也不扣分。
  try {
    const rooms = await db.prepare(
      "SELECT code, white_id, black_id, moves, result, reason, time_minutes, " +
      "white_ms, black_ms, created_at, updated_at FROM rooms " +
      "WHERE status = 'finished' AND white_id IS NOT NULL AND black_id IS NOT NULL " +
      "AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1000"
    ).bind(now - 30 * 86400000).all();
    const directed = new Map(); // winner>loser -> {wins, short, plies, latest, code}
    const timed = new Map(); // userId -> {games, wins, plies, secPerMoveSum, moves, opponents:Set, code}
    for (const r of rooms.results || []) {
      const plies = parseMoves(r).length;
      if (r.result === "1-0" || r.result === "0-1") {
        const winner = r.result === "1-0" ? r.white_id : r.black_id;
        const loser = r.result === "1-0" ? r.black_id : r.white_id;
        if (r.updated_at >= weekAgo) {
          const key = winner + ">" + loser;
          if (!directed.has(key)) {
            directed.set(key, { winner, loser, wins: 0, short: 0, plies: 0,
              latest: 0, code: r.code });
          }
          const d = directed.get(key);
          d.wins++; d.plies += plies;
          if (plies < 20) d.short++;
          if (r.updated_at > d.latest) { d.latest = r.updated_at; d.code = r.code; }
        }
      }
      if (r.time_minutes > 0 && plies >= 10) {
        const sides = [
          { id: r.white_id, opp: r.black_id, remain: r.white_ms,
            ownMoves: Math.ceil(plies / 2), won: r.result === "1-0" },
          { id: r.black_id, opp: r.white_id, remain: r.black_ms,
            ownMoves: Math.floor(plies / 2), won: r.result === "0-1" },
        ];
        for (const side of sides) {
          if (!side.ownMoves) continue;
          const consumedSec = Math.max(0,
            (r.time_minutes * 60000 - (side.remain || 0)) / 1000);
          if (!timed.has(side.id)) {
            timed.set(side.id, { games: 0, wins: 0, plies: 0, consumedSec: 0,
              ownMoves: 0, opponents: new Set(), code: r.code });
          }
          const t = timed.get(side.id);
          t.games++; if (side.won) t.wins++;
          t.plies += plies; t.consumedSec += consumedSec;
          t.ownMoves += side.ownMoves; t.opponents.add(side.opp);
        }
      }
    }
    const weekIdx = Math.floor(now / (7 * 86400000));
    for (const d of directed.values()) {
      const reverse = directed.get(d.loser + ">" + d.winner);
      const avgPlies = d.wins ? d.plies / d.wins : 0;
      if (d.wins >= 6 && !reverse && (d.short >= 3 || avgPlies < 24)) {
        if ((addFlagId = await addFlag(db, d.loser, "abnormal_game",
          "疑似刷分喂分：7 天内对 user#" + d.winner + " 连输 " + d.wins +
          " 局（短局 " + d.short + " 局，平均 " + Math.round(avgPlies) + " 步）", 5,
          "farm:" + d.loser + ":" + d.winner + ":" + weekIdx, d.code))) createdIds.push(addFlagId);
        if ((addFlagId = await addFlag(db, d.winner, "abnormal_game",
          "疑似刷分：7 天内对 user#" + d.loser + " 连赢 " + d.wins +
          " 局（短局 " + d.short + " 局，平均 " + Math.round(avgPlies) + " 步）", 5,
          "farm:" + d.winner + ":" + d.loser + ":" + weekIdx, d.code))) createdIds.push(addFlagId);
      }
    }
    for (const [uid, t] of timed) {
      const winRate = t.games ? t.wins / t.games : 0;
      const avgPlies = t.games ? t.plies / t.games : 0;
      const secPerMove = t.ownMoves ? t.consumedSec / t.ownMoves : 999;
      if (t.games >= 5 && winRate >= 0.8 && avgPlies >= 28 &&
          secPerMove <= 4 && t.opponents.size >= 3) {
        if ((addFlagId = await addFlag(db, uid, "manual_review",
          "引擎嫌疑统计特征（需人工复盘，不自动扣分）：近 30 天限时局 " +
          t.games + " 局胜 " + t.wins + " 局，平均 " + Math.round(avgPlies) +
          " 步，平均每步用时约 " + secPerMove.toFixed(1) + " 秒", 0,
          "engine_suspect:" + uid + ":" + weekIdx, t.code))) createdIds.push(addFlagId);
      }
    }
  } catch (e) { /* 检测失败不阻塞 */ }
  try {
    const hist = await db.prepare(
      "SELECT user_id, elo FROM elo_history WHERE created_at >= ? " +
      "ORDER BY created_at ASC LIMIT 5000"
    ).bind(weekAgo).all();
    const first = new Map(), counts = new Map();
    for (const r of hist.results || []) {
      if (!first.has(r.user_id)) first.set(r.user_id, r.elo);
      counts.set(r.user_id, (counts.get(r.user_id) || 0) + 1);
    }
    const weekIdx = Math.floor(now / (7 * 86400000));
    for (const [uid, startElo] of first) {
      if ((counts.get(uid) || 0) < 8) continue;
      const u = await db.prepare(
        "SELECT elo, role FROM users WHERE id = ?").bind(uid).first().catch(() => null);
      if (!u || u.role === "developer") continue;
      const gain = (u.elo || 1200) - startElo;
      if (gain >= 250) {
        if ((addFlagId = await addFlag(db, uid, "manual_review",
          "ELO 短期暴涨（需人工复盘，不自动扣分）：7 天内 +" + gain +
          "（" + startElo + " → " + u.elo + "）", 0,
          "elo_surge:" + uid + ":" + weekIdx))) createdIds.push(addFlagId);
      }
    }
  } catch (e) { /* elo_history 不存在时跳过 */ }

  // 批量注册：同一注册来源哈希短时间多账号（滑动窗口）
  try {
    const groups = await db.prepare(
      "SELECT register_ip, COUNT(*) AS n FROM users WHERE register_ip IS NOT NULL " +
      "GROUP BY register_ip HAVING n >= 3"
    ).all();
    for (const g of groups.results || []) {
      const members = await db.prepare(
        "SELECT id, created_at FROM users WHERE register_ip = ? ORDER BY created_at"
      ).bind(g.register_ip).all();
      const list = members.results || [];
      let flagged = null;
      for (let i = 0; i < list.length && !flagged; i++) {
        const inHour = list.filter((m) =>
          m.created_at >= list[i].created_at &&
          m.created_at < list[i].created_at + 3600000);
        const inDay = list.filter((m) =>
          m.created_at >= list[i].created_at &&
          m.created_at < list[i].created_at + 86400000);
        if (inHour.length >= 3) flagged = { window: inHour, label: "1 小时内" };
        else if (inDay.length >= 4) flagged = { window: inDay, label: "24 小时内" };
      }
      if (!flagged) continue;
      for (const m of flagged.window.slice(1)) {
        if ((addFlagId = await addFlag(db, m.id, "abnormal_account",
          "批量注册嫌疑：同一注册来源" + flagged.label + "注册 " +
          flagged.window.length + " 个账号", 10,
          "ip_burst:" + m.id + ":" + beijingDay(flagged.window[0].created_at)))) createdIds.push(addFlagId);
      }
    }
  } catch (e) { /* register_ip 列未建时跳过 */ }

  // 私信高频（不限新号）：短时大量私信且收件人分散 / 总量异常
  try {
    const spam = await db.prepare(
      "SELECT from_id, COUNT(*) AS n, COUNT(DISTINCT to_id) AS recipients " +
      "FROM dms WHERE created_at >= ? GROUP BY from_id " +
      "HAVING n >= 90 OR (n >= 40 AND recipients >= 5)"
    ).bind(now - 3600000).all();
    for (const r of spam.results || []) {
      if ((addFlagId = await addFlag(db, r.from_id, "abnormal_account",
        "私信高频：1 小时内发送 " + r.n + " 条，涉及 " + r.recipients + " 位收件人", 5,
        "dm_spam:" + r.from_id + ":" + beijingDay(now)))) createdIds.push(addFlagId);
    }
    const repSpam = await db.prepare(
      "SELECT reporter_id, COUNT(*) AS n FROM reports WHERE created_at >= ? " +
      "GROUP BY reporter_id HAVING n >= 8"
    ).bind(now - 3600000).all();
    for (const r of repSpam.results || []) {
      if ((addFlagId = await addFlag(db, r.reporter_id, "abnormal_account",
        "举报高频：1 小时内举报 " + r.n + " 次", 5,
        "report_spam:" + r.reporter_id + ":" + beijingDay(now)))) createdIds.push(addFlagId);
    }
  } catch (e) { /* dms/reports 表异常时跳过 */ }
  return createdIds;
}

async function handleAdminWarn(db, request, id) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (Number(id) === user.id) return fail(400, "不能警告自己");
  const body = (await readJson(request)) || {};
  const reason = String(body.reason || "违反社区规则").slice(0, 100);
  await notify(db, id, "warn", "违规警告",
    reason + "。信誉分 -5，请遵守社区规则。" + APPEAL_TEXT);
  const r = await applyCredit(db, Number(id), -5, "管理员警告：" + reason);
  await adminLog(db, user.username, "警告", "user#" + id,
    reason + (r ? "（信誉 " + r.before + " -> " + r.after + "）" : ""));
  return json({ ok: true, credit: r ? r.after : null });
}

async function handleAdminScan(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const newIds = await scanAnomalies(db);
  const created = newIds.length;
  // 扫描后自动 AI 评审：上限 10 条，失败不阻塞，标记保留可手动重试
  let aiReviewed = 0;
  try {
    const cfg = await loadAiConfig(db);
    if (cfg.apiKey && cfg.autoScanReview && created) {
      for (const id of newIds.slice(0, 10)) {
        const flag = await db.prepare("SELECT * FROM moderation_flags WHERE id = ?")
          .bind(id).first().catch(() => null);
        if (!flag) continue;
        try { await reviewFlag(db, cfg, flag, user.username); aiReviewed++; }
        catch (e) { /* 单条失败跳过 */ }
      }
    }
  } catch (e) { /* 自动评审失败不阻塞扫描结果 */ }
  const pending = await db.prepare(
    "SELECT COUNT(*) AS n FROM moderation_flags WHERE status = 'pending'"
  ).first().catch(() => null);
  await adminLog(db, user.username, "异常检测扫描", "",
    "新增标记 " + created + "，AI 已评审 " + aiReviewed);
  if (created) await sentinelAlert(db, "flag", "哨兵告警：新增异常标记",
    "异常扫描新增 " + created + " 条标记，待审共 " + (pending ? pending.n : created) + " 条", user.id);
  return json({ ok: true, created, aiReviewed, pending: pending ? pending.n : 0 });
}

async function handleAdminFlags(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") {
    const rows = await db.prepare(
      "SELECT f.id, f.user_id, f.kind, f.detail, f.deduct, f.status, f.created_at, f.room_code, f.ai_review, f.ai_review_at, " +
      "u.username, u.nickname, COALESCE(u.credit, 100) AS credit " +
      "FROM moderation_flags f JOIN users u ON u.id = f.user_id " +
      "ORDER BY (f.status = 'pending') DESC, f.created_at DESC LIMIT 100"
    ).all().catch(() => ({ results: [] }));
    for (const f of rows.results || []) {
      if (!f.room_code) {
        const m = String(f.detail || "").match(/房间\s*([A-Z0-9]{6})/);
        f.room_code = m ? m[1] : null;
      }
      if (f.ai_review) { try { f.ai_review = JSON.parse(f.ai_review); } catch (e) { f.ai_review = null; } }
      f.riskScore = flagRiskScore(f);
    }
    (rows.results || []).sort((a, b) =>
      ((b.status === "pending") - (a.status === "pending")) ||
      (b.riskScore - a.riskScore) || (b.created_at - a.created_at));
    const low = await db.prepare(
      "SELECT id, uid, username, nickname, role, banned, COALESCE(credit, 100) AS credit " +
      "FROM users ORDER BY credit ASC, id ASC LIMIT 20"
    ).all().catch(() => ({ results: [] }));
    return json({ ok: true, flags: rows.results || [], lowCredit: low.results || [] });
  }
  const body = (await readJson(request)) || {};
  if (Array.isArray(body.ids)) {
    if (!["confirm", "ignore"].includes(body.action)) return fail(400, "未知操作");
    const ids = [...new Set(body.ids.map(Number).filter(Boolean))].slice(0, 100);
    let processed = 0, skipped = 0;
    for (const id of ids) {
      const flag = await db.prepare("SELECT * FROM moderation_flags WHERE id = ?")
        .bind(id).first().catch(() => null);
      if (!flag || flag.status !== "pending") { skipped++; continue; }
      if (body.action === "confirm") {
        await db.prepare("UPDATE moderation_flags SET status = 'confirmed', resolved_at = ? WHERE id = ?")
          .bind(Date.now(), flag.id).run();
        const deduct = Math.abs(flag.deduct || 0);
        const r = deduct > 0 ? await applyCredit(db, flag.user_id, -deduct,
          (flag.kind === "abnormal_game" ? "异常对局" : "异常账号") + "：" + flag.detail) : null;
        await adminLog(db, user.username, "批量确认异常标记", "flag#" + flag.id,
          "user#" + flag.user_id + (deduct > 0 ? " 扣 " + deduct : " 人工复盘确认（不扣分）") +
          (r ? "（" + r.before + " -> " + r.after + "）" : ""));
      } else {
        await db.prepare("UPDATE moderation_flags SET status = 'ignored', resolved_at = ? WHERE id = ?")
          .bind(Date.now(), flag.id).run();
        await adminLog(db, user.username, "批量忽略异常标记", "flag#" + flag.id, "user#" + flag.user_id);
      }
      processed++;
    }
    return json({ ok: true, processed, skipped });
  }
  const flag = await db.prepare("SELECT * FROM moderation_flags WHERE id = ?")
    .bind(Number(body.id)).first();
  if (!flag) return fail(404, "标记不存在");
  if (flag.status !== "pending") return fail(409, "标记已处理");
  if (body.action === "confirm") {
    await db.prepare("UPDATE moderation_flags SET status = 'confirmed', resolved_at = ? WHERE id = ?")
      .bind(Date.now(), flag.id).run();
    const deduct = Math.abs(flag.deduct || 0);
    const r = deduct > 0 ? await applyCredit(db, flag.user_id, -deduct,
      (flag.kind === "abnormal_game" ? "异常对局" : "异常账号") + "：" + flag.detail) : null;
    await adminLog(db, user.username, "确认异常标记", "flag#" + flag.id,
      "user#" + flag.user_id + (deduct > 0 ? " 扣 " + deduct : " 人工复盘确认（不扣分）") +
      (r ? "（" + r.before + " -> " + r.after + "）" : ""));
    return json({ ok: true, credit: r ? r.after : null });
  }
  if (body.action === "ignore") {
    await db.prepare("UPDATE moderation_flags SET status = 'ignored', resolved_at = ? WHERE id = ?")
      .bind(Date.now(), flag.id).run();
    await adminLog(db, user.username, "忽略异常标记", "flag#" + flag.id, "user#" + flag.user_id);
    return json({ ok: true });
  }
  return fail(400, "未知操作");
}



/* ---- 管理后台：完整对局查看 + DeepSeek AI 评审（仅 developer） ---- */

async function adminPlayerInfo(db, userId, fallbackName) {
  if (!userId) return fallbackName ? { username: fallbackName, nickname: fallbackName } : null;
  const u = await db.prepare(
    "SELECT id, uid, username, nickname, role, elo, online_games, created_at, COALESCE(credit, 100) AS credit " +
    "FROM users WHERE id = ?"
  ).bind(Number(userId)).first().catch(() => null);
  if (!u) return { id: Number(userId), username: fallbackName || ("user#" + userId), nickname: fallbackName || "" };
  return u;
}

async function loadAdminGame(db, code) {
  const room = await loadRoom(db, code);
  if (!room) return null;
  const [white, black, chat] = await Promise.all([
    adminPlayerInfo(db, room.white_id, room.white_name),
    adminPlayerInfo(db, room.black_id, room.black_name),
    db.prepare(
      "SELECT id, user_id, nickname, text, deleted, created_at FROM messages " +
      "WHERE room_code = ? ORDER BY created_at ASC LIMIT 200"
    ).bind(code).all().catch(() => ({ results: [] })),
  ]);
  return {
    code: room.code, status: room.status, white, black,
    moves: parseMoves(room), fen: room.fen, turn: room.turn,
    result: room.result, reason: room.reason,
    timeMinutes: room.time_minutes || 0,
    isPublic: room.is_public !== 0, isMatchmaking: Boolean(room.is_matchmaking),
    createdAt: room.created_at, updatedAt: room.updated_at,
    chat: chat.results || [],
  };
}

async function handleAdminGame(db, request, code) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  const game = await loadAdminGame(db, String(code || "").toUpperCase());
  if (!game) return fail(404, "房间不存在（可能已被清理）");
  return json({ ok: true, game });
}

/* AI 评审配置存 settings 表；Key 只写不读回明文，GET 只给掩码 */
const AI_CONFIG_KEY = "ai_review_config";
const AI_DEFAULT_BASE = "https://api.deepseek.com";
const AI_DEFAULT_MODEL = "deepseek-chat";

async function loadAiConfig(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(AI_CONFIG_KEY).first().catch(() => null);
  let cfg = {};
  if (row && row.value) { try { cfg = JSON.parse(row.value) || {}; } catch (e) { cfg = {}; } }
  return {
    apiKey: typeof cfg.apiKey === "string" ? cfg.apiKey : "",
    baseUrl: (typeof cfg.baseUrl === "string" && cfg.baseUrl) || AI_DEFAULT_BASE,
    model: (typeof cfg.model === "string" && cfg.model) || AI_DEFAULT_MODEL,
    autoScanReview: cfg.autoScanReview !== false,
    autoReportReview: cfg.autoReportReview !== false,
  };
}

function aiConfigView(cfg) {
  return {
    bound: Boolean(cfg.apiKey),
    keyMasked: cfg.apiKey ? "****" + cfg.apiKey.slice(-4) : "",
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    autoScanReview: cfg.autoScanReview !== false,
    autoReportReview: cfg.autoReportReview !== false,
  };
}

async function handleAdminAiConfig(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  if (request.method === "GET") {
    return json({ ok: true, config: aiConfigView(await loadAiConfig(db)) });
  }
  const body = (await readJson(request)) || {};
  const cfg = await loadAiConfig(db);
  if (body.clear === true) cfg.apiKey = "";
  else if (typeof body.apiKey === "string" && body.apiKey.trim()) {
    const key = body.apiKey.trim();
    if (key.length < 8 || key.length > 300 || /\s/.test(key)) return fail(400, "API Key 格式不对");
    cfg.apiKey = key;
  }
  if (typeof body.baseUrl === "string" && body.baseUrl.trim()) {
    const base = body.baseUrl.trim().replace(/\/+$/, "");
    let parsed;
    try { parsed = new URL(base); } catch (e) { return fail(400, "Base URL 格式不对"); }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return fail(400, "Base URL 只支持 http/https");
    if (parsed.username || parsed.password) return fail(400, "Base URL 里不要带账号密码");
    cfg.baseUrl = base;
  }
  if (typeof body.model === "string" && body.model.trim()) {
    cfg.model = body.model.trim().slice(0, 80);
  }
  if (typeof body.autoScanReview === "boolean") cfg.autoScanReview = body.autoScanReview;
  if (typeof body.autoReportReview === "boolean") cfg.autoReportReview = body.autoReportReview;
  await db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(AI_CONFIG_KEY, JSON.stringify(cfg)).run();
  await adminLog(db, user.username, "更新 AI 评审配置", "", cfg.apiKey ? "已绑定" : "未绑定");
  return json({ ok: true, config: aiConfigView(cfg) });
}

function aiChatEndpoint(baseUrl) {
  const base = String(baseUrl || AI_DEFAULT_BASE).replace(/\/+$/, "");
  if (/\/chat\/completions$/.test(base)) return base;
  return base + "/chat/completions";
}

/* 调用模型并解析 JSON。失败抛 {status, message}，不泄露 Key。 */
async function callAiModel(cfg, prompt) {
  let resp;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    resp = await fetch(aiChatEndpoint(cfg.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      }),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    throw { status: 502, message: "AI 评审调用失败：连不上模型服务，请检查 Base URL 与网络" };
  }
  clearTimeout(timer);
  if (!resp.ok) {
    throw { status: 502, message: "AI 评审调用失败（HTTP " + resp.status + "）：请检查 API Key、Base URL 与模型名" };
  }
  let data;
  try { data = await resp.json(); } catch (e) { throw { status: 502, message: "AI 评审返回了无法解析的响应" }; }
  const content = data && data.choices && data.choices[0] && data.choices[0].message
    ? String(data.choices[0].message.content || "") : "";
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  let parsed = null;
  if (jsonMatch) { try { parsed = JSON.parse(jsonMatch[0]); } catch (e) { parsed = null; } }
  if (!parsed) throw { status: 502, message: "AI 评审结果解析失败，请重试" };
  return parsed;
}

async function targetEvidence(db, targetId) {
  const evidence = [];
  const t = await adminPlayerInfo(db, targetId);
  if (t) {
    evidence.push("【被审用户】@" + t.username + "（昵称 " + (t.nickname || "") + "），ELO=" +
      (t.elo || 1200) + "，联机局数=" + (t.online_games || 0) + "，信誉分=" + (t.credit == null ? 100 : t.credit) +
      "，注册时间=" + (t.created_at ? new Date(t.created_at).toISOString() : "未知"));
  }
  const hist = await db.prepare(
    "SELECT kind, detail, deduct, status, created_at FROM moderation_flags " +
    "WHERE user_id = ? ORDER BY id DESC LIMIT 10"
  ).bind(targetId).all().catch(() => ({ results: [] }));
  if ((hist.results || []).length) {
    evidence.push("【历史标记】\n" + hist.results.map((f) =>
      "- [" + f.status + "] " + f.detail + "（拟扣 " + f.deduct + "）").join("\n"));
  }
  const reps = await db.prepare(
    "SELECT reason, status, created_at FROM reports WHERE target_id = ? ORDER BY id DESC LIMIT 10"
  ).bind(targetId).all().catch(() => ({ results: [] }));
  if ((reps.results || []).length) {
    evidence.push("【被举报历史】\n" + reps.results.map((r) =>
      "- [" + r.status + "] " + r.reason).join("\n"));
  }
  return evidence;
}

/* 对一条异常标记做 AI 评审并存结果。actor 用于审计日志。 */
async function reviewFlag(db, cfg, flag, actor) {
  let roomCode = flag.room_code || null;
  if (!roomCode) {
    const m = String(flag.detail || "").match(/房间\s*([A-Z0-9]{6})/);
    roomCode = m ? m[1] : null;
  }
  const game = roomCode ? await loadAdminGame(db, roomCode) : null;
  const evidence = ["【异常标记】类型=" + flag.kind + "，详情=" + flag.detail +
    "，拟扣分=" + flag.deduct + "，状态=" + flag.status];
  evidence.push(...await targetEvidence(db, flag.user_id));
  if (game) {
    const w = game.white || {}, b = game.black || {};
    evidence.push("【对局】房间 " + game.code + "，白方 @" + (w.username || "?") +
      "（ELO " + (w.elo || "?") + "，信誉 " + (w.credit == null ? "?" : w.credit) + "） vs 黑方 @" +
      (b.username || "?") + "（ELO " + (b.elo || "?") + "，信誉 " + (b.credit == null ? "?" : b.credit) + "）");
    evidence.push("结果=" + (game.result || "未结束") + "，原因=" + (game.reason || "无") +
      "，总步数（半步）=" + game.moves.length + "，时限=" + (game.timeMinutes ? game.timeMinutes + " 分钟" : "不限时"));
    evidence.push("走法（UCI）：" + (game.moves.join(" ") || "无"));
    if (game.chat.length) {
      evidence.push("【房间聊天】\n" + game.chat.slice(-30).map((m) =>
        "- " + m.nickname + "：" + m.text + (m.deleted ? "（已删除）" : "")).join("\n"));
    }
  }
  const prompt = "你是一个国际象棋网站的风控评审员。下面是一条异常标记的证据，请判断是否存在刷分、喂分、" +
    "小号互刷或其它违规行为。注意：新手下得差、短局认输、连输都可能是正常情况，证据不足时倾向于不异常。\n\n" +
    evidence.join("\n") +
    "\n\n只输出一个 JSON 对象，不要输出其它文字，格式：" +
    '{"abnormal": true或false, "confidence": 0到100的整数, "reason": "一两句中文理由", ' +
    '"suggestedDeduct": "0"或"5"或"10"或"major"}。' +
    "suggestedDeduct 含义：0=不扣分，5=轻微违规扣5分，10=明显违规扣10分，major=重大违规建议永久封禁。";
  const parsed = await callAiModel(cfg, prompt);
  const allowed = ["0", "5", "10", "major"];
  const review = {
    abnormal: Boolean(parsed.abnormal),
    confidence: Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 0))),
    reason: String(parsed.reason || "").slice(0, 500),
    suggestedDeduct: allowed.includes(String(parsed.suggestedDeduct)) ? String(parsed.suggestedDeduct) : "0",
    model: cfg.model,
    reviewedAt: Date.now(),
  };
  await db.prepare("UPDATE moderation_flags SET ai_review = ?, ai_review_at = ? WHERE id = ?")
    .bind(JSON.stringify(review), review.reviewedAt, flag.id).run().catch(() => {});
  await adminLog(db, actor, "AI 评审", "flag#" + flag.id,
    (review.abnormal ? "异常" : "未见异常") + " 置信度" + review.confidence + " 建议" + review.suggestedDeduct);
  return review;
}

/* 对一条举报做 AI 预审并存结果。处置仍由管理员人工确认。 */
async function reviewReport(db, cfg, report, actor) {
  const evidence = ["【举报】理由=" + report.reason +
    (report.context ? "，补充=" + report.context : "") + "，状态=" + report.status];
  const reporter = await adminPlayerInfo(db, report.reporter_id);
  if (reporter) evidence.push("【举报人】@" + reporter.username + "（信誉 " +
    (reporter.credit == null ? 100 : reporter.credit) + "）");
  evidence.push(...await targetEvidence(db, report.target_id));
  const chat = await db.prepare(
    "SELECT room_code, text, deleted, created_at FROM messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 20"
  ).bind(report.target_id).all().catch(() => ({ results: [] }));
  if ((chat.results || []).length) {
    evidence.push("【被举报人近期房间聊天】\n" + chat.results.slice().reverse().map((m) =>
      "- [" + m.room_code + "] " + m.text + (m.deleted ? "（已删除）" : "")).join("\n"));
  }
  const dms = await db.prepare(
    "SELECT body, created_at FROM dms WHERE from_id = ? ORDER BY created_at DESC LIMIT 20"
  ).bind(report.target_id).all().catch(() => ({ results: [] }));
  if ((dms.results || []).length) {
    evidence.push("【被举报人近期私信（发出）】\n" + dms.results.slice().reverse().map((m) =>
      "- " + m.body).join("\n"));
  }
  const prompt = "你是一个国际象棋网站的举报预审员。下面是一条用户举报的证据，请判断举报是否成立、" +
    "被举报人是否违规（骂人、骚扰、刷分、作弊等）。注意：证据不足或只是正常对局/玩笑时倾向于不成立。\n\n" +
    evidence.join("\n") +
    "\n\n只输出一个 JSON 对象，不要输出其它文字，格式：" +
    '{"abnormal": true或false（举报是否成立）, "confidence": 0到100的整数, "reason": "一两句中文理由", ' +
    '"suggestedAction": "close"或"warn"或"mute"或"ban"}。' +
    "suggestedAction 含义：close=驳回举报，warn=警告（信誉-5），mute=禁言24小时（信誉-10），ban=重大违规永久封禁。";
  const parsed = await callAiModel(cfg, prompt);
  const allowed = ["close", "warn", "mute", "ban"];
  const review = {
    abnormal: Boolean(parsed.abnormal),
    confidence: Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 0))),
    reason: String(parsed.reason || "").slice(0, 500),
    suggestedAction: allowed.includes(String(parsed.suggestedAction)) ? String(parsed.suggestedAction) : "close",
    model: cfg.model,
    reviewedAt: Date.now(),
  };
  await db.prepare("UPDATE reports SET ai_review = ?, ai_review_at = ? WHERE id = ?")
    .bind(JSON.stringify(review), review.reviewedAt, report.id).run().catch(() => {});
  await adminLog(db, actor, "AI 举报预审", "report#" + report.id,
    (review.abnormal ? "成立" : "不成立") + " 置信度" + review.confidence + " 建议" + review.suggestedAction);
  return review;
}

async function handleAdminAiReview(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const body = (await readJson(request)) || {};
  const cfg = await loadAiConfig(db);
  if (!cfg.apiKey) {
    return fail(400, "尚未绑定 DeepSeek API Key：请先在管理后台「信誉与异常」页的 AI 评审设置里填入 Key 并保存");
  }
  try {
    if (body.report_id || body.reportId) {
      const report = await db.prepare("SELECT * FROM reports WHERE id = ?")
        .bind(Number(body.report_id || body.reportId)).first().catch(() => null);
      if (!report) return fail(404, "举报不存在");
      const review = await reviewReport(db, cfg, report, user.username);
      return json({ ok: true, review, reportId: report.id });
    }
    if (body.flag_id || body.flagId) {
      const flag = await db.prepare("SELECT * FROM moderation_flags WHERE id = ?")
        .bind(Number(body.flag_id || body.flagId)).first().catch(() => null);
      if (!flag) return fail(404, "标记不存在");
      const review = await reviewFlag(db, cfg, flag, user.username);
      return json({ ok: true, review, flagId: flag.id, roomCode: flag.room_code || null });
    }
    return fail(400, "请指定 flag_id 或 report_id");
  } catch (e) {
    if (e && e.status) return fail(e.status, e.message);
    return fail(502, "AI 评审失败，请重试");
  }
}

/* ---- 哨兵：审查算法效果分析 + AI 全局分析报告 ---- */
const FLAG_KIND_LABELS = {
  abnormal_game: "异常对局", abnormal_account: "异常账号", manual_review: "人工复盘",
};
async function buildAlgorithmStats(db) {
  const flags = await safeAll(db,
    "SELECT kind, status, deduct, ai_review, ai_review_at, created_at " +
    "FROM moderation_flags ORDER BY id DESC LIMIT 2000");
  const byKind = new Map();
  const trendMap = new Map();
  for (const f of flags) {
    if (!byKind.has(f.kind)) byKind.set(f.kind, {
      kind: f.kind, label: FLAG_KIND_LABELS[f.kind] || f.kind,
      total: 0, pending: 0, confirmed: 0, ignored: 0,
      aiReviewed: 0, aiResolved: 0, aiAgree: 0, deductSum: 0,
    });
    const k = byKind.get(f.kind);
    k.total++;
    if (f.status === "pending") k.pending++;
    else if (f.status === "confirmed") { k.confirmed++; k.deductSum += Math.abs(f.deduct || 0); }
    else if (f.status === "ignored") k.ignored++;
    const ai = parseAiReview(f.ai_review);
    if (ai) {
      k.aiReviewed++;
      if (f.status === "confirmed" || f.status === "ignored") {
        k.aiResolved++;
        const agree = Boolean(ai.abnormal) === (f.status === "confirmed");
        if (agree) k.aiAgree++;
        if (f.ai_review_at) {
          const label = dayIndexLabel(beijingDayIndex(f.ai_review_at));
          if (!trendMap.has(label)) trendMap.set(label, { date: label, resolved: 0, agree: 0 });
          const t = trendMap.get(label);
          t.resolved++; if (agree) t.agree++;
        }
      }
    }
  }
  const pct = (a, n) => (n ? Math.round((a / n) * 1000) / 10 : null);
  const rules = [...byKind.values()].map((k) => {
    const resolved = k.confirmed + k.ignored;
    return { ...k, resolved,
      confirmRate: pct(k.confirmed, resolved),
      falsePositiveRate: pct(k.ignored, resolved),
      avgDeduct: k.confirmed ? Math.round((k.deductSum / k.confirmed) * 10) / 10 : null,
      aiAgreementRate: pct(k.aiAgree, k.aiResolved) };
  }).sort((a, b) => b.total - a.total);
  const totals = rules.reduce((acc, r) => ({
    total: acc.total + r.total, pending: acc.pending + r.pending,
    confirmed: acc.confirmed + r.confirmed, ignored: acc.ignored + r.ignored,
    aiReviewed: acc.aiReviewed + r.aiReviewed,
  }), { total: 0, pending: 0, confirmed: 0, ignored: 0, aiReviewed: 0 });
  totals.resolved = totals.confirmed + totals.ignored;
  totals.confirmRate = pct(totals.confirmed, totals.resolved);
  totals.falsePositiveRate = pct(totals.ignored, totals.resolved);
  const risk = await buildRiskList(db);
  const riskDist = [
    { label: "高风险 ≥60", count: risk.filter((r) => r.score >= 60).length },
    { label: "中风险 35-59", count: risk.filter((r) => r.score >= 35 && r.score < 60).length },
    { label: "低风险 1-34", count: risk.filter((r) => r.score > 0 && r.score < 35).length },
  ];
  const trend = [...trendMap.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-30).map((t) => ({ ...t, agreementRate: pct(t.agree, t.resolved) }));
  const [aiFeedback, reportRow] = await Promise.all([
    aiFeedbackStats(db),
    safeFirst(db, "SELECT SUM(CASE WHEN status='open' THEN 1 ELSE 0 END) AS open, " +
      "SUM(CASE WHEN status!='open' THEN 1 ELSE 0 END) AS closed, COUNT(*) AS total FROM reports"),
  ]);
  const falsePositives = (await safeAll(db,
    "SELECT f.id, f.kind, f.detail, f.deduct, f.created_at, f.resolved_at, f.room_code, " +
    "u.username, u.nickname FROM moderation_flags f JOIN users u ON u.id = f.user_id " +
    "WHERE f.status = 'ignored' ORDER BY f.id DESC LIMIT 30"))
    .map((f) => ({ ...f, label: FLAG_KIND_LABELS[f.kind] || f.kind }));
  return { ok: true, generatedAt: Date.now(), rules, totals, riskDistribution: riskDist, falsePositives,
    riskTop: risk.slice(0, 10).map((r) => ({ id: r.id, username: r.username,
      nickname: r.nickname, score: r.score, level: r.level, reasons: r.reasons, reasonDetails: r.reasonDetails })),
    aiTrend: trend, aiFeedback,
    reports: { open: Number(reportRow && reportRow.open) || 0,
      closed: Number(reportRow && reportRow.closed) || 0,
      total: Number(reportRow && reportRow.total) || 0 } };
}
async function handleAdminAlgorithm(db, request) {
  const { error } = await adminUser(db, request);
  if (error) return error;
  return json(await buildAlgorithmStats(db));
}

const AI_GLOBAL_KEY = "sentinel_ai_global_reports";
async function loadAiGlobalReports(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(AI_GLOBAL_KEY).first().catch(() => null);
  if (!row || !row.value) return [];
  try { const v = JSON.parse(row.value); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
async function handleAdminAiGlobal(db, request) {
  const { user, error } = await adminUser(db, request);
  if (error) return error;
  const cfg = await loadAiConfig(db);
  if (request.method === "GET") {
    return json({ ok: true, bound: Boolean(cfg.apiKey), model: cfg.model,
      reports: await loadAiGlobalReports(db) });
  }
  if (!cfg.apiKey) {
    return fail(400, "尚未绑定 DeepSeek API Key：请先在「信誉与异常」页的 AI 评审设置里填入 Key 并保存");
  }
  const body = (await readJson(request)) || {};
  const days = [7, 14, 30, 90].includes(Number(body.days)) ? Number(body.days) : 30;
  const [analytics, algorithm] = await Promise.all([
    buildAnalytics(db, days), buildAlgorithmStats(db)]);
  const snapshot = {
    rangeDays: days, summary: analytics.summary, elo: analytics.elo,
    retention: { eligible: analytics.retention.eligible,
      returned7d: analytics.retention.returned7d, rate: analytics.retention.rate },
    activity: analytics.activity, flags: analytics.flags, reports: analytics.reports,
    creditDistribution: analytics.creditDistribution,
    resultDistribution: analytics.resultDistribution,
    dailyTail: analytics.daily.slice(-14),
    algorithm: { totals: algorithm.totals, rules: algorithm.rules,
      riskDistribution: algorithm.riskDistribution,
      aiFeedback: algorithm.aiFeedback,
      riskTop: algorithm.riskTop.map((r) => ({ username: r.username, score: r.score, reasons: r.reasons })) },
  };
  const prompt = "你是一个小型国际象棋网站（ykx-chess，初中生 vibe coding 作品，用户量很小）的运营与风控分析师。" +
    "下面是近 " + days + " 天的聚合数据（JSON）。请用中文给出洞察与建议。注意样本很小，不要夸大，不要编造数据里没有的事实；" +
    "日活/留存是下限估算。只给建议，不要提出自动封禁/自动扣分等自动处置。\n\n" +
    JSON.stringify(snapshot) +
    "\n\n只输出一个 JSON 对象，不要输出其它文字，格式：" +
    '{"summary":"一两句总体判断","insights":["洞察1","洞察2","洞察3"],' +
    '"risks":["风险或异常点"],"suggestions":["可执行建议，按优先级"]}。' +
    "insights 3-6 条，risks 0-4 条，suggestions 3-6 条，每条一句话。";
  let parsed;
  try { parsed = await callAiModel(cfg, prompt); }
  catch (e) {
    if (e && e.status) return fail(e.status, e.message);
    return fail(502, "AI 全局分析失败，请重试");
  }
  const cleanList = (v, n) => (Array.isArray(v) ? v : [])
    .map((x) => String(x || "").slice(0, 300)).filter(Boolean).slice(0, n);
  const report = {
    id: Date.now().toString(36),
    createdAt: Date.now(), actor: user.username, rangeDays: days, model: cfg.model,
    summary: String(parsed.summary || "").slice(0, 600),
    insights: cleanList(parsed.insights, 6),
    risks: cleanList(parsed.risks, 4),
    suggestions: cleanList(parsed.suggestions, 6),
    snapshotSummary: analytics.summary,
  };
  const reports = [report, ...(await loadAiGlobalReports(db))].slice(0, 20);
  await db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).bind(AI_GLOBAL_KEY, JSON.stringify(reports)).run();
  await adminLog(db, user.username, "AI 全局分析", "", "近" + days + "天");
  return json({ ok: true, report, reports });
}



/* ---------------- NNUE 每日额度（普通 2 局 / 会员 5 局 / 开发者不限） ---------------- */

function beijingDay(now) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}
function nnueLimit(user) {
  if (user.role === "developer") return null; // 不限
  return user.member ? 5 : 2;
}
async function nnueQuotaState(db, user) {
  const day = beijingDay(Date.now());
  const row = await db.prepare(
    "SELECT count FROM nnue_usage WHERE user_id = ? AND day = ?"
  ).bind(user.id, day).first();
  const used = row ? row.count : 0;
  const limit = nnueLimit(user);
  return { day, limit, used, remaining: limit === null ? null : Math.max(0, limit - used) };
}
async function handleNnueQuota(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录后才能使用 NNUE 评估");
  const q = await nnueQuotaState(db, user);
  return json({ ok: true, ...q });
}
async function handleNnueUse(db, request) {
  const user = await authUser(db, request);
  if (!user) return fail(401, "登录后才能使用 NNUE 评估");
  const day = beijingDay(Date.now());
  const limit = nnueLimit(user);
  await db.prepare(
    "INSERT OR IGNORE INTO nnue_usage (user_id, day, count) VALUES (?, ?, 0)"
  ).bind(user.id, day).run();
  const upd = limit === null
    ? await db.prepare(
        "UPDATE nnue_usage SET count = count + 1 WHERE user_id = ? AND day = ?"
      ).bind(user.id, day).run()
    : await db.prepare(
        "UPDATE nnue_usage SET count = count + 1 WHERE user_id = ? AND day = ? AND count < ?"
      ).bind(user.id, day, limit).run();
  const q = await nnueQuotaState(db, user);
  if (!upd.meta || !upd.meta.changes) {
    return json({
      ok: false,
      error: "今日 NNUE 局数已用完（" + (user.member ? "会员" : "普通用户") +
        "每日 " + limit + " 局" + (user.member ? "" : "，会员每日 5 局") + "），明天再来",
      ...q,
    }, 429);
  }
  return json({ ok: true, ...q });
}

export async function onRequest(context) {
  const { request, env } = context;
  pushEnv = env;
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  if (path === "/api/health") {
    let maintenance = false;
    let maintenanceMessage = "";
    let maintenanceSchedule = null;
    if (env.DB) {
      const m = await getMaintenance(env.DB);
      maintenance = m.value;
      maintenanceMessage = m.message;
      maintenanceSchedule = m.schedule;
    }
    return json({ ok: true, service: "ykx-chess", version: "1.38.7", db: Boolean(env.DB), maintenance, maintenanceMessage, maintenanceSchedule, turnstileSiteKey: env.TURNSTILE_SITE_KEY || null });
  }
  if (path === "/api/config" && request.method === "GET") {
    return json({ ok: true, turnstileSiteKey: env.TURNSTILE_SITE_KEY || null });
  }
  if (!env.DB) {
    return fail(503, "后端数据库未绑定（见 DEPLOY.md）");
  }
  try {
    await ensureActivitySchema(env.DB);
    await ensureCreditSchema(env.DB);
    /* 维护模式：除健康检查、管理员接口外，普通用户与会员一律禁止操作；开发者豁免 */
    const maintenance = await getMaintenance(env.DB);
    if (maintenance.value && !path.startsWith("/api/admin/")) {
      const user = await authUser(env.DB, request);
      if (!user || user.role !== "developer") {
        return fail(503, "站点维护中" + (maintenance.message ? "：" + maintenance.message : "，请稍后再来"));
      }
    }
    if (path === "/api/admin/maintenance") return await handleAdminMaintenance(env.DB, request);
    if (path === "/api/admin/logs" && request.method === "GET") return await handleAdminLogs(env.DB, request);
    if (path === "/api/admin/stats" && request.method === "GET") return await handleAdminStats(env.DB, request);
    if (path === "/api/admin/analytics" && request.method === "GET") return await handleAdminAnalytics(env.DB, request);
    if (path === "/api/admin/risk" && request.method === "GET") return await handleAdminRisk(env.DB, request);
    if (path === "/api/admin/algorithm" && request.method === "GET") return await handleAdminAlgorithm(env.DB, request);
    if (path === "/api/admin/ai-global") return await handleAdminAiGlobal(env.DB, request);
    if (path === "/api/admin/realtime" && request.method === "GET") return await handleAdminRealtime(env.DB, request);
    if (path === "/api/admin/alerts") return await handleAdminAlerts(env.DB, request);
    if (path === "/api/admin/users/batch" && request.method === "POST") return await handleAdminUsersBatch(env.DB, request);
    if (path === "/api/admin/algorithm/simulate" && request.method === "POST") return await handleAdminAlgorithmSimulate(env.DB, request);
    const adminDetailMatch = path.match(/^\/api\/admin\/users\/(\d+)\/detail$/);
    if (adminDetailMatch && request.method === "GET") return await handleAdminUserDetail(env.DB, request, adminDetailMatch[1]);
    if (path === "/api/admin/broadcast" && request.method === "POST") return await handleAdminBroadcast(env.DB, request);
    if (path === "/api/admin/notify" && request.method === "POST") return await handleAdminNotify(env.DB, request);
    if (path === "/api/admin/cleanup" && request.method === "POST") return await handleAdminCleanup(env.DB, request);
    if (path === "/api/auth/register" && request.method === "POST") return await handleRegister(env.DB, request, env);
    if (path === "/api/auth/admin-login" && request.method === "POST") return await handleLogin(env.DB, request, true);
    if (path === "/api/auth/login" && request.method === "POST") return await handleLogin(env.DB, request);
    if (path === "/api/auth/logout" && request.method === "POST") return await handleLogout(env.DB, request);
    if (path === "/api/me" && request.method === "GET") return await handleMe(env.DB, request);
    if (path === "/api/data" && request.method === "PUT") return await handlePutData(env.DB, request);
    if (path === "/api/rooms" && request.method === "POST") return await handleCreateRoom(env.DB, request);
    if (path === "/api/rooms/join" && request.method === "POST") return await handleJoinRoom(env.DB, request);
    if (path === "/api/rooms/mine" && request.method === "GET") return await handleMyRooms(env.DB, request);
    if (path === "/api/rooms/lobby" && request.method === "GET") return await handleLobby(env.DB, request);
    if (path === "/api/matchmaking" && request.method === "POST") return await handleMatchmaking(env.DB, request);
    if (path === "/api/leaderboard" && request.method === "GET") return await handleLeaderboard(env.DB, request);
    if (path === "/api/announcements" && request.method === "GET") {
      await ensureAnnouncementSchema(env.DB);
      const rows = await env.DB.prepare(
        "SELECT id, kind, title, body, image_url, created_at FROM announcements ORDER BY created_at DESC LIMIT 30"
      ).all();
      return json({ ok: true, announcements: (rows.results || []).map((r) => ({
        id: r.id, kind: r.kind, title: r.title, body: r.body, imageUrl: r.image_url || null, createdAt: r.created_at })) });
    }
    if (path === "/api/admin/announcements" && request.method === "POST") {
      const { user, error } = await adminUser(env.DB, request);
      if (error) return error;
      await ensureAnnouncementSchema(env.DB);
      const body = (await readJson(request)) || {};
      if (body.action === "delete") {
        await env.DB.prepare("DELETE FROM announcements WHERE id = ?").bind(Number(body.id)).run();
        await adminLog(env.DB, user.username, "删除公告", "announcement#" + body.id, "");
        return json({ ok: true });
      }
      const kind = ["version", "maintenance", "activity"].includes(body.kind) ? body.kind : "activity";
      const title = String(body.title || "").trim().slice(0, 100);
      if (!title) return fail(400, "公告标题不能为空");
      await env.DB.prepare(
        "INSERT INTO announcements (kind, title, body, image_url, created_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(kind, title, String(body.body || "").slice(0, 1000), cleanAnnouncementImage(body.imageUrl), Date.now()).run();
      await adminLog(env.DB, user.username, "发布公告", kind, title);
      return json({ ok: true });
    }
    if (path === "/api/activity" && request.method === "GET") return await handleActivity(env.DB, request);
    if (path === "/api/activity/progress" && request.method === "POST") return await handleActivityProgress(env.DB, request);
    if (path === "/api/activity/claim" && request.method === "POST") return await handleActivityClaim(env.DB, request);
    if (path === "/api/activity/suggest" && request.method === "POST") return await handleActivitySuggest(env.DB, request);
    if (path === "/api/activity/checkin" && request.method === "POST") return await handleActivityCheckin(env.DB, request);
    if (path === "/api/me/title" && request.method === "POST") return await handleEquipTitle(env.DB, request);
    if (path === "/api/nnue/quota" && request.method === "GET") return await handleNnueQuota(env.DB, request);
    if (path === "/api/nnue/use" && request.method === "POST") return await handleNnueUse(env.DB, request);
    if (path === "/api/admin/activities") return await handleAdminActivities(env.DB, request);
    if (path === "/api/admin/suggestions") return await handleAdminSuggestions(env.DB, request);
    if (path === "/api/friends") return await handleFriends(env.DB, request);
    if (path === "/api/users/search" && request.method === "GET") {
      const user = await authUser(env.DB, request);
      if (!user) return fail(401, "登录已过期，请重新登录");
      const q = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 32);
      if (!q) return json({ ok: true, users: [] });
      const like = "%" + q.toLowerCase().replace(/[\\%_]/g, (c) => "\\" + c) + "%";
      const rows = await env.DB.prepare(
        "SELECT u.id, u.uid, u.username, u.nickname, u.role, u.member, u.elo, u.show_online, u.equipped_title, " +
        "(SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at, " +
        "(SELECT status FROM friends f WHERE (f.user_id = ? AND f.friend_id = u.id) OR (f.user_id = u.id AND f.friend_id = ?)) AS friend_status " +
        "FROM users u WHERE u.banned = 0 AND " +
        "(u.uid = ? OR u.username_lower LIKE ? ESCAPE '\\' OR LOWER(u.nickname) LIKE ? ESCAPE '\\') LIMIT 20"
      ).bind(user.id, user.id, q, like, like).all();
      const now = Date.now();
      return json({ ok: true, users: (rows.results || []).map((r) => ({
        id: r.id, uid: r.uid || "", username: r.username, nickname: r.nickname,
        role: r.role || "user", member: Boolean(r.member),
        elo: r.role === "developer" ? DEV_ELO : (r.elo || 1200), title: displayTitle(r),
        online: r.show_online === 0 ? null : Boolean(r.last_seen_at && now - r.last_seen_at < 180000),
        friendStatus: r.friend_status || null, isSelf: r.id === user.id,
      })) });
    }
    if (path === "/api/me/online-visibility" && request.method === "POST") {
      const user = await authUser(env.DB, request);
      if (!user) return fail(401, "登录已过期，请重新登录");
      const body = (await readJson(request)) || {};
      await env.DB.prepare("UPDATE users SET show_online = ? WHERE id = ?")
        .bind(body.show === false ? 0 : 1, user.id).run();
      return json({ ok: true, show: body.show !== false });
    }
    if (path === "/api/dms" && request.method === "GET") {
      const user = await authUser(env.DB, request);
      if (!user) return fail(401, "登录已过期，请重新登录");
      const rows = await env.DB.prepare(
        "SELECT CASE WHEN from_id = ? THEN to_id ELSE from_id END AS other_id, " +
        "MAX(created_at) AS last_at, " +
        "SUM(CASE WHEN to_id = ? AND is_read = 0 THEN 1 ELSE 0 END) AS unread " +
        "FROM dms WHERE from_id = ? OR to_id = ? GROUP BY other_id ORDER BY last_at DESC LIMIT 50"
      ).bind(user.id, user.id, user.id, user.id).all();
      const out = [];
      for (const r of rows.results || []) {
        const u = await env.DB.prepare(
          "SELECT id, uid, username, nickname, role, member FROM users WHERE id = ?"
        ).bind(r.other_id).first();
        const last = await env.DB.prepare(
          "SELECT body, from_id FROM dms WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY created_at DESC LIMIT 1"
        ).bind(user.id, r.other_id, r.other_id, user.id).first();
        if (u) out.push({ userId: u.id, uid: u.uid, username: u.username, nickname: u.nickname,
          role: u.role || "user", member: Boolean(u.member), unread: r.unread || 0,
          lastAt: r.last_at, lastBody: last ? last.body : "", lastMine: last ? last.from_id === user.id : false });
      }
      return json({ ok: true, inbox: out });
    }
    if (path.startsWith("/api/dms/")) {
      const user = await authUser(env.DB, request);
      if (!user) return fail(401, "登录已过期，请重新登录");
      const otherId = Number(path.slice("/api/dms/".length));
      if (!otherId || otherId === user.id) return fail(400, "参数不完整");
      if (request.method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT id, from_id, body, created_at FROM dms WHERE " +
          "(from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) " +
          "ORDER BY created_at DESC LIMIT 50"
        ).bind(user.id, otherId, otherId, user.id).all();
        await env.DB.prepare("UPDATE dms SET is_read = 1 WHERE from_id = ? AND to_id = ?")
          .bind(otherId, user.id).run().catch(() => {});
        return json({ ok: true, messages: (rows.results || []).reverse()
          .map((m) => ({ id: m.id, mine: m.from_id === user.id, body: m.body, createdAt: m.created_at })) });
      }
      if (request.method === "POST") {
        const body = (await readJson(request)) || {};
        const text = String(body.body || "").trim().slice(0, 500);
        if (!text) return fail(400, "消息不能为空");
        const dmViolation = chatViolation(text);
        if (dmViolation) {
          await deductViolation(env.DB, user, "违规留言（类别：" + dmViolation + "）");
          return fail(400, "消息未通过审查（类别：" + dmViolation + "），信誉分 -2；原文不保存，申诉时请说明类别与时间");
        }
        const other = await env.DB.prepare(
          "SELECT id, banned, role FROM users WHERE id = ?").bind(otherId).first();
        if (!other || other.banned) return fail(404, "用户不存在");
        if (user.role !== "developer") {
          const snap = await env.DB.prepare(
            "SELECT data FROM user_data WHERE user_id = ?").bind(otherId).first().catch(() => null);
          let blockStrangers = false;
          try { blockStrangers = Boolean(snap && JSON.parse(snap.data).settings.blockStrangerDms); } catch (e) { /* ignore */ }
          if (blockStrangers) {
            const fr = await env.DB.prepare(
              "SELECT id FROM friends WHERE status = 'accepted' AND " +
              "((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))"
            ).bind(user.id, otherId, otherId, user.id).first();
            if (!fr) return fail(403, "对方已开启屏蔽陌生人私信，只有好友可以私信");
          }
        }
        if (user.chat_muted && user.role !== "developer" &&
            (!user.chat_muted_until || user.chat_muted_until > Date.now())) {
          return fail(403, "你已被禁言");
        }
        const lastDm = await env.DB.prepare(
          "SELECT MAX(created_at) AS t FROM dms WHERE from_id = ?").bind(user.id).first();
        if (lastDm && lastDm.t && Date.now() - lastDm.t < 1000) {
          return fail(429, "发送太快了，稍等一下");
        }
        if (user.role !== "developer" && !user.member) {
          const today = await env.DB.prepare(
            "SELECT COUNT(*) AS n FROM dms WHERE from_id = ? AND created_at >= ?"
          ).bind(user.id, startOfTodayBeijing(Date.now())).first();
          if (today && today.n >= 50) {
            return fail(429, "普通用户每日私信上限 50 条，会员不限");
          }
        }
        await env.DB.prepare("INSERT INTO dms (from_id, to_id, body, created_at) VALUES (?, ?, ?, ?)")
          .bind(user.id, otherId, text, Date.now()).run();
        await notify(env.DB, otherId, "dm", "新私聊消息", user.nickname + "：" + text.slice(0, 60));
        return json({ ok: true });
      }
    }
    if (path === "/api/report" && request.method === "POST") return await handleReport(env.DB, request, context);
    if (path === "/api/admin/reports") return await handleAdminReports(env.DB, request);
    if (path === "/api/me/credit" && request.method === "GET") return await handleMyCredit(env.DB, request);
    if (path === "/api/admin/scan" && request.method === "POST") return await handleAdminScan(env.DB, request);
    if (path === "/api/admin/flags") return await handleAdminFlags(env.DB, request);
    if (path === "/api/admin/export" && request.method === "GET") return await handleAdminExport(env.DB, request);
    if (path === "/api/admin/ai-config") return await handleAdminAiConfig(env.DB, request);
    if (path === "/api/admin/ai-review" && request.method === "POST") return await handleAdminAiReview(env.DB, request);
    const adminGameMatch = path.match(/^\/api\/admin\/rooms\/([A-Za-z0-9]{6})\/game$/);
    if (adminGameMatch && request.method === "GET") return await handleAdminGame(env.DB, request, adminGameMatch[1]);
    if (path === "/api/member/apply" && request.method === "POST") return await handleMemberApply(env.DB, request);
    if (path === "/api/notifications" && request.method === "GET") return await handleNotifications(env.DB, request);
    if (path === "/api/push/subscribe") return await handlePushSubscribe(env.DB, request, env);
    if (path.startsWith("/api/users/") && request.method === "GET") {
      const uid = path.slice("/api/users/".length);
      const row = await env.DB.prepare(
        "SELECT id, uid, username, nickname, role, member, elo, equipped_title, online_games, created_at FROM users WHERE uid = ? AND banned = 0"
      ).bind(uid).first();
      if (!row) return fail(404, "用户不存在");
      return json({ ok: true, user: { id: row.id, uid: row.uid, username: row.username,
        nickname: row.nickname, role: row.role || "user", member: Boolean(row.member),
        elo: row.role === "developer" ? DEV_ELO : (row.elo || 1200),
        games: row.online_games || 0, createdAt: row.created_at, title: displayTitle(row) } });
    }
    if (path === "/api/notifications/read" && request.method === "POST") return await handleNotificationsRead(env.DB, request);
    if (path === "/api/auth/change-password" && request.method === "POST") return await handleChangePassword(env.DB, request);
    if (path === "/api/auth/recovery-code" && request.method === "POST") return await handleRecoveryCode(env.DB, request);
    if (path === "/api/auth/reset-with-recovery" && request.method === "POST") return await handleResetWithRecovery(env.DB, request);
    if (path === "/api/auth/delete-account" && request.method === "POST") return await handleDeleteAccount(env.DB, request);
    const roomMatch = path.match(/^\/api\/rooms\/([A-Z0-9]{6})(?:\/(move|resign|draw|rematch|spectate|chat|cancel))?$/);
    if (roomMatch) {
      const code = roomMatch[1];
      const action = roomMatch[2];
      if (!action && request.method === "GET") return await handleGetRoom(env.DB, request, code);
      if (action === "move" && request.method === "POST") return await handleRoomMove(env.DB, request, code);
      if (action === "resign" && request.method === "POST") return await handleRoomResign(env.DB, request, code);
      if (action === "draw" && request.method === "POST") return await handleRoomDraw(env.DB, request, code);
      if (action === "rematch" && request.method === "POST") return await handleRoomRematch(env.DB, request, code);
      if (action === "spectate" && request.method === "GET") return await handleSpectate(env.DB, request, code);
      if (action === "chat" && request.method === "GET") return await handleChatList(env.DB, request, code);
      if (action === "chat" && request.method === "POST") return await handleChatSend(env.DB, request, code);
      if (action === "cancel" && request.method === "POST") return await handleRoomCancel(env.DB, request, code);
    }
    if (path === "/api/admin/overview" && request.method === "GET") return await handleAdminOverview(env.DB, request);
    if (path === "/api/admin/users" && request.method === "GET") return await handleAdminUsers(env.DB, request);
    if (path === "/api/admin/rooms" && request.method === "GET") return await handleAdminRooms(env.DB, request);
    if (path === "/api/admin/messages" && request.method === "GET") return await handleAdminMessages(env.DB, request);
    const adminDeleteMessage = path.match(/^\/api\/admin\/messages\/(\d+)$/);
    if (adminDeleteMessage && request.method === "DELETE") return await handleAdminDeleteMessage(env.DB, request, adminDeleteMessage[1]);
    const adminUserMatch = path.match(/^\/api\/admin\/users\/(\d+)\/(role|reset-password|ban|permissions|force-logout|unlock|member|mute|credit|warn)$/);
    if (adminUserMatch && request.method === "POST") {
      if (adminUserMatch[2] === "role") return await handleAdminSetRole(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "ban") return await handleAdminBan(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "permissions") return await handleAdminPermissions(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "force-logout") return await handleAdminForceLogout(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "unlock") return await handleAdminUnlock(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "member") return await handleAdminMember(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "mute") return await handleAdminMute(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "credit") return await handleAdminCredit(env.DB, request, adminUserMatch[1]);
      if (adminUserMatch[2] === "warn") return await handleAdminWarn(env.DB, request, adminUserMatch[1]);
      return await handleAdminResetPassword(env.DB, request, adminUserMatch[1]);
    }
    const adminDeleteUser = path.match(/^\/api\/admin\/users\/(\d+)$/);
    if (adminDeleteUser && request.method === "DELETE") return await handleAdminDeleteUser(env.DB, request, adminDeleteUser[1]);
    const adminDeleteRoom = path.match(/^\/api\/admin\/rooms\/(\d+)$/);
    if (adminDeleteRoom && request.method === "DELETE") return await handleAdminDeleteRoom(env.DB, request, adminDeleteRoom[1]);
    return fail(404, "接口不存在");
  } catch (err) {
    if (err && err.roomConflict) return fail(409, err.message);
    return fail(500, "服务器出错了，稍后再试");
  }
}
