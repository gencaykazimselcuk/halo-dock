// Predictive dock model (H-07). Pure: no Tauri, no DOM — self-check: node scripts/check-predict.mjs.
//
// Per app key (lower-cased exe stem, "spotify"), decayed counts in 48 buckets: 24 hours-of-day on
// weekdays (0..23) and on weekends (24..47). Every weight is stored relative to the app's reference
// time `t` and decays with a 14-day half-life; reading multiplies by the decay since `t`. A "follows"
// table counts app B opened within 10 minutes after app A. Screen-time bootstrap goes into `b`, a
// time-agnostic count that only feeds the frequency term (it has no per-app hours).

export const HALF_LIFE_MS = 14 * 24 * 3600_000;
export const FOLLOW_WINDOW_MS = 10 * 60_000;
/** Re-activations of the same app inside this window are one use, not many (alt-tab churn). */
export const REPEAT_WINDOW_MS = 20 * 60_000;
export const PRUNE_AFTER_MS = 60 * 24 * 3600_000;
/** Decayed uses an app needs before it is ever suggested. */
export const MIN_APP_EVIDENCE = 3;
/** Decayed uses across all apps before anything is suggested: a new user sees nothing, not noise. */
export const MIN_TOTAL_EVIDENCE = 10;
export const MIN_SCORE = 1;
/** Follow pairs need this many decayed observations before they count. */
export const MIN_FOLLOWS = 2;
const FREQ_WEIGHT = 0.12;
const FOLLOW_WEIGHT = 1.5;
const NEIGHBOUR = 0.5;
const OTHER_DAYTYPE = 0.25;
const MAX_FOLLOWS_PER_APP = 8;
const BUCKETS = 48;

export interface AppStats {
  /** 48 decayed counts relative to `t`. */
  h: number[];
  /** Screen-time bootstrap weight relative to `t`. */
  b: number;
  /** Reference time of `h` / `b` (ms). */
  t: number;
  /** Last time the app was used (ms); drives pruning and the repeat window. */
  seen: number;
}

export interface FollowStat {
  w: number;
  t: number;
}

export interface PredictStats {
  v: 1;
  apps: Record<string, AppStats>;
  /** follows[a][b]: b opened shortly after a. */
  follows: Record<string, Record<string, FollowStat>>;
  /** The app that was last used, and when: the "A" for the next follow. */
  last: { key: string; at: number } | null;
  /** Screen-time history already imported. */
  boot: boolean;
}

export type PredictReason = { kind: "timeOfDay"; hour: number } | { kind: "follows"; after: string } | { kind: "frequent" };

export interface Prediction {
  appKey: string;
  score: number;
  reason: PredictReason;
}

export function emptyStats(): PredictStats {
  return { v: 1, apps: {}, follows: {}, last: null, boot: false };
}

/** "C:\x\Spotify.exe" / "Spotify" / "shell:AppsFolder\x!App" -> "spotify". */
export function appKeyOf(name: string): string {
  const base = (name.split("!").pop() ?? name).split(/[\\/]/).pop() ?? "";
  return base.toLowerCase().replace(/\.(exe|lnk)$/, "").trim();
}

/** Never suggested: the shell itself, Halo, lock / system hosts. */
const IGNORED = new Set([
  "",
  "halo",
  "explorer",
  "lockapp",
  "searchhost",
  "searchapp",
  "shellexperiencehost",
  "startmenuexperiencehost",
  "applicationframehost",
  "textinputhost",
  "systemsettings",
  "taskmgr",
  "unknown",
]);

export function isIgnoredKey(key: string): boolean {
  return IGNORED.has(key);
}

export function decay(sinceMs: number): number {
  return sinceMs <= 0 ? 1 : Math.pow(0.5, sinceMs / HALF_LIFE_MS);
}

/** Bucket of a local time: hour, +24 on Saturday / Sunday. */
export function bucketOf(at: number): number {
  const d = new Date(at);
  const weekend = d.getDay() === 0 || d.getDay() === 6;
  return d.getHours() + (weekend ? 24 : 0);
}

function rebase(s: AppStats, now: number): void {
  if (now <= s.t) return;
  const f = decay(now - s.t);
  for (let i = 0; i < BUCKETS; i++) s.h[i] = round(s.h[i] * f);
  s.b = round(s.b * f);
  s.t = now;
}

const round = (x: number) => (x < 1e-3 ? 0 : Math.round(x * 1000) / 1000);

function appOf(stats: PredictStats, key: string, now: number): AppStats {
  let s = stats.apps[key];
  if (!s || !Array.isArray(s.h) || s.h.length !== BUCKETS) {
    s = { h: new Array(BUCKETS).fill(0), b: 0, t: now, seen: 0 };
    stats.apps[key] = s;
  }
  return s;
}

/**
 * One use of `key` at `at` (a launch from the dock or the app coming to the foreground). Repeats of the
 * same app inside REPEAT_WINDOW_MS only refresh `seen`. Returns true when the stats changed.
 */
export function recordUse(stats: PredictStats, rawKey: string, at: number, weight = 1): boolean {
  const key = appKeyOf(rawKey);
  if (isIgnoredKey(key)) return false;
  const prev = stats.last;
  const s = appOf(stats, key, at);
  const repeat = s.seen > 0 && at - s.seen < REPEAT_WINDOW_MS && at >= s.seen;
  if (!repeat) {
    rebase(s, at);
    s.h[bucketOf(at)] += weight;
    if (prev && prev.key !== key && at - prev.at >= 0 && at - prev.at <= FOLLOW_WINDOW_MS) {
      const row = (stats.follows[prev.key] ??= {});
      const f = row[key];
      row[key] = f ? { w: round(f.w * decay(at - f.t)) + 1, t: at } : { w: 1, t: at };
    }
  }
  s.seen = Math.max(s.seen, at);
  stats.last = { key, at };
  return true;
}

/** Screen-time bootstrap: `seconds` of foreground use on the day around `at` (no hour detail). */
export function recordBootstrap(stats: PredictStats, rawKey: string, at: number, seconds: number): void {
  const key = appKeyOf(rawKey);
  if (isIgnoredKey(key) || seconds < 120) return;
  const s = appOf(stats, key, at);
  if (at > s.t) rebase(s, at);
  s.b = round(s.b + Math.min(1, seconds / 1800) * decay(s.t - at));
  s.seen = Math.max(s.seen, at);
}

/** Drops apps unseen for 60 days, their follow pairs, and all but the strongest follows per app. */
export function prune(stats: PredictStats, now: number): PredictStats {
  for (const [key, s] of Object.entries(stats.apps)) if (now - s.seen > PRUNE_AFTER_MS) delete stats.apps[key];
  for (const [a, row] of Object.entries(stats.follows)) {
    if (!stats.apps[a]) {
      delete stats.follows[a];
      continue;
    }
    const kept = Object.entries(row)
      .filter(([b, f]) => stats.apps[b] && now - f.t <= PRUNE_AFTER_MS)
      .sort((x, y) => y[1].w * decay(now - y[1].t) - x[1].w * decay(now - x[1].t))
      .slice(0, MAX_FOLLOWS_PER_APP);
    if (kept.length === 0) delete stats.follows[a];
    else stats.follows[a] = Object.fromEntries(kept);
  }
  if (stats.last && !stats.apps[stats.last.key]) stats.last = null;
  return stats;
}

/** Decayed total uses of one app (hours + bootstrap) at `now`. */
export function evidenceOf(s: AppStats, now: number): number {
  return (s.h.reduce((a, x) => a + x, 0) + s.b) * decay(now - s.t);
}

export interface ScoreOptions {
  /** The app in front right now (follows bonus); any form appKeyOf accepts. */
  currentApp?: string | null;
  /** Keys never returned: pinned, running, blocked. */
  exclude?: Iterable<string>;
  limit?: number;
}

export function score(stats: PredictStats, now: number, opts: ScoreOptions = {}): Prediction[] {
  const exclude = new Set([...(opts.exclude ?? [])].map(appKeyOf));
  const entries = Object.entries(stats.apps);
  const total = entries.reduce((a, [, s]) => a + evidenceOf(s, now), 0);
  if (total < MIN_TOTAL_EVIDENCE) return [];
  const bucket = bucketOf(now);
  const hour = bucket % 24;
  const base = bucket - hour;
  const other = base === 0 ? 24 : 0;
  const at = (s: AppStats, offset: number, h: number) => s.h[offset + ((h + 24) % 24)];
  const window = (s: AppStats, offset: number) => at(s, offset, hour) + NEIGHBOUR * (at(s, offset, hour - 1) + at(s, offset, hour + 1));
  const current = opts.currentApp ? appKeyOf(opts.currentApp) : null;
  const followRow = current ? stats.follows[current] : undefined;

  const out: Prediction[] = [];
  for (const [key, s] of entries) {
    if (exclude.has(key) || isIgnoredKey(key) || key === current) continue;
    const k = decay(now - s.t);
    const evidence = evidenceOf(s, now);
    if (evidence < MIN_APP_EVIDENCE) continue;
    const local = (window(s, base) + OTHER_DAYTYPE * window(s, other)) * k;
    const freq = FREQ_WEIGHT * evidence;
    const f = followRow?.[key];
    const fw = f ? f.w * decay(now - f.t) : 0;
    const bonus = fw >= MIN_FOLLOWS ? FOLLOW_WEIGHT * fw : 0;
    const value = local + freq + bonus;
    if (value < MIN_SCORE) continue;
    let reason: PredictReason = { kind: "frequent" };
    const sameType = s.h.slice(base, base + 24).reduce((a, x) => a + x, 0);
    if (bonus > 0 && bonus >= local && current) reason = { kind: "follows", after: current };
    else if (local >= freq && sameType > 0 && window(s, base) / sameType >= 0.2) {
      // The peak hour near now, so the tooltip reads "around 9 AM" rather than the current hour.
      let peak = hour;
      for (const h of [hour - 1, hour + 1]) if (at(s, base, h) > at(s, base, peak)) peak = (h + 24) % 24;
      reason = { kind: "timeOfDay", hour: peak };
    }
    out.push({ appKey: key, score: Math.round(value * 1000) / 1000, reason });
  }
  out.sort((a, b) => b.score - a.score || a.appKey.localeCompare(b.appKey));
  return opts.limit !== undefined ? out.slice(0, Math.max(0, opts.limit)) : out;
}

/** Stored JSON back into stats; anything malformed starts empty. */
export function parseStats(raw: unknown): PredictStats {
  if (!raw || typeof raw !== "object") return emptyStats();
  const r = raw as Partial<PredictStats>;
  if (r.v !== 1 || typeof r.apps !== "object" || !r.apps) return emptyStats();
  const stats: PredictStats = { v: 1, apps: {}, follows: {}, last: null, boot: r.boot === true };
  for (const [key, s] of Object.entries(r.apps)) {
    if (!s || !Array.isArray(s.h) || s.h.length !== BUCKETS) continue;
    stats.apps[key] = { h: s.h.map((x) => (Number.isFinite(x) ? Number(x) : 0)), b: Number(s.b) || 0, t: Number(s.t) || 0, seen: Number(s.seen) || 0 };
  }
  if (r.follows && typeof r.follows === "object") {
    for (const [a, row] of Object.entries(r.follows)) {
      if (!row || typeof row !== "object") continue;
      stats.follows[a] = {};
      for (const [b, f] of Object.entries(row)) if (f && Number.isFinite(f.w) && Number.isFinite(f.t)) stats.follows[a][b] = { w: f.w, t: f.t };
    }
  }
  if (r.last && typeof r.last.key === "string" && Number.isFinite(r.last.at)) stats.last = { key: r.last.key, at: r.last.at };
  return stats;
}
