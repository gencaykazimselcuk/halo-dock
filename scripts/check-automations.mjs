// Self-check for src/smart/automations/evaluate.ts (Node >= 23 strips the TypeScript types):
// node scripts/check-automations.mjs
import assert from "node:assert/strict";
import {
  EMPTY_CONTEXT,
  calendarMatches,
  cooldownOk,
  isRuleActive,
  minuteKey,
  normalizeExe,
  parseClock,
  ruleState,
  stackRemove,
  triggerMatches,
} from "../src/smart/automations/evaluate.ts";

// Wed 2025-06-11 14:30:20 local time (getDay() === 3).
const NOW = new Date(2025, 5, 11, 14, 30, 20);
const ctx = (patch = {}) => ({ ...EMPTY_CONTEXT, ...patch });
const snap = (patch = {}, now = NOW, events = []) => ({ ctx: ctx(patch), now, events });
const rule = (triggers, extra = {}) => ({ id: "r", name: "R", enabled: true, match: "any", triggers, actions: [], revertOnExit: true, cooldownSec: 0, ...extra });
const at = (min) => new Date(NOW.getTime() + min * 60_000).toISOString();
const ev = (title, startMin, endMin, allDay = false) => ({
  event: { uid: title, title, start: at(startMin), end: at(endMin), allDay, location: null, url: null, calendar: null },
  minutesUntil: startMin,
  startTimeFormatted: "",
});

// app: case-insensitive, ".exe" optional, full paths reduced to the file name.
assert.equal(normalizeExe("C:\\Program Files\\Microsoft VS Code\\Code.EXE"), "code");
assert.equal(normalizeExe(" code "), "code");
assert.equal(normalizeExe(null), "");
assert.equal(triggerMatches({ kind: "app", exe: "code" }, snap({ foregroundExe: "Code.exe" })), true);
assert.equal(triggerMatches({ kind: "app", exe: "CODE.EXE" }, snap({ foregroundExe: "code" })), true);
assert.equal(triggerMatches({ kind: "app", exe: "code" }, snap({ foregroundExe: "codex.exe" })), false);
assert.equal(triggerMatches({ kind: "app", exe: "" }, snap({ foregroundExe: null })), false);

// time: exact minute, optional weekdays, malformed never matches.
assert.equal(parseClock("09:05"), 545);
assert.equal(parseClock("9:05"), 545);
assert.equal(parseClock("24:00"), null);
assert.equal(parseClock("nope"), null);
assert.equal(triggerMatches({ kind: "time", at: "14:30" }, snap()), true);
assert.equal(triggerMatches({ kind: "time", at: "14:31" }, snap()), false);
assert.equal(triggerMatches({ kind: "time", at: "14:30", days: [3] }, snap()), true);
assert.equal(triggerMatches({ kind: "time", at: "14:30", days: [0, 6] }, snap()), false);
assert.equal(triggerMatches({ kind: "time", at: "14:30", days: [] }, snap()), true);
// One-shot: a time match is "instant" (enter once per minute key, never an exit).
assert.equal(ruleState(rule([{ kind: "time", at: "14:30" }]), snap()), "instant");
assert.equal(ruleState(rule([{ kind: "time", at: "14:30" }]), snap({}, new Date(2025, 5, 11, 14, 31, 0))), "inactive");
assert.equal(minuteKey(NOW), minuteKey(new Date(2025, 5, 11, 14, 30, 50)));
assert.notEqual(minuteKey(NOW), minuteKey(new Date(2025, 5, 11, 14, 31, 0)));
assert.notEqual(minuteKey(NOW), minuteKey(new Date(2025, 5, 12, 14, 30, 0)));
// "all" with a time trigger is instant too; "any" with a stateful match stays active.
assert.equal(ruleState(rule([{ kind: "time", at: "14:30" }, { kind: "mic" }], { match: "all" }), snap({ micInUse: true })), "instant");
assert.equal(ruleState(rule([{ kind: "time", at: "14:30" }, { kind: "mic" }], { match: "all" }), snap()), "inactive");
assert.equal(ruleState(rule([{ kind: "time", at: "14:30" }, { kind: "mic" }]), snap({ micInUse: true })), "active");

// calendar: active from minutesBefore until the end; title match case-insensitive; all-day ignored.
const cal = (minutesBefore, match) => ({ kind: "calendar", minutesBefore, ...(match ? { match } : {}) });
assert.equal(calendarMatches(cal(5), NOW, [ev("Standup", 5, 20)]), true); // exactly at the lead edge
assert.equal(calendarMatches(cal(5), NOW, [ev("Standup", 6, 20)]), false); // too early
assert.equal(calendarMatches(cal(0), NOW, [ev("Standup", -10, 20)]), true); // in progress
assert.equal(calendarMatches(cal(0), NOW, [ev("Standup", -30, 0)]), false); // just ended
assert.equal(calendarMatches(cal(10, "STAND"), NOW, [ev("Daily standup", 5, 20)]), true);
assert.equal(calendarMatches(cal(10, "review"), NOW, [ev("Daily standup", 5, 20)]), false);
assert.equal(calendarMatches(cal(10), NOW, [ev("Holiday", -600, 600, true)]), false);
assert.equal(triggerMatches(cal(10), snap({}, NOW, [ev("A", 30, 60), ev("B", 2, 30)])), true);
assert.equal(triggerMatches(cal(10), snap({}, NOW, [])), false);

// battery: on battery and strictly below the threshold; unknown percent never matches.
assert.equal(triggerMatches({ kind: "battery", below: 20 }, snap({ onBattery: true, batteryPercent: 19 })), true);
assert.equal(triggerMatches({ kind: "battery", below: 20 }, snap({ onBattery: true, batteryPercent: 20 })), false);
assert.equal(triggerMatches({ kind: "battery", below: 20 }, snap({ onBattery: false, batteryPercent: 5 })), false);
assert.equal(triggerMatches({ kind: "battery", below: 20 }, snap({ onBattery: true, batteryPercent: null })), false);

// network, idle, fullscreen, mic.
assert.equal(triggerMatches({ kind: "network", name: "Office-WiFi" }, snap({ networkName: "office-wifi" })), true);
assert.equal(triggerMatches({ kind: "network", name: "Office" }, snap({ networkName: "office-wifi" })), false);
assert.equal(triggerMatches({ kind: "network", name: "Office" }, snap({ networkName: null })), false);
assert.equal(triggerMatches({ kind: "idle", minutes: 5 }, snap({ idleSeconds: 300 })), true);
assert.equal(triggerMatches({ kind: "idle", minutes: 5 }, snap({ idleSeconds: 299 })), false);
assert.equal(triggerMatches({ kind: "fullscreen" }, snap({ isFullscreen: true })), true);
assert.equal(triggerMatches({ kind: "fullscreen" }, snap()), false);
assert.equal(triggerMatches({ kind: "mic" }, snap({ micInUse: true })), true);
assert.equal(triggerMatches({ kind: "mic" }, snap()), false);

// any / all, disabled and empty rules.
const two = [{ kind: "fullscreen" }, { kind: "mic" }];
assert.equal(isRuleActive(rule(two), snap({ micInUse: true })), true);
assert.equal(isRuleActive(rule(two, { match: "all" }), snap({ micInUse: true })), false);
assert.equal(isRuleActive(rule(two, { match: "all" }), snap({ micInUse: true, isFullscreen: true })), true);
assert.equal(ruleState(rule(two, { match: "all" }), snap({ micInUse: true, isFullscreen: true })), "active");
assert.equal(isRuleActive(rule(two, { enabled: false }), snap({ micInUse: true })), false);
assert.equal(isRuleActive(rule([]), snap()), false);
assert.equal(isRuleActive(rule([], { match: "all" }), snap()), false);

// cooldown.
assert.equal(cooldownOk(undefined, 60, 1000), true);
assert.equal(cooldownOk(0, 60, 59_999), false);
assert.equal(cooldownOk(0, 60, 60_000), true);
assert.equal(cooldownOk(0, 0, 0), true);

// Revert stacks: last entered wins, any exit order restores the original value.
let s = [{ ruleId: "A", before: "orig" }, { ruleId: "B", before: "a" }]; // A set "a", then B set "b"
let r = stackRemove(s, "B"); // top exits: back to A's value
assert.deepEqual(r.restore, { value: "a" });
r = stackRemove(r.stack, "A");
assert.deepEqual(r.restore, { value: "orig" });
assert.deepEqual(r.stack, []);
r = stackRemove(s, "A"); // bottom exits first: B's value stays, B now restores "orig"
assert.equal(r.restore, null);
assert.deepEqual(r.stack, [{ ruleId: "B", before: "orig" }]);
r = stackRemove(r.stack, "B");
assert.deepEqual(r.restore, { value: "orig" });
// One rule with two entries interleaved with another.
s = [{ ruleId: "A", before: "x" }, { ruleId: "B", before: "a1" }, { ruleId: "A", before: "b" }];
r = stackRemove(s, "A");
assert.deepEqual(r.restore, { value: "b" }); // B's value comes back
assert.deepEqual(r.stack, [{ ruleId: "B", before: "x" }]);
assert.deepEqual(stackRemove(s, "Z"), { stack: s, restore: null });

console.log("automations: ok");
