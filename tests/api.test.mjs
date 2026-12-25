// 后端接口测试：用内存版假 D1 直接调用 Pages Functions 的 onRequest。
import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/api/[[path]].js";

/** 只实现接口用到的 SQL 形状的假 D1 */
function fakeDb() {
  const users = [];
  const sessions = new Map();
  const data = new Map();
  const guard = new Map();
  let nextId = 1;

  function prepare(sql) {
    let args = [];
    const stmt = {
      bind(...a) {
        args = a;
        return stmt;
      },
      async first() {
        if (sql.includes("FROM users WHERE username_lower")) {
          return users.find((u) => u.username_lower === args[0]) || null;
        }
        if (sql.includes("FROM sessions s JOIN users u")) {
          const s = sessions.get(args[0]);
          if (!s) return null;
          const u = users.find((x) => x.id === s.user_id);
          return { ...u, expires_at: s.expires_at };
        }
        if (sql.includes("FROM user_data")) {
          return data.get(args[0]) || null;
        }
        if (sql.includes("FROM login_guard")) {
          return guard.get(args[0]) || null;
        }
        throw new Error("unexpected first(): " + sql);
      },
      async run() {
        if (sql.startsWith("INSERT INTO users")) {
          const [username, username_lower, nickname, salt, pass_hash, iterations, created_at] = args;
          if (users.some((u) => u.username_lower === username_lower)) {
            throw new Error("UNIQUE constraint failed");
          }
          const id = nextId++;
          users.push({ id, username, username_lower, nickname, salt, pass_hash, iterations, created_at });
          return { meta: { last_row_id: id } };
        }
        if (sql.startsWith("INSERT INTO sessions")) {
          sessions.set(args[0], { user_id: args[1], created_at: args[2], expires_at: args[3] });
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM sessions")) {
          sessions.delete(args[0]);
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO user_data")) {
          data.set(args[0], { data: args[1], version: args[2], updated_at: args[3] });
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO login_guard")) {
          guard.set(args[0], { fails: args[1], locked_until: args[2] });
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM login_guard")) {
          guard.delete(args[0]);
          return { meta: {} };
        }
        throw new Error("unexpected run(): " + sql);
      },
    };
    return stmt;
  }
  return { prepare, _users: users };
}

function call(db, method, path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const request = new Request("https://ykx-chess.pages.dev" + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return onRequest({ request, env: { DB: db } }).then(async (res) => ({
    status: res.status,
    body: await res.json(),
  }));
}

test("health reports db binding", async () => {
  const db = fakeDb();
  const res = await call(db, "GET", "/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.db, true);
});

test("register, sync data, login on another device, logout", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", {
    username: "Ryan",
    password: "secret123",
    nickname: "y=kx",
  });
  assert.equal(reg.status, 200);
  assert.ok(reg.body.token);
  assert.equal(reg.body.user.nickname, "y=kx");
  assert.equal(reg.body.data, null);
  // 密码不以明文存库
  assert.ok(!JSON.stringify(db._users).includes("secret123"));

  const put = await call(
    db,
    "PUT",
    "/api/data",
    { data: { settings: { theme: "wood" }, gameLib: [{ id: "g1" }] }, version: 0 },
    reg.body.token
  );
  assert.equal(put.status, 200);
  assert.equal(put.body.version, 1);

  // 旧版本号再写 -> 冲突并带回云端副本
  const conflict = await call(db, "PUT", "/api/data", { data: { settings: {} }, version: 0 }, reg.body.token);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.version, 1);
  assert.equal(conflict.body.data.gameLib[0].id, "g1");

  // 另一台设备登录拿到数据（用户名大小写不敏感）
  const login = await call(db, "POST", "/api/auth/login", { username: "ryan", password: "secret123" });
  assert.equal(login.status, 200);
  assert.equal(login.body.data.settings.theme, "wood");
  assert.equal(login.body.version, 1);

  const me = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(me.body.user.username, "Ryan");

  await call(db, "POST", "/api/auth/logout", {}, login.body.token);
  const after = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(after.status, 401);
});

test("validation and duplicate username", async () => {
  const db = fakeDb();
  const short = await call(db, "POST", "/api/auth/register", { username: "ab", password: "123" });
  assert.equal(short.status, 400);
  await call(db, "POST", "/api/auth/register", { username: "ab", password: "secret123" });
  const dup = await call(db, "POST", "/api/auth/register", { username: "AB", password: "secret123" });
  assert.equal(dup.status, 409);
});

test("login lockout after repeated failures", async () => {
  const db = fakeDb();
  await call(db, "POST", "/api/auth/register", { username: "lockme", password: "secret123" });
  for (let i = 0; i < 5; i++) {
    const res = await call(db, "POST", "/api/auth/login", { username: "lockme", password: "wrong-pass" });
    assert.equal(res.status, 401);
  }
  const locked = await call(db, "POST", "/api/auth/login", { username: "lockme", password: "secret123" });
  assert.equal(locked.status, 429);
});

test("unauthenticated data access is rejected", async () => {
  const db = fakeDb();
  const res = await call(db, "PUT", "/api/data", { data: {}, version: 0 });
  assert.equal(res.status, 401);
  const missing = await call(db, "GET", "/api/nope");
  assert.equal(missing.status, 404);
});

test("hyphen username and developer role", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", {
    username: "ykx-studio",
    password: "secret123",
    nickname: "ykx-studio",
  });
  assert.equal(reg.status, 200);
  assert.equal(reg.body.user.role, "user");
  db._users[0].role = "developer";
  const login = await call(db, "POST", "/api/auth/login", {
    username: "ykx-studio",
    password: "secret123",
  });
  assert.equal(login.body.user.role, "developer");
  const me = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(me.body.user.role, "developer");
});
