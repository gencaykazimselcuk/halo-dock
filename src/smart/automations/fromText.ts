// "Describe it": plain language → a draft Rule via the AI client (purpose "automation"), plus the strict
// validator shared with the rule editor and scripts/check-rules.mjs.
// Pure module: only type imports at the top; the AI client is loaded lazily inside ruleFromText so
// Node can run validateRule / extractJson / toDraft without Tauri.

import type { Action, Rule, Trigger } from "../types";
import type { ThemeId } from "../../types/halo";

export const TRIGGER_KINDS = ["app", "time", "calendar", "battery", "network", "idle", "fullscreen", "mic"] as const satisfies readonly Trigger["kind"][];
export const ACTION_KINDS = ["dnd", "theme", "volume", "mute", "launch", "openUrl", "toast", "assistant", "ecoMode"] as const satisfies readonly Action["kind"][];
export const THEME_IDS = [
  "halo", "halo-light", "liquid-glass", "matte-glass", "white", "beige", "black", "obsidian", "cobalt", "purple", "teal", "frost", "rose", "orange", "cerulean", "transparent",
] as const satisfies readonly ThemeId[];
/** Compile-time guard: a theme added to ThemeId without being listed above fails `tsc`. */
export const THEME_IDS_COMPLETE: [Exclude<ThemeId, (typeof THEME_IDS)[number]>] extends [never] ? true : false = true;

export const LIMITS = {
  name: 80,
  triggers: 8,
  actions: 12,
  text: 200,
  prompt: 2000,
  target: 500,
  cooldownSec: 86_400,
  minutesBefore: 240,
  idleMinutes: 1440,
} as const;

/** `path` points at the field ("name", "triggers.0.exe", "actions"); `code` maps to `automations.err.<code>`. */
export interface RuleError {
  path: string;
  code: string;
}
export type RuleValidation = { ok: true; rule: Rule } | { ok: false; errors: RuleError[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const str = (v: unknown): string | null => (typeof v === "string" ? v.trim() : null);
const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A bare executable file name: no folders, no wildcards, ends in .exe. */
export const EXE_RE = /^[^\\/:*?"<>|]+\.exe$/i;

function validateTrigger(t: unknown, p: string, errors: RuleError[]): Trigger | null {
  if (!isObj(t) || !has(TRIGGER_KINDS, t.kind)) {
    errors.push({ path: `${p}.kind`, code: "kind" });
    return null;
  }
  const before = errors.length;
  let out: Trigger | null = null;
  switch (t.kind) {
    case "app": {
      const exe = str(t.exe);
      if (!exe) errors.push({ path: `${p}.exe`, code: "required" });
      else if (!EXE_RE.test(exe) || exe.length > 260) errors.push({ path: `${p}.exe`, code: "exe" });
      else out = { kind: "app", exe };
      break;
    }
    case "time": {
      const at = str(t.at);
      if (!at || !TIME_RE.test(at)) errors.push({ path: `${p}.at`, code: "time" });
      let days: number[] | undefined;
      if (t.days !== undefined) {
        if (!Array.isArray(t.days) || t.days.length === 0 || !t.days.every((d) => isInt(d, 0, 6)) || new Set(t.days).size !== t.days.length) {
          errors.push({ path: `${p}.days`, code: "days" });
        } else days = [...(t.days as number[])].sort((a, b) => a - b);
      }
      if (errors.length === before) out = days && days.length < 7 ? { kind: "time", at: at!, days } : { kind: "time", at: at! };
      break;
    }
    case "calendar": {
      if (!isInt(t.minutesBefore, 0, LIMITS.minutesBefore)) errors.push({ path: `${p}.minutesBefore`, code: "range" });
      let match: string | undefined;
      if (t.match !== undefined) {
        const m = str(t.match);
        if (m === null || m.length > LIMITS.text) errors.push({ path: `${p}.match`, code: "text" });
        else if (m) match = m;
      }
      if (errors.length === before) out = match ? { kind: "calendar", minutesBefore: t.minutesBefore as number, match } : { kind: "calendar", minutesBefore: t.minutesBefore as number };
      break;
    }
    case "battery":
      if (!isInt(t.below, 1, 99)) errors.push({ path: `${p}.below`, code: "range" });
      else out = { kind: "battery", below: t.below };
      break;
    case "network": {
      const name = str(t.name);
      if (!name) errors.push({ path: `${p}.name`, code: "required" });
      else if (name.length > 64) errors.push({ path: `${p}.name`, code: "text" });
      else out = { kind: "network", name };
      break;
    }
    case "idle":
      if (!isInt(t.minutes, 1, LIMITS.idleMinutes)) errors.push({ path: `${p}.minutes`, code: "range" });
      else out = { kind: "idle", minutes: t.minutes };
      break;
    case "fullscreen":
    case "mic":
      out = { kind: t.kind };
      break;
  }
  return errors.length === before ? out : null;
}

function validUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname;
  } catch {
    return false;
  }
}

function validateAction(a: unknown, p: string, errors: RuleError[]): Action | null {
  if (!isObj(a) || !has(ACTION_KINDS, a.kind)) {
    errors.push({ path: `${p}.kind`, code: "kind" });
    return null;
  }
  const textField = (field: "target" | "url" | "text" | "prompt", max: number): string | null => {
    const v = str(a[field]);
    if (!v) errors.push({ path: `${p}.${field}`, code: "required" });
    else if (v.length > max) errors.push({ path: `${p}.${field}`, code: "text" });
    else return v;
    return null;
  };
  switch (a.kind) {
    case "dnd":
    case "mute":
    case "ecoMode":
      if (typeof a.on !== "boolean") {
        errors.push({ path: `${p}.on`, code: "required" });
        return null;
      }
      return { kind: a.kind, on: a.on };
    case "theme":
      if (!has(THEME_IDS, a.theme)) {
        errors.push({ path: `${p}.theme`, code: "theme" });
        return null;
      }
      return { kind: "theme", theme: a.theme };
    case "volume":
      if (!isInt(a.percent, 0, 100)) {
        errors.push({ path: `${p}.percent`, code: "range" });
        return null;
      }
      return { kind: "volume", percent: a.percent };
    case "launch": {
      const target = textField("target", LIMITS.target);
      return target ? { kind: "launch", target } : null;
    }
    case "openUrl": {
      const url = textField("url", 2048);
      if (url && !validUrl(url)) {
        errors.push({ path: `${p}.url`, code: "url" });
        return null;
      }
      return url ? { kind: "openUrl", url } : null;
    }
    case "toast": {
      const text = textField("text", LIMITS.text);
      return text ? { kind: "toast", text } : null;
    }
    case "assistant": {
      const prompt = textField("prompt", LIMITS.prompt);
      return prompt ? { kind: "assistant", prompt } : null;
    }
  }
}

/**
 * Strict check of an untrusted value (stored rule, editor draft, AI output). On success the rule is
 * normalized: strings trimmed, unknown fields dropped, weekdays sorted (all seven = daily, omitted).
 */
export function validateRule(input: unknown): RuleValidation {
  const errors: RuleError[] = [];
  if (!isObj(input)) return { ok: false, errors: [{ path: "", code: "shape" }] };
  const id = str(input.id);
  if (!id) errors.push({ path: "id", code: "required" });
  const name = str(input.name);
  if (!name) errors.push({ path: "name", code: "required" });
  else if (name.length > LIMITS.name) errors.push({ path: "name", code: "text" });
  if (typeof input.enabled !== "boolean") errors.push({ path: "enabled", code: "required" });
  if (input.match !== "any" && input.match !== "all") errors.push({ path: "match", code: "match" });
  if (typeof input.revertOnExit !== "boolean") errors.push({ path: "revertOnExit", code: "required" });
  if (!isInt(input.cooldownSec, 0, LIMITS.cooldownSec)) errors.push({ path: "cooldownSec", code: "range" });
  let templateId: string | undefined;
  if (input.templateId !== undefined) {
    const tid = str(input.templateId);
    if (!tid) errors.push({ path: "templateId", code: "required" });
    else templateId = tid;
  }

  const triggers: Trigger[] = [];
  if (!Array.isArray(input.triggers) || input.triggers.length === 0) errors.push({ path: "triggers", code: "noTriggers" });
  else if (input.triggers.length > LIMITS.triggers) errors.push({ path: "triggers", code: "tooMany" });
  else
    input.triggers.forEach((t, i) => {
      const v = validateTrigger(t, `triggers.${i}`, errors);
      if (v) triggers.push(v);
    });

  const actions: Action[] = [];
  if (!Array.isArray(input.actions) || input.actions.length === 0) errors.push({ path: "actions", code: "noActions" });
  else if (input.actions.length > LIMITS.actions) errors.push({ path: "actions", code: "tooMany" });
  else
    input.actions.forEach((a, i) => {
      const v = validateAction(a, `actions.${i}`, errors);
      if (v) actions.push(v);
    });

  if (errors.length) return { ok: false, errors };
  const rule: Rule = {
    id: id!,
    name: name!,
    enabled: input.enabled as boolean,
    match: input.match as Rule["match"],
    triggers,
    actions,
    revertOnExit: input.revertOnExit as boolean,
    cooldownSec: input.cooldownSec as number,
  };
  if (templateId) rule.templateId = templateId;
  return { ok: true, rule };
}

// ---------------------------------------------------------------- AI drafting

/** Default parameters per kind, used by the editor when a row changes kind and to fill AI gaps. */
export function defaultTrigger(kind: Trigger["kind"]): Trigger {
  switch (kind) {
    case "app": return { kind, exe: "" };
    case "time": return { kind, at: "09:00" };
    case "calendar": return { kind, minutesBefore: 2 };
    case "battery": return { kind, below: 20 };
    case "network": return { kind, name: "" };
    case "idle": return { kind, minutes: 10 };
    case "fullscreen": return { kind };
    case "mic": return { kind };
  }
}

export function defaultAction(kind: Action["kind"]): Action {
  switch (kind) {
    case "dnd": case "mute": case "ecoMode": return { kind, on: true };
    case "theme": return { kind, theme: "obsidian" };
    case "volume": return { kind, percent: 40 };
    case "launch": return { kind, target: "" };
    case "openUrl": return { kind, url: "https://" };
    case "toast": return { kind, text: "" };
    case "assistant": return { kind, prompt: "" };
  }
}

/**
 * Best-effort shape of an untrusted object into an editable Rule (never saved as is: the editor runs
 * validateRule before Save). Unknown trigger / action kinds are dropped; known ones keep their fields.
 */
export function toDraft(input: unknown, id: string): Rule {
  const o = isObj(input) ? input : {};
  const pick = <T extends { kind: string }>(list: unknown, kinds: readonly string[], dflt: (k: never) => T): T[] =>
    (Array.isArray(list) ? list : [])
      .filter((x): x is Record<string, unknown> => isObj(x) && has(kinds, x.kind))
      .map((x) => ({ ...dflt(x.kind as never), ...x }) as T);
  return {
    id,
    name: typeof o.name === "string" ? o.name.slice(0, LIMITS.name) : "",
    enabled: typeof o.enabled === "boolean" ? o.enabled : true,
    match: o.match === "all" ? "all" : "any",
    triggers: pick<Trigger>(o.triggers, TRIGGER_KINDS, defaultTrigger),
    actions: pick<Action>(o.actions, ACTION_KINDS, defaultAction),
    revertOnExit: typeof o.revertOnExit === "boolean" ? o.revertOnExit : false,
    cooldownSec: isInt(o.cooldownSec, 0, LIMITS.cooldownSec) ? o.cooldownSec : 0,
  };
}

/** The first JSON object in a model reply (tolerates ```json fences and stray prose); null if none parses. */
export function extractJson(reply: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(reply);
  const body = fenced ? fenced[1] : reply;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

export const RULE_SYSTEM_PROMPT = `You turn a Windows user's plain-language automation request into ONE Halo dock rule.
Reply with a single JSON object and nothing else: no prose, no markdown, no code fences.

TypeScript schema (omit "id"; Halo assigns it):
type Trigger =
  | { "kind": "app"; "exe": string }                      // foreground app, bare exe name, e.g. "Photoshop.exe", "code.exe", "chrome.exe"
  | { "kind": "time"; "at": "HH:MM"; "days"?: number[] }  // 24 h clock; days 0=Sunday..6=Saturday, omit for every day
  | { "kind": "calendar"; "minutesBefore": number; "match"?: string } // before a calendar event, optional title filter
  | { "kind": "battery"; "below": number }                // on battery and below this percent (1-99)
  | { "kind": "network"; "name": string }                 // connected Wi-Fi / network name
  | { "kind": "idle"; "minutes": number }                 // no input for N minutes
  | { "kind": "fullscreen" }                              // a fullscreen app or game is in front
  | { "kind": "mic" };                                    // the microphone is in use (a call)
type Action =
  | { "kind": "dnd"; "on": boolean }                      // Windows do not disturb / focus assist
  | { "kind": "theme"; "theme": ${THEME_IDS.map((t) => `"${t}"`).join(" | ")} }
  | { "kind": "volume"; "percent": number }               // 0-100
  | { "kind": "mute"; "on": boolean }
  | { "kind": "launch"; "target": string }                // app name, exe or path to open
  | { "kind": "openUrl"; "url": string }                  // http(s) only
  | { "kind": "toast"; "text": string }                   // short notification
  | { "kind": "assistant"; "prompt": string }             // ask the Halo assistant
  | { "kind": "ecoMode"; "on": boolean };                 // Halo eco mode (fewer refreshes, saves battery)
interface Rule {
  "name": string;              // short title, max 80 chars, in the user's language
  "enabled": true;
  "match": "any" | "all";      // how several triggers combine
  "triggers": Trigger[];       // 1-8
  "actions": Action[];         // 1-12
  "revertOnExit": boolean;     // undo the actions when the trigger stops (true for "while ..." states like an app in front)
  "cooldownSec": number;       // 0-86400, minimum seconds between runs
}
Use only these kinds and fields. If the request is impossible with this schema, return the closest useful rule.`;

export type FromTextResult = { ok: true; rule: Rule; errors: RuleError[] } | { ok: false; code: "empty" | "notConfigured" | "unparseable" | "failed"; message?: string };

/**
 * Asks the configured model for a rule. Never saves: the caller opens the editor with `rule` (a draft;
 * `errors` lists what the user still has to fix before Save is allowed).
 */
export async function ruleFromText(text: string, id: string): Promise<FromTextResult> {
  const request = text.trim();
  if (!request) return { ok: false, code: "empty" };
  const { aiComplete, isAiError } = await import("../ai");
  let reply: string;
  try {
    const res = await aiComplete({
      purpose: "automation",
      temperature: 0,
      maxTokens: 800,
      messages: [
        { role: "system", content: RULE_SYSTEM_PROMPT },
        { role: "user", content: request.slice(0, 2000) },
      ],
    });
    reply = res.content;
  } catch (e) {
    if (isAiError(e, "ai.notConfigured")) return { ok: false, code: "notConfigured" };
    return { ok: false, code: "failed", message: typeof e === "string" ? e : e instanceof Error ? e.message : String(e) };
  }
  const json = extractJson(reply);
  if (!isObj(json)) return { ok: false, code: "unparseable" };
  const draft = toDraft(json, id);
  const checked = validateRule(draft);
  return checked.ok ? { ok: true, rule: checked.rule, errors: [] } : { ok: true, rule: draft, errors: checked.errors };
}
