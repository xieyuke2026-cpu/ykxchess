import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");
test("sw cache match respects version query (no ignoreSearch)", () => {
  assert.ok(!sw.includes("ignoreSearch"));
  assert.ok(sw.includes('?v='));
});
test("update reload guard persists across app restarts", () => {
  assert.ok(app.includes('localStorage.getItem("ykx-reloaded-for")'));
  assert.ok(!app.includes('sessionStorage.getItem("ykx-reloaded-for")'));
});
