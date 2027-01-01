// 无障碍：格子读屏标签（中英）+ 关键接线静态检查
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function loadUI(lang) {
  const src = readFileSync(new URL("../assets/js/ui.js", import.meta.url), "utf8");
  const sandbox = { window: { ICONS: {}, I18n: { lang } }, document: {}, console, setTimeout };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.window.UI;
}

test("square labels are bilingual with coordinates and piece names", () => {
  const zh = loadUI("zh");
  assert.equal(zh.squareLabel(6, 4, "wP"), "e2，白兵");
  assert.equal(zh.squareLabel(0, 4, "bK", "被将军"), "e8，黑王，被将军");
  assert.equal(zh.squareLabel(3, 3, ""), "d5，空格");
  const en = loadUI("en");
  assert.equal(en.squareLabel(6, 4, "wP"), "e2, White pawn");
  assert.equal(en.squareLabel(0, 3, "bQ", "can capture"), "d8, Black queen, can capture");
  assert.equal(en.squareLabel(3, 3, ""), "d5, empty");
});

test("accessibility wiring present: keyboard, live region, settings, onboarding", () => {
  const app = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");
  const store = readFileSync(new URL("../assets/js/store.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../assets/css/app.css", import.meta.url), "utf8");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const k of ["a11yKeyboard", "a11yScreenReader", "a11yHighContrast", "a11yColorblind"]) {
    assert.ok(store.includes(k + ": false"), k + " default off");
    assert.ok(app.includes(k), k + " used in app");
  }
  assert.ok(app.includes("ArrowUp") && app.includes("Escape") && app.includes("onBoardKeydown"));
  assert.ok(app.includes("maybeShowA11yOnboarding") && app.includes("ykx-chess.a11ySeen"));
  assert.ok(app.includes("announceMoveA11y") && app.includes("announceResultA11y"));
  assert.ok(html.includes('aria-live="polite"') && html.includes('role="grid"'));
  assert.ok(css.includes("kb-focus") && css.includes("cb-badge") && css.includes("data-a11y-contrast"));
});
