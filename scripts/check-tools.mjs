// Static check of the assistant's built-in tools (src/smart/tools): node scripts/check-tools.mjs
// The definitions are dependency-free data (defs.ts, loaded with Node's TypeScript type stripping); the
// runtime files import Tauri, so their implementations are cross-checked from source text.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { TOOL_DEFS, TOOL_NAMES, THEME_IDS, KNOWN_FOLDERS } from "../src/smart/tools/defs.ts";
import { toolsStrings } from "../src/i18n/smart/tools.ts";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const errors = [];
const fail = (msg) => errors.push(msg);

// ---------------------------------------------------------------- definitions
const JSON_TYPES = new Set(["object", "string", "integer", "number", "boolean", "array", "null"]);
function checkSchema(where, schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return fail(`${where}: schema must be an object`);
  if (schema.type !== undefined && !JSON_TYPES.has(schema.type)) fail(`${where}: unknown type ${JSON.stringify(schema.type)}`);
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || schema.enum.length === 0) fail(`${where}: enum must be a non-empty array`);
    else if (new Set(schema.enum).size !== schema.enum.length) fail(`${where}: enum has duplicates`);
  }
  if (schema.type === "object") {
    const props = schema.properties;
    if (!props || typeof props !== "object" || Array.isArray(props)) return fail(`${where}: object schema needs "properties"`);
    const required = schema.required ?? [];
    if (!Array.isArray(required)) fail(`${where}: "required" must be an array`);
    else for (const r of required) if (!(r in props)) fail(`${where}: required "${r}" is not in properties`);
    for (const [k, v] of Object.entries(props)) {
      if (!/^[a-z][a-z0-9_]*$/.test(k)) fail(`${where}: property "${k}" is not snake_case`);
      if (!v || typeof v.type !== "string") fail(`${where}.${k}: property needs a "type"`);
      if (!v || typeof v.description !== "string" || v.description.length < 5) fail(`${where}.${k}: property needs a description`);
      checkSchema(`${where}.${k}`, v);
    }
  }
  if (typeof schema.minimum === "number" && typeof schema.maximum === "number" && schema.minimum > schema.maximum) fail(`${where}: minimum > maximum`);
}

assert.ok(Array.isArray(TOOL_DEFS) && TOOL_DEFS.length > 0, "TOOL_DEFS must be a non-empty array");
const seen = new Set();
for (const def of TOOL_DEFS) {
  const n = def.name;
  if (typeof n !== "string" || !/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(n)) fail(`tool name ${JSON.stringify(n)} is not snake_case`);
  if (n.length > 64) fail(`${n}: name longer than 64 characters`);
  if (seen.has(n)) fail(`duplicate tool name ${n}`);
  seen.add(n);
  if (typeof def.description !== "string" || def.description.trim().length < 20) fail(`${n}: description must be at least 20 characters`);
  if (typeof def.risky !== "boolean") fail(`${n}: "risky" must be a boolean`);
  if (def.parameters?.type !== "object") fail(`${n}: parameters must be a JSON Schema with type "object"`);
  checkSchema(`${n}.parameters`, def.parameters);
  try {
    JSON.parse(JSON.stringify(def));
  } catch {
    fail(`${n}: definition is not JSON-serializable`);
  }
}
assert.deepEqual(TOOL_NAMES, TOOL_DEFS.map((d) => d.name), "TOOL_NAMES must list every definition in order");

// ---------------------------------------------------------------- implementations
const dir = new URL("src/smart/tools/", root);
const implemented = new Map();
for (const file of readdirSync(dir)) {
  if (!file.endsWith(".ts") || ["defs.ts", "util.ts", "index.ts", "labels.ts"].includes(file)) continue;
  const src = readFileSync(new URL(file, dir), "utf8");
  const blocks = [...src.matchAll(/export const (\w+Tools) = \{([\s\S]*?)\n\} satisfies Record<string, ToolRun>;/g)];
  if (!blocks.length) fail(`${file}: no "export const <domain>Tools = { ... } satisfies Record<string, ToolRun>;" block`);
  for (const [, block, body] of blocks) {
    const index = read("src/smart/tools/index.ts");
    if (!new RegExp(`\\.\\.\\.${block}\\b`).test(index)) fail(`${file}: ${block} is not spread into IMPLEMENTATIONS in index.ts`);
    for (const [, name] of body.matchAll(/^ {2}([a-z][a-z0-9_]*): async\b/gm)) {
      if (implemented.has(name)) fail(`${name}: implemented twice (${implemented.get(name)} and ${file})`);
      implemented.set(name, file);
    }
  }
}
for (const n of TOOL_NAMES) if (!implemented.has(n)) fail(`${n}: defined in defs.ts but not implemented`);
for (const [n, file] of implemented) if (!seen.has(n)) fail(`${n}: implemented in ${file} but missing from defs.ts`);

// ---------------------------------------------------------------- enums mirror the app
const themeOrder = read("src/engine/ThemeEngine.ts").match(/export const THEME_ORDER: ThemeId\[\] = \[([\s\S]*?)\];/);
if (!themeOrder) fail("ThemeEngine.ts: THEME_ORDER not found");
else {
  const ids = [...themeOrder[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...THEME_IDS].sort(), ids.sort(), "defs.ts THEME_IDS must match THEME_ORDER");
}
const openTarget = read("src-tauri/src/commands.rs").match(/pub fn open_target\([\s\S]*?\n\}/);
if (!openTarget) fail("commands.rs: open_target not found");
else for (const f of KNOWN_FOLDERS) if (!openTarget[0].includes(`"${f}" =>`)) fail(`KNOWN_FOLDERS: "${f}" is not handled by open_target`);

// ---------------------------------------------------------------- labels
for (const n of TOOL_NAMES) {
  if (!toolsStrings.en[`tools.${n}`]) fail(`${n}: missing English label "tools.${n}" in src/i18n/smart/tools.ts`);
  if (toolsStrings.fr && !toolsStrings.fr[`tools.${n}`]) fail(`${n}: missing French label "tools.${n}"`);
}
for (const [lang, dict] of Object.entries(toolsStrings)) {
  for (const k of Object.keys(dict)) if (!(k in toolsStrings.en)) fail(`tools.ts ${lang}: "${k}" has no English entry`);
}

if (errors.length) {
  console.error(`tools: ${errors.length} problem(s)\n  - ${errors.join("\n  - ")}`);
  process.exit(1);
}
console.log(`tools: ok (${TOOL_DEFS.length} tools, ${TOOL_DEFS.filter((d) => d.risky).length} risky)`);
