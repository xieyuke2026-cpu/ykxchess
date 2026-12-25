/* ==========================================================================
   ykx-chess 后端接口（Cloudflare Pages Functions + D1）
   路由：
     GET    /api/health          健康检查（前端用它判断后端是否可用）
     POST   /api/auth/register   注册 { username, password, nickname? }
     POST   /api/auth/login      登录 { username, password }
     POST   /api/auth/logout     登出（吊销当前会话）
     GET    /api/me              当前账号 + 云端数据
     PUT    /api/data            保存云端数据 { data, version }（乐观锁）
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
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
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
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

/* ---------------- 会话 ---------------- */

async function createSession(db, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await db
    .prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, now, now + SESSION_DAYS * 86400000)
    .run();
  return token;
}

async function authUser(db, request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const row = await db
    .prepare(
      "SELECT u.id, u.username, u.nickname, u.role, u.created_at, s.expires_at " +
        "FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?"
    )
    .bind(await sha256Hex(match[1].trim()))
    .first();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

function publicUser(row) {
  return { username: row.username, nickname: row.nickname, role: row.role || "user", createdAt: row.created_at };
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

async function handleRegister(db, request) {
  const body = await readJson(request);
  if (!body) return fail(400, "请求格式不正确");
  const username = String(body.username || "").trim();
  const nickname = String(body.nickname || "").trim().slice(0, 24) || username;
  const nameErr = validateUsername(username);
  if (nameErr) return fail(400, nameErr);
  const pwErr = validatePassword(body.password);
  if (pwErr) return fail(400, pwErr);

  const lower = username.toLowerCase();
  const exists = await db.prepare("SELECT id FROM users WHERE username_lower = ?").bind(lower).first();
  if (exists) return fail(409, "该用户名已被注册");

  const salt = randomHex(16);
  const hash = await hashPassword(body.password, salt, PBKDF2_ITERATIONS);
  const now = Date.now();
  let inserted;
  try {
    inserted = await db
      .prepare(
        "INSERT INTO users (username, username_lower, nickname, salt, pass_hash, iterations, created_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(username, lower, nickname, salt, hash, PBKDF2_ITERATIONS, now)
      .run();
  } catch {
    return fail(409, "该用户名已被注册");
  }
  const userId = inserted.meta.last_row_id;
  const token = await createSession(db, userId);
  return json({
    ok: true,
    token,
    user: { username, nickname, role: "user", createdAt: now },
    data: null,
    version: 0,
    updatedAt: null,
  });
}

async function handleLogin(db, request) {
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
    .prepare("SELECT id, username, nickname, role, salt, pass_hash, iterations, created_at FROM users WHERE username_lower = ?")
    .bind(lower)
    .first();

  let ok = false;
  if (user && typeof body.password === "string") {
    const hash = await hashPassword(body.password, user.salt, user.iterations);
    ok = safeEqual(hash, user.pass_hash);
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
    return fail(401, user ? "密码错误" : "账号不存在，请先注册");
  }

  await db.prepare("DELETE FROM login_guard WHERE username_lower = ?").bind(lower).run();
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
  return json({ ok: true, user: publicUser(user), ...saved });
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
  await db
    .prepare(
      "INSERT INTO user_data (user_id, data, version, updated_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, version = excluded.version, updated_at = excluded.updated_at"
    )
    .bind(user.id, JSON.stringify(body.data), nextVersion, now)
    .run();
  return json({ ok: true, version: nextVersion, updatedAt: now });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  if (path === "/api/health") {
    return json({ ok: true, service: "ykx-chess", db: Boolean(env.DB) });
  }
  if (!env.DB) {
    return fail(503, "后端数据库未绑定（见 DEPLOY.md）");
  }
  try {
    if (path === "/api/auth/register" && request.method === "POST") return await handleRegister(env.DB, request);
    if (path === "/api/auth/login" && request.method === "POST") return await handleLogin(env.DB, request);
    if (path === "/api/auth/logout" && request.method === "POST") return await handleLogout(env.DB, request);
    if (path === "/api/me" && request.method === "GET") return await handleMe(env.DB, request);
    if (path === "/api/data" && request.method === "PUT") return await handlePutData(env.DB, request);
    return fail(404, "接口不存在");
  } catch (err) {
    return fail(500, "服务器出错了，稍后再试");
  }
}
