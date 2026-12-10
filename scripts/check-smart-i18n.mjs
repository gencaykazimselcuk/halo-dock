// Self-check for src/i18n/smart/*.ts (Node strips the TypeScript types): node scripts/check-smart-i18n.mjs
// Every smart dict: English is complete; each other locale has only known keys, no empty values and the
// same {placeholders} as English; the 12 non-fr base locales cover 100% of en keys.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Locale ids are the keys of the LANGUAGES array in translations.ts; Node can't resolve its
// extensionless locale imports, so parse them out instead of importing the module.
const LANGUAGES = [...readFileSync(new URL("../src/i18n/translations.ts", import.meta.url), "utf8").matchAll(/\{\s*id:\s*"([a-z-]+)"/gi)].map((m) => ({ id: m[1] }));
import { aiStrings } from "../src/i18n/smart/ai.ts";
import { assistantStrings } from "../src/i18n/smart/assistant.ts";
import { automationsStrings } from "../src/i18n/smart/automations.ts";
import { automationsEngineStrings } from "../src/i18n/smart/automationsEngine.ts";
import { brandStrings } from "../src/i18n/smart/brand.ts";
import { briefingStrings } from "../src/i18n/smart/briefing.ts";
import { clipboardStrings } from "../src/i18n/smart/clipboard.ts";
import { contextStrings } from "../src/i18n/smart/context.ts";
import { designStrings } from "../src/i18n/smart/design.ts";
import { predictStrings } from "../src/i18n/smart/predict.ts";
import { searchStrings } from "../src/i18n/smart/search.ts";
import { toolsStrings } from "../src/i18n/smart/tools.ts";

const DICTS = {
  ai: aiStrings,
  assistant: assistantStrings,
  automations: automationsStrings,
  automationsEngine: automationsEngineStrings,
  brand: brandStrings,
  briefing: briefingStrings,
  clipboard: clipboardStrings,
  context: contextStrings,
  design: designStrings,
  predict: predictStrings,
  search: searchStrings,
  tools: toolsStrings,
};

const placeholders = (v) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
// Every UI language must cover all smart keys.
const REQUIRED = LANGUAGES.map((l) => l.id).filter((id) => id !== "en");

let checked = 0;
for (const [name, dict] of Object.entries(DICTS)) {
  const en = dict.en;
  assert(en && typeof en === "object", `${name}: missing en dictionary`);
  const enKeys = Object.keys(en);
  assert(enKeys.length > 0, `${name}: empty en dictionary`);
  for (const v of Object.values(en)) assert(v.trim() !== "", `${name}: empty English value`);
  const enPh = Object.fromEntries(enKeys.map((k) => [k, placeholders(en[k])]));

  for (const [lang, loc] of Object.entries(dict)) {
    if (lang === "en" || loc === undefined) continue;
    assert(typeof loc === "object", `${name}.${lang}: not a dictionary`);
    for (const [k, v] of Object.entries(loc)) {
      assert(k in en, `${name}.${lang}: unknown key ${k}`);
      assert(typeof v === "string" && v.trim() !== "", `${name}.${lang}: ${k} is empty`);
      assert.deepEqual(placeholders(v), enPh[k], `${name}.${lang}: ${k} placeholders differ from English`);
    }
  }

  for (const lang of REQUIRED) {
    const loc = dict[lang];
    assert(loc, `${name}.${lang}: missing locale`);
    const missing = enKeys.filter((k) => !(k in loc));
    assert.deepEqual(missing, [], `${name}.${lang}: missing keys ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}`);
  }
  checked += enKeys.length;
}

console.log(`check-smart-i18n: ${Object.keys(DICTS).length} dicts, ${checked} English keys, ${REQUIRED.length} required locales — OK`);
