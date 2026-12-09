// Pure trigger evaluation for context automations (H-08). No Tauri / DOM imports: this file is loaded
// directly by Node in scripts/check-automations.mjs, so keep it to `import type` + plain functions.

import type { ContextState, Rule, Trigger } from "../types";
import type { UpcomingEvent } from "../../types/halo";

export interface RuleSnapshot {
  ctx: ContextState;
  now: Date;
  events: UpcomingEvent[];
}

/**
 * How a rule's triggers currently match:
 * - "active": a stateful match (app, battery, calendar, …) — enter once, exit when it stops matching.
 * - "instant": the match depends on a "time" trigger — fires enter once per matching minute, never exits.
 * - "inactive": no match.
 */
export type RuleState = "active" | "instant" | "inactive";

/** A context with nothing going on, used until the backend reports a real one. */
export const EMPTY_CONTEXT: ContextState = {
  foregroundExe: null,
  foregroundTitle: null,
  isFullscreen: false,
  idleSeconds: 0,
  onBattery: false,
  batteryPercent: null,
  networkName: null,
  micInUse: false,
  updatedAt: 0,
};

/** "C:\\Apps\\Code.EXE" / "code.exe" / " Code " → "code". */
export function normalizeExe(value: string | null | undefined): string {
  if (!value) return "";
  const base = value.trim().split(/[\\/]/).pop() ?? "";
  return base.toLowerCase().replace(/\.exe$/, "");
}

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return false;
  const x = a.trim().toLowerCase();
  return x !== "" && x === b.trim().toLowerCase();
}

/** "HH:MM" (or "H:MM") → minutes since midnight; null when malformed. */
export function parseClock(at: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(at ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Local-time minute identity, used by the engine to fire a time trigger once per matching minute. */
export function minuteKey(now: Date): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${now.getHours()}:${now.getMinutes()}`;
}

export function timeMatches(trigger: { at: string; days?: number[] }, now: Date): boolean {
  const at = parseClock(trigger.at);
  if (at === null) return false;
  if (trigger.days && trigger.days.length > 0 && !trigger.days.includes(now.getDay())) return false;
  return now.getHours() * 60 + now.getMinutes() === at;
}

/**
 * Calendar window: from `minutesBefore` before the start until the event ends. All-day events are
 * ignored (they would keep a "meeting" rule on all day); `match` is a case-insensitive title substring.
 */
export function calendarMatches(trigger: { minutesBefore: number; match?: string }, now: Date, events: UpcomingEvent[]): boolean {
  const t = now.getTime();
  const needle = trigger.match?.trim().toLowerCase() ?? "";
  const lead = Math.max(0, Number(trigger.minutesBefore) || 0) * 60_000;
  return events.some(({ event }) => {
    if (event.allDay) return false;
    const start = Date.parse(event.start);
    const end = Date.parse(event.end);
    if (Number.isNaN(start)) return false;
    const until = Number.isNaN(end) || end < start ? start : end;
    if (t < start - lead || t >= Math.max(until, start + 1)) return false;
    return needle === "" || event.title.toLowerCase().includes(needle);
  });
}

export function triggerMatches(trigger: Trigger, snap: RuleSnapshot): boolean {
  const { ctx, now, events } = snap;
  switch (trigger.kind) {
    case "app": {
      const want = normalizeExe(trigger.exe);
      return want !== "" && normalizeExe(ctx.foregroundExe) === want;
    }
    case "time":
      return timeMatches(trigger, now);
    case "calendar":
      return calendarMatches(trigger, now, events);
    case "battery":
      return ctx.onBattery && ctx.batteryPercent != null && ctx.batteryPercent < trigger.below;
    case "network":
      return sameText(ctx.networkName, trigger.name);
    case "idle":
      return ctx.idleSeconds >= Math.max(0, trigger.minutes) * 60;
    case "fullscreen":
      return ctx.isFullscreen;
    case "mic":
      return ctx.micInUse;
    default:
      return false;
  }
}

export function ruleState(rule: Rule, snap: RuleSnapshot): RuleState {
  if (!rule.enabled || !Array.isArray(rule.triggers) || rule.triggers.length === 0) return "inactive";
  const hasTime = rule.triggers.some((t) => t.kind === "time");
  if (rule.match === "all") {
    if (!rule.triggers.every((t) => triggerMatches(t, snap))) return "inactive";
    return hasTime ? "instant" : "active";
  }
  // "any": a stateful trigger keeps the rule active; a lone time match is a one-shot.
  if (rule.triggers.some((t) => t.kind !== "time" && triggerMatches(t, snap))) return "active";
  if (rule.triggers.some((t) => t.kind === "time" && triggerMatches(t, snap))) return "instant";
  return "inactive";
}

/** True when the rule's triggers match right now ("any" = OR, "all" = AND). */
export function isRuleActive(rule: Rule, snapshot: RuleSnapshot): boolean {
  return ruleState(rule, snapshot) !== "inactive";
}

// ---------------------------------------------------------------- revert stacks
//
// Several active rules may touch the same setting (dnd, theme, volume, mute, ecoMode). Each setting
// keeps a stack of `{ruleId, before}` entries, pushed when a reverting rule applies it: the newest
// entry is the value in force ("last entered wins"). When a rule exits:
// - its entry is on top → restore its `before` (the value in force before it entered) and pop it;
// - a later rule is above it → change nothing now, hand its `before` to the entry just above (so when
//   that later rule exits it restores what was there before both), and drop the entry.
// Once every rule exits, the original value is back whatever the exit order. A non-reverting change
// (revertOnExit off, or a "time" one-shot) commits the setting: its stack is cleared.

export interface StackEntry<V> {
  ruleId: string;
  before: V;
}

export function stackRemove<V>(stack: StackEntry<V>[], ruleId: string): { stack: StackEntry<V>[]; restore: { value: V } | null } {
  const next = [...stack];
  let restore: { value: V } | null = null;
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i].ruleId !== ruleId) continue;
    if (i === next.length - 1) {
      restore = { value: next[i].before };
      next.pop();
    } else {
      next[i + 1] = { ...next[i + 1], before: next[i].before };
      next.splice(i, 1);
    }
  }
  return { stack: next, restore };
}

/** Cooldown gate: may a rule (re-)enter at `now`, given its last enter time? */
export function cooldownOk(lastEnter: number | undefined, cooldownSec: number, now: number): boolean {
  if (lastEnter === undefined) return true;
  return now - lastEnter >= Math.max(0, Number(cooldownSec) || 0) * 1000;
}
