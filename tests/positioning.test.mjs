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
