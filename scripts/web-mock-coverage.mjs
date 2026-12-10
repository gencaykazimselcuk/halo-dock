#!/usr/bin/env node
// Lists the Tauri commands invoked in src/ that have no entry in dev/web-mock/commands.ts (browser preview).
// Advisory (not a CI gate): exits 1 when some are missing, so `npm run preview:web:check` flags them.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name)) files.push(p);
  }
})(join(root, "src"));

const used = new Map();
for (const f of files) {
  for (const m of readFileSync(f, "utf8").matchAll(/\binvoke\s*(?:<[^(]*?>)?\s*\(\s*["'`]([a-z0-9_]+)["'`]/g)) {
    if (!used.has(m[1])) used.set(m[1], f.slice(root.length + 1));
  }
}
const table = readFileSync(join(root, "dev/web-mock/commands.ts"), "utf8");
const mocked = new Set([...table.matchAll(/^\s{2}([a-z0-9_]+):\s/gm)].map((m) => m[1]));
const missing = [...used].filter(([cmd]) => !mocked.has(cmd));
console.log(`${used.size} commands invoked in src/, ${mocked.size} mocked.`);
for (const [cmd, file] of missing) console.log(`  missing: ${cmd} (${file})`);
process.exit(missing.length ? 1 : 0);
