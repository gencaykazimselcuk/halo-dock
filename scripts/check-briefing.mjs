// Self-check for src/smart/briefing.ts (Node >= 23 strips the TypeScript types): node scripts/check-briefing.mjs
import assert from "node:assert/strict";
import {
  briefingCacheKey,
  buildBriefingInput,
  buildBriefingPrompt,
  cleanBriefingText,
  periodOf,
  putBriefingCache,
} from "../src/smart/briefing.ts";

// Periods: morning < 12h <= afternoon < 18h <= evening.
const at = (h, m = 0, day = 15) => new Date(2025, 4, day, h, m);
assert.equal(periodOf(at(0)), "morning");
assert.equal(periodOf(at(11, 59)), "morning");
assert.equal(periodOf(at(12)), "afternoon");
assert.equal(periodOf(at(17, 59)), "afternoon");
assert.equal(periodOf(at(18)), "evening");
assert.equal(periodOf(at(23, 59).getTime()), "evening");
assert.equal(briefingCacheKey(at(9)), "2025-05-15:morning");
assert.equal(briefingCacheKey(at(19)), "2025-05-15:evening");

const iso = (d) => d.toISOString();
const events = [
  { title: "Past standup", start: iso(at(8)), end: iso(at(8, 30)), allDay: false, description: "secret notes", location: "Room 4" },
  { title: "Design review", start: iso(at(10)), end: iso(at(10, 30)), allDay: false, description: "do not leak", location: "Zoom" },
  { title: "Lunch", start: iso(at(12, 30)), end: iso(at(13, 30)), allDay: false },
  { title: "Tomorrow sync", start: iso(at(9, 0, 16)), end: iso(at(9, 30, 16)), allDay: false },
  { title: "Holiday", start: iso(new Date(2025, 4, 15)), end: iso(new Date(2025, 4, 16)), allDay: true },
];
const source = {
  now: at(9, 15),
  events,
  weather: { city: "Paris", unit: "C", current: 14.6, code: 61, high: 18.2, low: 9.4, hourly: [{ time: "", precip: 10 }, { time: "", precip: 70 }, { time: "", precip: null }] },
  todos: [
    { text: "Ship Halo", done: false },
    { text: "Reply to   feedback", done: false },
    { text: "Book flights", done: true },
    { text: "Water plants", done: false },
    { text: "Call mom", done: false },
  ],
  screenTime: { todaySeconds: 7200, averageSeconds: 3600 * 4, topApps: [{ app: "chrome", domain: "github.com", seconds: 1200 }, { app: "Code", domain: null, seconds: 4000 }] },
};

const input = buildBriefingInput(source);
assert.equal(input.date, "2025-05-15");
assert.equal(input.time, "09:15");
assert.equal(input.period, "morning");
// All-day first, ended events dropped, tomorrow excluded before the evening.
assert.deepEqual(input.events.map((e) => e.title), ["Holiday", "Design review", "Lunch"]);
assert.equal(input.events[1].start, "10:00");
assert.equal(input.events[1].inMinutes, 45);
assert.equal(input.events[0].start, "");
assert.equal(input.weather.now, 15);
assert.equal(input.weather.condition, "rain");
assert.equal(input.weather.rainChance, 70);
assert.deepEqual(input.todos, { open: 4, done: 1, top: ["Ship Halo", "Reply to feedback", "Water plants"] });
assert.equal(input.screenTime.todayMinutes, 120);
assert.equal(input.screenTime.averageMinutes, 240);
assert.equal(input.screenTime.deltaPercent, -50);
assert.deepEqual(input.screenTime.topApps[0], { name: "Code", minutes: 67 });
assert.equal(input.screenTime.topApps[1].name, "github.com");

// Evening includes tomorrow's events for the recap.
const evening = buildBriefingInput({ ...source, now: at(20) });
assert.equal(evening.period, "evening");
assert.deepEqual(evening.events.map((e) => [e.title, e.day]), [["Holiday", "today"], ["Tomorrow sync", "tomorrow"]]);

// Missing sources stay null; no history means no average.
const bare = buildBriefingInput({ now: at(14), screenTime: { todaySeconds: 600, averageSeconds: null } });
assert.deepEqual(bare.events, []);
assert.equal(bare.weather, null);
assert.equal(bare.todos, null);
assert.equal(bare.screenTime.averageMinutes, null);
assert.equal(bare.screenTime.deltaPercent, null);

// Long titles are clipped.
const long = buildBriefingInput({ now: at(9), events: [{ title: "x".repeat(300), start: iso(at(10)), end: iso(at(11)), allDay: false }] });
assert.ok(long.events[0].title.length <= 80);

// Prompt: system + user JSON, language named, only titles/times reach the model.
const msgs = buildBriefingPrompt(input, "fr");
assert.equal(msgs.length, 2);
assert.equal(msgs[0].role, "system");
assert.match(msgs[0].content, /French/);
assert.match(msgs[0].content, /2 or 3/);
assert.equal(msgs[1].role, "user");
assert.deepEqual(JSON.parse(msgs[1].content), input);
assert.ok(!msgs[1].content.includes("secret notes"));
assert.ok(!msgs[1].content.includes("do not leak"));
assert.ok(!msgs[1].content.includes("Zoom"));
assert.match(buildBriefingPrompt(evening, "xx")[0].content, /English/);
assert.match(buildBriefingPrompt(evening, "en")[0].content, /recap/);

// Cache keeps the newest entries.
let cache = { entries: {} };
for (let i = 0; i < 8; i++) cache = putBriefingCache(cache, `k${i}`, { text: `t${i}`, at: i, lang: "en" }, 6);
assert.equal(Object.keys(cache.entries).length, 6);
assert.ok(!("k0" in cache.entries) && !("k1" in cache.entries) && "k7" in cache.entries);

assert.equal(cleanBriefingText('"- **Busy** day.\n- Rain later."'), "Busy day. Rain later.");

console.log("briefing: ok");
