// Self-check for the automation rule validator, templates and sentence summaries (Node >= 23 strips the
// TypeScript types): node scripts/check-rules.mjs
import assert from "node:assert/strict";
import { ACTION_KINDS, TRIGGER_KINDS, defaultAction, defaultTrigger, extractJson, toDraft, validateRule } from "../src/smart/automations/fromText.ts";
import { TEMPLATES } from "../src/smart/automations/templates.ts";
import { launchLabel, summarizeRule } from "../src/smart/automations/summary.ts";
import { automationsStrings } from "../src/i18n/smart/automations.ts";

const en = automationsStrings.en;
const missing = new Set();
const t = (key, params) => {
  // theme.<id>.name lives in the base dictionary; everything else must be in automations.ts.
  if (key.startsWith("theme.")) return key.split(".")[1];
  if (!(key in en)) missing.add(key);
  const tpl = en[key] ?? key;
  return params ? tpl.replace(/\{(\w+)\}/g, (m, n) => (n in params ? String(params[n]) : m)) : tpl;
};
const codes = (v) => (v.ok ? [] : v.errors.map((e) => `${e.path}:${e.code}`));

// Every template is a valid rule once it has an id, keeps its id as templateId, and has its strings.
const ids = new Set();
for (const tpl of TEMPLATES) {
  assert.ok(!ids.has(tpl.id), `duplicate template ${tpl.id}`);
  ids.add(tpl.id);
  const v = validateRule({ ...tpl.rule, id: `x-${tpl.id}` });
  assert.ok(v.ok, `template ${tpl.id}: ${codes(v).join(", ")}`);
  assert.equal(tpl.rule.templateId, tpl.id);
  assert.ok(tpl.nameKey in en && tpl.descKey in en, `template ${tpl.id} strings`);
  assert.ok(/^[A-Z][A-Za-z0-9]+$/.test(tpl.icon), `template ${tpl.id} icon`);
  assert.ok(!summarizeRule(v.rule, t).includes("automations."), `template ${tpl.id} summary`);
}
for (const want of ["focus", "meeting", "gaming", "night", "battery", "homeWifi"]) assert.ok(ids.has(want), want);
assert.equal(TEMPLATES.find((x) => x.id === "homeWifi").rule.enabled, false);

const focus = { ...TEMPLATES.find((x) => x.id === "focus").rule, id: "f" };
assert.equal(summarizeRule(focus, t), "When VS Code, Visual Studio or IntelliJ IDEA is in front → Do not disturb on, revert after");
assert.equal(
  summarizeRule({ match: "all", triggers: [{ kind: "time", at: "09:00", days: [1, 2, 3, 4, 5] }, { kind: "network", name: "Office" }], actions: [{ kind: "volume", percent: 40 }], revertOnExit: false }, t),
  "When it's 09:00 on weekdays and connected to Office → Volume 40 %",
);
assert.equal(summarizeRule({ match: "any", triggers: [{ kind: "time", at: "07:30", days: [0, 6] }], actions: [{ kind: "mute", on: false }], revertOnExit: false }, t), "When it's 07:30 on weekends → Unmute");
assert.equal(summarizeRule({ match: "any", triggers: [], actions: [], revertOnExit: false }, t), "Incomplete rule");

// Valid rule normalizes: trims, drops unknown fields, sorts days, all seven days = daily.
const ok = validateRule({
  id: " r1 ",
  name: "  Photoshop focus ",
  enabled: true,
  match: "any",
  triggers: [{ kind: "app", exe: " Photoshop.exe ", extra: 1 }, { kind: "time", at: "22:00", days: [6, 0, 1, 2, 3, 4, 5] }, { kind: "time", at: "08:00", days: [5, 1] }],
  actions: [{ kind: "dnd", on: true }, { kind: "openUrl", url: "https://example.com/x" }],
  revertOnExit: true,
  cooldownSec: 60,
  evil: "x",
});
assert.ok(ok.ok, codes(ok).join(", "));
assert.deepEqual(ok.rule, {
  id: "r1",
  name: "Photoshop focus",
  enabled: true,
  match: "any",
  triggers: [{ kind: "app", exe: "Photoshop.exe" }, { kind: "time", at: "22:00" }, { kind: "time", at: "08:00", days: [1, 5] }],
  actions: [{ kind: "dnd", on: true }, { kind: "openUrl", url: "https://example.com/x" }],
  revertOnExit: true,
  cooldownSec: 60,
});

// Malformed rules are rejected with a path + code.
const base = { id: "b", name: "B", enabled: true, match: "any", triggers: [{ kind: "mic" }], actions: [{ kind: "dnd", on: true }], revertOnExit: false, cooldownSec: 0 };
assert.ok(validateRule(base).ok);
const bad = (patch, expect) => {
  const v = validateRule({ ...base, ...patch });
  assert.ok(!v.ok, `expected failure for ${JSON.stringify(patch)}`);
  assert.ok(codes(v).includes(expect), `${JSON.stringify(patch)} → ${codes(v).join(", ")} (want ${expect})`);
};
assert.deepEqual(codes(validateRule(null)), [":shape"]);
assert.deepEqual(codes(validateRule([])), [":shape"]);
assert.ok(!validateRule("rule").ok);
bad({ id: "" }, "id:required");
bad({ name: "   " }, "name:required");
bad({ name: "x".repeat(81) }, "name:text");
bad({ enabled: "yes" }, "enabled:required");
bad({ match: "some" }, "match:match");
bad({ revertOnExit: 1 }, "revertOnExit:required");
bad({ cooldownSec: -1 }, "cooldownSec:range");
bad({ cooldownSec: 1.5 }, "cooldownSec:range");
bad({ cooldownSec: 90_000 }, "cooldownSec:range");
bad({ triggers: [] }, "triggers:noTriggers");
bad({ triggers: "mic" }, "triggers:noTriggers");
bad({ triggers: Array.from({ length: 9 }, () => ({ kind: "mic" })) }, "triggers:tooMany");
bad({ actions: [] }, "actions:noActions");
bad({ triggers: [{ kind: "telepathy" }] }, "triggers.0.kind:kind");
bad({ triggers: [null] }, "triggers.0.kind:kind");
bad({ triggers: [{ kind: "app" }] }, "triggers.0.exe:required");
bad({ triggers: [{ kind: "app", exe: "C:\\Apps\\code.exe" }] }, "triggers.0.exe:exe");
bad({ triggers: [{ kind: "app", exe: "code" }] }, "triggers.0.exe:exe");
bad({ triggers: [{ kind: "time", at: "24:00" }] }, "triggers.0.at:time");
bad({ triggers: [{ kind: "time", at: "9:00" }] }, "triggers.0.at:time");
bad({ triggers: [{ kind: "time", at: "09:00", days: [] }] }, "triggers.0.days:days");
bad({ triggers: [{ kind: "time", at: "09:00", days: [7] }] }, "triggers.0.days:days");
bad({ triggers: [{ kind: "time", at: "09:00", days: [1, 1] }] }, "triggers.0.days:days");
bad({ triggers: [{ kind: "calendar", minutesBefore: -2 }] }, "triggers.0.minutesBefore:range");
bad({ triggers: [{ kind: "calendar", minutesBefore: 5, match: 3 }] }, "triggers.0.match:text");
bad({ triggers: [{ kind: "battery", below: 0 }] }, "triggers.0.below:range");
bad({ triggers: [{ kind: "battery", below: 100 }] }, "triggers.0.below:range");
bad({ triggers: [{ kind: "battery", below: "20" }] }, "triggers.0.below:range");
bad({ triggers: [{ kind: "network", name: "" }] }, "triggers.0.name:required");
bad({ triggers: [{ kind: "idle", minutes: 0 }] }, "triggers.0.minutes:range");
bad({ triggers: [{ kind: "mic" }, { kind: "idle", minutes: Number.NaN }] }, "triggers.1.minutes:range");
bad({ actions: [{ kind: "selfDestruct" }] }, "actions.0.kind:kind");
bad({ actions: [{ kind: "dnd" }] }, "actions.0.on:required");
bad({ actions: [{ kind: "ecoMode", on: "true" }] }, "actions.0.on:required");
bad({ actions: [{ kind: "theme", theme: "neon" }] }, "actions.0.theme:theme");
bad({ actions: [{ kind: "volume", percent: 101 }] }, "actions.0.percent:range");
bad({ actions: [{ kind: "launch", target: " " }] }, "actions.0.target:required");
bad({ actions: [{ kind: "openUrl", url: "javascript:alert(1)" }] }, "actions.0.url:url");
bad({ actions: [{ kind: "openUrl", url: "file:///C:/x" }] }, "actions.0.url:url");
bad({ actions: [{ kind: "openUrl", url: "not a url" }] }, "actions.0.url:url");
bad({ actions: [{ kind: "toast", text: "x".repeat(201) }] }, "actions.0.text:text");
bad({ actions: [{ kind: "assistant", prompt: "" }] }, "actions.0.prompt:required");
bad({ templateId: "" }, "templateId:required");

// Every default row the editor creates is a valid shape once filled (or immediately, when it has no text field).
for (const k of TRIGGER_KINDS) assert.equal(defaultTrigger(k).kind, k);
for (const k of ACTION_KINDS) assert.equal(defaultAction(k).kind, k);
for (const k of ["calendar", "battery", "idle", "time", "fullscreen", "mic"]) assert.ok(validateRule({ ...base, triggers: [defaultTrigger(k)] }).ok, k);
for (const k of ["dnd", "mute", "ecoMode", "theme", "volume"]) assert.ok(validateRule({ ...base, actions: [defaultAction(k)] }).ok, k);

// Error codes, trigger / action kind labels and weekday names all have English strings.
for (const k of TRIGGER_KINDS) t(`automations.trigger.${k}`);
for (const k of ACTION_KINDS) t(`automations.action.${k}`);
for (const d of [0, 1, 2, 3, 4, 5, 6]) t(`automations.day.${d}`);
for (const c of ["required", "text", "exe", "time", "days", "range", "url", "theme", "kind", "match", "noTriggers", "noActions", "tooMany", "shape"]) t(`automations.err.${c}`);
assert.deepEqual([...missing], [], `missing strings: ${[...missing].join(", ")}`);
// French translates every key it defines and nothing English lacks.
for (const k of Object.keys(automationsStrings.fr)) assert.ok(k in en, `fr-only key ${k}`);

// AI replies: fenced / chatty JSON is extracted; drafts drop unknown kinds and fill defaults.
assert.deepEqual(extractJson('Sure!\n```json\n{"name":"A"}\n```'), { name: "A" });
assert.deepEqual(extractJson('{"name":"B","triggers":[]} hope that helps'), { name: "B", triggers: [] });
assert.equal(extractJson("no json here"), null);
assert.equal(extractJson("{ broken"), null);
const draft = toDraft({ name: "PS", match: "all", triggers: [{ kind: "app", exe: "Photoshop.exe" }, { kind: "aura" }], actions: [{ kind: "dnd", on: true }, { kind: "volume" }], id: "hijack" }, "fresh");
assert.equal(draft.id, "fresh");
assert.equal(draft.enabled, true);
assert.deepEqual(draft.triggers, [{ kind: "app", exe: "Photoshop.exe" }]);
assert.deepEqual(draft.actions, [{ kind: "dnd", on: true }, { kind: "volume", percent: 40 }]);
assert.ok(validateRule(draft).ok);
assert.ok(!validateRule(toDraft({}, "e")).ok);
assert.ok(!validateRule(toDraft("garbage", "e")).ok);

assert.equal(launchLabel("C:\\Users\\me\\Desktop\\Spotify.lnk"), "Spotify");
assert.equal(launchLabel("shell:AppsFolder\\SpotifyAB.SpotifyMusic_zpdnekdrxrc0g!Spotify"), "Spotify");
assert.equal(launchLabel("code.exe"), "VS Code");

console.log("rules: ok");
