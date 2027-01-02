import { test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
const i18n = readFileSync(new URL("../assets/js/i18n.js", import.meta.url), "utf8");

test("embed hosts default to English without language picker", () => {
  const hostRe = /(^|\.)itch\.(io|zone)$/;
  const cgRe = /(^|\.)crazygames\.com$/;
  for (const h of ["ykx-studio.itch.io", "html.itch.zone", "www.crazygames.com", "crazygames.com"]) {
    assert.ok(hostRe.test(h) || cgRe.test(h), h);
  }
  for (const h of ["ykxchess.com", "ykx-chess.pages.dev", "xieyuke2026-cpu.github.io", "fakeitch.io", "notcrazygames.com"]) {
    assert.ok(!hostRe.test(h) && !cgRe.test(h), h);
  }
  assert.ok(i18n.includes("isEmbedHost()"));
  assert.ok(i18n.includes('localStorage.setItem(LANG_KEY, "en")'));
  // main site still shows the picker when no language is stored
  assert.ok(i18n.includes("showLanguagePicker()"));
});
