"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = process.cwd();
const TARGET_EXT = new Set([".js", ".html", ".css", ".md", ".json", ".txt"]);
const EXCLUDE_DIR = new Set([".git", "node_modules"]);
const EXTRA_FILES = new Set([".env", ".env.example", ".editorconfig"]);
const EXCLUDE_FILES = new Set(["scripts/check-mojibake.js"]);

const BAD_TOKENS = [
  "馃枌锔",
  "鈥?",
  "锛?",
  "璐翠竴鍓",
  "鎻愮ず璇",
  "涓婁紶鐓х墖",
  "鏄ヨ仈",
  "鎵嬪姩",
  "浼犵粺",
  "鏂版疆",
  "瀵煎嚭",
  "鍒锋柊",
  "鏈笂浼犵収鐗"
];

const badRegex = new RegExp(BAD_TOKENS.map(escapeRegex).join("|"), "g");

const files = [];
walk(ROOT);

let found = false;
for (const file of files) {
  if (EXCLUDE_FILES.has(relative(file))) continue;
  const raw = fs.readFileSync(file, "utf8");
  const hasReplacement = raw.includes("\uFFFD");
  const matches = raw.match(badRegex);
  if (hasReplacement || (matches && matches.length > 0)) {
    found = true;
    console.error(`\n[mojibake] ${relative(file)}`);
    if (hasReplacement) console.error("  - contains Unicode replacement char: U+FFFD");
    if (matches) {
      const uniq = [...new Set(matches)].slice(0, 8);
      console.error(`  - suspicious tokens: ${uniq.join(", ")}`);
    }
  }
}

if (found) {
  console.error("\nEncoding check failed. Please fix the above files to UTF-8 text.");
  process.exit(1);
}

console.log("Mojibake check passed.");

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDE_DIR.has(entry.name)) continue;
      walk(full);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (TARGET_EXT.has(ext) || EXTRA_FILES.has(entry.name)) {
      files.push(full);
    }
  }
}

function relative(file) {
  return path.relative(ROOT, file).replaceAll("\\", "/");
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
