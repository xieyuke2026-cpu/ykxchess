import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/api/[[path]].js";

let DatabaseSync;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch {}

test("database initialization and concurrent saves", { skip: !DatabaseSync }, async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
  let armed = false, count = 0, release;
  const gate = new Promise(r => { release = r; });
  function statement(query, args = []) {
    return {
      bind(...values) { return statement(query, values); },
      async first() {
        const row = sql.prepare(query).get(...args) || null;
        if (armed && query.startsWith("SELECT data, version, updated_at")) {
          if (++count === 2) release();
          await gate;
        }
        return row;
      },
      async all() { return { results: sql.prepare(query).all(...args) }; },
      async run() {
        const r = sql.prepare(query).run(...args);
        return { meta: { changes: r.changes, last_row_id: r.lastInsertRowid } };
      }
    };
  }
  const DB = { prepare: statement };
  async function call(path, method, body, token) {
    return onRequest({ env: { DB }, request: new Request("https://example.com" + path, {
      method, headers: token ? { Authorization: "Bearer " + token } : {},
      body: JSON.stringify(body)
    }) });
  }
  try {
    const reg = await call("/api/auth/register", "POST", { username: "testuser", password: "testpass123" });
    assert.equal(reg.status, 200);
    const { token } = await reg.json();
    armed = true;
    const results = await Promise.all(["A", "B"].map(value =>
      call("/api/data", "PUT", { version: 0, data: { value } }, token)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  } finally { sql.close(); }
});
