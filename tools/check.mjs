#!/usr/bin/env node
// Repository sanity checks (no dependencies):
//   1. every local file referenced by index.html exists
//   2. every asset the Store tables point at exists
//      (piece sets, avatars, board textures, fonts)
//   3. the old project name does not reappear anywhere in text files
// Usage: node tools/check.mjs
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;

function fail(message) {
  failures++;
  console.error(`FAIL: ${message}`);
}

function expectFile(rel) {
  if (!existsSync(join(root, rel))) fail(`missing file: ${rel}`);
}

// 1. index.html references
const indexHtml = readFileSync(join(root, "index.html"), "utf8");
for (const match of indexHtml.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const ref = match[1];
  if (/^(https?:|data:|#|mailto:)/.test(ref)) continue;
  expectFile(ref.split(/[?#]/)[0]);
}

// 2. Store asset tables
const store = readFileSync(join(root, "assets/js/store.js"), "utf8");
const pieceBlock = store.match(/PIECE_SETS = \[([\s\S]*?)\];/);
const pieceSets = pieceBlock
  ? [...pieceBlock[1].matchAll(/\{ id: "([a-z]+)"/g)].map((m) => m[1])
  : [];
const codes = ["wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"];
for (const set of pieceSets) {
  for (const code of codes) expectFile(`assets/pieces/${set}/${code}.svg`);
}
const avatars = store.match(/AVATAR_CODEPOINTS = \[([^\]]+)\]/);
if (avatars) {
  for (const cp of avatars[1].matchAll(/"([0-9A-F]+)"/g)) {
    expectFile(`assets/avatars/avatar_${cp[1]}.svg`);
  }
}
for (const tex of store.matchAll(/tex(?:_|: )?"?(tex_[a-z0-9]+)/g)) {
  expectFile(`assets/textures/${tex[1]}.jpg`);
}
for (const panel of store.matchAll(/panel: "(tex_[a-z0-9]+)"/g)) {
  expectFile(`assets/textures/${panel[1]}.jpg`);
}
const css = readFileSync(join(root, "assets/css/app.css"), "utf8");
for (const match of css.matchAll(/url\("\.\.\/([^"]+)"\)/g)) {
  expectFile(`assets/${match[1]}`);
}

// 3. old name must stay gone
const TEXT_EXT = new Set([".html", ".css", ".js", ".mjs", ".md", ".json", ".yml", ".yaml", ".txt", ""]);
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (TEXT_EXT.has(extname(name))) {
      const text = readFileSync(path, "utf8");
      if (new RegExp("mar" + "vis", "i").test(text)) fail(`old project name found in ${path.slice(root.length + 1)}`);
    }
  }
}
walk(root);

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all repository checks passed");
