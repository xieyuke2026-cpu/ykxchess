import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");
const i18n = readFileSync(new URL("../assets/js/i18n.js", import.meta.url), "utf8");
const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("home leads with free open-source beginner positioning", () => {
  assert.ok(app.includes("免费开源的初学者国际象棋平台"));
  assert.ok(app.includes('id="heroCourseBtn"'));
  assert.ok(app.includes('id="heroPuzzleBtn"'));
  assert.ok(app.includes('id="heroAiBtn"'));
  assert.ok(i18n.includes('"免费开源的初学者国际象棋平台": "Free, open-source chess for beginners"'));
});

test("one-click start is easy AI, no clock, direct to game", () => {
  assert.ok(app.includes('newGame({ mode: "pve", side: "white", difficulty: 1, timeMinutes: 0, evalEngine: "pesto" })'));
});

test("SEO meta carries beginner open-source positioning", () => {
  assert.ok(index.includes("Free, open-source chess for beginners"));
  assert.ok(index.includes("chess for beginners"));
  assert.ok(index.includes("免费开源的初学者国际象棋平台"));
});

test("home AI card has difficulty shortcuts", () => {
  for (const d of [1, 2, 3]) assert.ok(app.includes('data-quick-diff="' + d + '"'));
  assert.ok(app.includes("difficulty: difficulty, timeMinutes: 0"));
  for (const label of ["简单", "普通", "困难"]) assert.ok(i18n.includes('"' + label + '"'));
});

test("legal center merges terms privacy license with tabs and redirects", () => {
  const legal = readFileSync(new URL("../legal.html", import.meta.url), "utf8");
  for (const tab of ["terms", "privacy", "license"]) {
    assert.ok(legal.includes('data-tab="' + tab + '"'));
    assert.ok(legal.includes('data-panel="' + tab + '"'));
    const stub = readFileSync(new URL("../" + tab + ".html", import.meta.url), "utf8");
    assert.ok(stub.includes("legal.html#" + tab));
  }
  assert.ok(index.includes('href="legal.html"'));
  assert.ok(i18n.includes('"协议中心": "Legal Center"'));
});
