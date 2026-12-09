// Self-check for src/smart/predict/model.ts (Node >= 22.18 strips the TypeScript types): node scripts/check-predict.mjs
import assert from "node:assert/strict";
import {
  MIN_TOTAL_EVIDENCE,
  appKeyOf,
  bucketOf,
  emptyStats,
  parseStats,
  prune,
  recordBootstrap,
  recordUse,
  score,
} from "../src/smart/predict/model.ts";

const DAY = 24 * 3600_000;
const MIN = 60_000;
/** Local times around Monday 2025-06-02. `weekdayAt(n, h, m)`: the n-th weekday before it, at h:m. */
const monday = (hour, minute = 0) => new Date(2025, 5, 2, hour, minute).getTime();
const weekdayAt = (n, hour, minute = 0) => {
  const d = new Date(2025, 5, 2, hour, minute);
  for (let left = n; left > 0; ) {
    d.setDate(d.getDate() - 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) left--;
  }
  return d.getTime();
};
const NOW_9 = monday(9, 5);
const NOW_15 = monday(15, 5);

assert.equal(appKeyOf("C:\\Program Files\\Spotify\\Spotify.exe"), "spotify");
assert.equal(appKeyOf("Code"), "code");
assert.equal(bucketOf(monday(9)), 9);
assert.equal(bucketOf(new Date(2025, 5, 1, 9).getTime()), 33); // Sunday

// --- Threshold: a brand-new user sees nothing.
{
  const s = emptyStats();
  recordUse(s, "spotify", monday(8, 50));
  recordUse(s, "code", monday(8, 55));
  assert.deepEqual(score(s, NOW_9), []);
}

// --- Time of day: Spotify every morning around 9, Excel every afternoon around 15.
const daily = () => {
  const s = emptyStats();
  for (let d = 1; d <= 12; d++) {
    recordUse(s, "C:\\Apps\\Spotify.exe", weekdayAt(d, 9, 0));
    recordUse(s, "excel", weekdayAt(d, 15, 0));
  }
  return s;
};
{
  const s = daily();
  const morning = score(s, NOW_9);
  assert.equal(morning[0].appKey, "spotify");
  assert.deepEqual(morning[0].reason, { kind: "timeOfDay", hour: 9 });
  const afternoon = score(s, NOW_15);
  assert.equal(afternoon[0].appKey, "excel");
  assert.deepEqual(afternoon[0].reason, { kind: "timeOfDay", hour: 15 });
  // Neighbouring hours are smoothed in: at 10 Spotify still leads, reason points at its 9 AM peak.
  const ten = score(s, monday(10, 5));
  assert.equal(ten[0].appKey, "spotify");
  assert.deepEqual(ten[0].reason, { kind: "timeOfDay", hour: 9 });
  // Limit.
  assert.equal(score(s, NOW_9, { limit: 1 }).length, 1);
}

// --- Pinned / running apps are excluded.
{
  const s = daily();
  const out = score(s, NOW_9, { exclude: ["Spotify"] });
  assert.ok(!out.some((p) => p.appKey === "spotify"));
}

// --- Decay: an app used heavily long ago loses to one used lately at the same hour.
{
  const s = emptyStats();
  for (let d = 0; d < 10; d++) recordUse(s, "oldapp", weekdayAt(50 + d, 9, 0));
  for (let d = 1; d <= 6; d++) recordUse(s, "newapp", weekdayAt(d, 9, 10));
  for (let d = 1; d <= 6; d++) recordUse(s, "filler", weekdayAt(d, 20, 0));
  const out = score(s, NOW_9);
  const rank = (k) => out.findIndex((p) => p.appKey === k);
  assert.ok(rank("newapp") >= 0);
  assert.ok(rank("oldapp") < 0 || rank("newapp") < rank("oldapp"), JSON.stringify(out));
  // Old evidence ten-fold still decays below a recent handful.
  const oldScore = out.find((p) => p.appKey === "oldapp")?.score ?? 0;
  assert.ok(oldScore < out[rank("newapp")].score);
}

// --- Repeat activations within 20 minutes count once.
{
  const s = emptyStats();
  for (let i = 0; i < 10; i++) recordUse(s, "chrome", monday(9, i));
  assert.equal(s.apps.chrome.h[9], 1);
}

// --- Follows: Slack is opened right after Outlook, at all hours.
{
  const s = emptyStats();
  const hours = [8, 11, 13, 16, 19, 21, 10, 14];
  hours.forEach((h, i) => {
    recordUse(s, "outlook", weekdayAt(i + 1, h, 0));
    recordUse(s, "slack", weekdayAt(i + 1, h, 4));
  });
  for (let d = 1; d <= 8; d++) recordUse(s, "notepad", weekdayAt(d, 15, 0));
  assert.ok(s.follows.outlook.slack.w >= 7);
  // Opened > 10 minutes later is not a follow.
  recordUse(s, "outlook", monday(6, 0));
  recordUse(s, "notepad", monday(6, 30));
  assert.equal(s.follows.outlook.notepad, undefined);
  const withOutlook = score(s, NOW_15, { currentApp: "C:\\Office\\OUTLOOK.EXE" });
  assert.equal(withOutlook[0].appKey, "slack");
  assert.deepEqual(withOutlook[0].reason, { kind: "follows", after: "outlook" });
  // Without Outlook in front, notepad's 3 PM habit wins.
  const alone = score(s, NOW_15, { currentApp: "explorer" });
  assert.equal(alone[0].appKey, "notepad");
  // The app in front is never suggested.
  assert.ok(!withOutlook.some((p) => p.appKey === "outlook"));
}

// --- Noise: many apps used once or twice never pass the per-app threshold.
{
  const s = emptyStats();
  for (let i = 0; i < 30; i++) recordUse(s, `app${i}`, weekdayAt(1 + (i % 5), 9, i));
  assert.deepEqual(score(s, NOW_9), []);
}

// --- Screen-time bootstrap: frequent apps surface with a "frequent" reason.
{
  const s = emptyStats();
  for (let d = 1; d <= 21; d++) {
    recordBootstrap(s, "Code", NOW_9 - d * DAY, 3 * 3600);
    recordBootstrap(s, "rare", NOW_9 - d * DAY, 60); // under two minutes: ignored
  }
  assert.ok(s.apps.code.b > MIN_TOTAL_EVIDENCE);
  assert.equal(s.apps.rare, undefined);
  const out = score(s, NOW_9);
  assert.equal(out.length, 1);
  assert.equal(out[0].appKey, "code");
  assert.deepEqual(out[0].reason, { kind: "frequent" });
}

// --- Ignored system apps.
{
  const s = daily();
  for (let d = 1; d <= 12; d++) recordUse(s, "explorer", weekdayAt(d, 9, 30));
  assert.equal(s.apps.explorer, undefined);
}

// --- Prune + round trip.
{
  const s = daily();
  recordUse(s, "ancient", NOW_9 - 70 * DAY);
  s.follows.ancient = { spotify: { w: 3, t: NOW_9 - 70 * DAY } };
  prune(s, NOW_9);
  assert.equal(s.apps.ancient, undefined);
  assert.equal(s.follows.ancient, undefined);
  const back = parseStats(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(score(back, NOW_9), score(s, NOW_9));
  assert.deepEqual(parseStats({ v: 2 }), emptyStats());
  assert.deepEqual(parseStats(null), emptyStats());
}

void MIN;
console.log("predict: ok");
