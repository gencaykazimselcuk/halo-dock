// Predictive dock runtime (H-07): learns from app activations (`context:changed`, the dock's own app list
// and launches), bootstraps from screen-time history, persists compact stats in smart ns "predict.stats"
// (at most one write per minute) and resolves suggestions to launchable targets.
//
// Only the main dock learns and writes; extra docks and the Settings window read the stored stats.

import { listen } from "@tauri-apps/api/event";
import { ipc, isExtraDock } from "../../lib/ipc";
import type { AppEntry, AppHit } from "../../types/halo";
import { onContext } from "../context";
import { getSmart, setSmart } from "../store";
import { appKeyOf, emptyStats, isIgnoredKey, parseStats, prune, recordBootstrap, recordUse, score, type Prediction, type PredictStats } from "./model";
import { DEFAULT_PREDICT_PREFS, normalizePrefs, PREDICT_NS, PREDICT_STATS_NS, type PredictPrefs } from "./prefs";

/** How a suggested app is shown and launched (learned from the dock's AppEntry, or the installed-app index). */
export interface PredictTarget {
  name: string;
  /** What `launch_app` opens: the pin, the exe, or a Start entry. */
  path: string;
  /** `get_app_icon` key. */
  icon: string;
}

/** Persisted shape: the model's stats plus learned targets and a writer stamp. */
interface StoredStats extends PredictStats {
  targets?: Record<string, PredictTarget>;
  /** Writer stamp: a window ignores the `smart:changed` its own write caused. */
  w?: string;
}

export const SAVE_EVERY_MS = 60_000;
const BOOTSTRAP_DAYS = 21;
const MAX_TARGETS = 200;

let stats: PredictStats = emptyStats();
let targets: Record<string, PredictTarget> = {};
let prefs: PredictPrefs = DEFAULT_PREDICT_PREFS;
let loading: Promise<void> | null = null;
/** Stats arrived from the store: learning before that would be overwritten. */
let ready = false;
let learner = false;
let dirty = false;
let lastSave = 0;
let saveTimer = 0;
let lastStamp = "";
const session = Math.random().toString(36).slice(2, 8);
let writes = 0;
let foreground: string | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const l of listeners) l();
}

export function subscribePredict(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const predictVersion = () => version;
export const predictPrefs = () => prefs;
export const currentForeground = () => foreground;
export const predictStats = () => stats;

function adopt(raw: unknown): void {
  stats = parseStats(raw);
  const t = (raw as StoredStats | null)?.targets;
  targets = t && typeof t === "object" ? { ...t } : {};
}

async function reloadStats(): Promise<void> {
  const raw = await getSmart<StoredStats | null>(PREDICT_STATS_NS, null).catch(() => null);
  if (raw && raw.w && raw.w === lastStamp) return;
  adopt(raw);
  notify();
}

async function reloadPrefs(): Promise<void> {
  prefs = normalizePrefs(await getSmart<Partial<PredictPrefs>>(PREDICT_NS, DEFAULT_PREDICT_PREFS).catch(() => DEFAULT_PREDICT_PREFS));
  notify();
}

/** Loads prefs + stats once per window. */
export function ensurePredictLoaded(): Promise<void> {
  if (!loading) {
    // Window-lifetime listener: every window showing suggestions follows prefs and stats written elsewhere.
    void listen<{ ns: string }>("smart:changed", (e) => {
      if (e.payload?.ns === PREDICT_NS) void reloadPrefs();
      if (e.payload?.ns === PREDICT_STATS_NS) void reloadStats();
    }).catch(() => undefined);
    loading = Promise.all([reloadPrefs(), reloadStats()]).then(() => {
      ready = true;
    });
  }
  return loading;
}

function scheduleSave(): void {
  if (!learner) return;
  dirty = true;
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => void flush(), Math.max(0, lastSave + SAVE_EVERY_MS - Date.now()));
}

async function flush(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = 0;
  if (!dirty || !learner) return;
  dirty = false;
  lastSave = Date.now();
  prune(stats, lastSave);
  const keep = Object.entries(targets).filter(([k]) => stats.apps[k]).slice(-MAX_TARGETS);
  targets = Object.fromEntries(keep);
  lastStamp = `${session}-${++writes}`;
  const value: StoredStats = { ...stats, targets, w: lastStamp };
  await setSmart(PREDICT_STATS_NS, value).catch(() => {
    dirty = true;
  });
}

function changed(): void {
  notify();
  scheduleSave();
}

function use(raw: string, at = Date.now()): void {
  if (!learner || !ready || !prefs.enabled) return;
  if (recordUse(stats, raw, at)) changed();
}

/** Key of a path, or null for Start entries (`shell:AppsFolder\\<AUMID>` names no executable). */
const pathKey = (p: string | null | undefined) => (p && !/^shell:/i.test(p) ? appKeyOf(p) : null);

function learnTarget(app: Pick<AppEntry, "exePath" | "launchPath" | "name" | "iconKey">, known?: string): string | null {
  const key = known ?? pathKey(app.exePath) ?? pathKey(app.launchPath);
  if (!key || isIgnoredKey(key) || !app.launchPath) return key;
  const prev = targets[key];
  if (!prev || prev.path !== app.launchPath || prev.icon !== app.iconKey || prev.name !== app.name) {
    targets[key] = { name: app.name, path: app.launchPath, icon: app.iconKey };
    if (learner && stats.apps[key]) scheduleSave();
  }
  return key;
}

/** The dock launched this app (click on a pinned or suggested icon). */
export function recordDockLaunch(app: Pick<AppEntry, "exePath" | "launchPath" | "name" | "iconKey">, knownKey?: string): void {
  const key = learnTarget(app, knownKey);
  if (key) use(key);
}

/** The dock's latest app list: learns launch targets and the app in front (until H-06's context events arrive). */
export function observeDockApps(apps: AppEntry[]): void {
  for (const a of apps) learnTarget(a);
  const active = apps.find((a) => a.isActive && a.exePath);
  const key = active?.exePath ? appKeyOf(active.exePath) : null;
  if (key && key !== foreground) {
    foreground = key;
    use(key);
  }
}

/** Every key an app in the dock answers to (exe, pin / launch target, name). */
export function dockKeys(apps: AppEntry[]): Set<string> {
  const keys = new Set<string>();
  for (const a of apps) {
    for (const p of [a.exePath, a.pinnedPath, a.launchPath]) {
      const k = pathKey(p);
      if (k) keys.add(k);
    }
    keys.add(a.name.toLowerCase());
  }
  // A learned target pointing at a pin also counts (a pinned .lnk named differently from its exe).
  const paths = dockPaths(apps);
  for (const [k, t] of Object.entries(targets)) if (paths.has(t.path.toLowerCase())) keys.add(k);
  return keys;
}

function dockPaths(apps: AppEntry[]): Set<string> {
  return new Set(apps.flatMap((a) => [a.pinnedPath, a.launchPath, a.exePath].filter((p): p is string => !!p).map((p) => p.toLowerCase())));
}

// ---------------------------------------------------------------- target resolution

const searched = new Map<string, PredictTarget | null>();
const searching = new Map<string, Promise<PredictTarget | null>>();

const stem = (p: string) => appKeyOf(p).replace(/\.(url|appref-ms)$/, "");
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function pickHit(key: string, hits: AppHit[]): AppHit | undefined {
  const k = squash(key);
  return hits.find((h) => squash(stem(h.path)) === k) ?? hits.find((h) => squash(h.name) === k);
}

/** Known target now, or null (a lookup in the installed-app index starts; `notify` fires when it lands). */
export function targetOf(key: string): PredictTarget | null {
  const known = targets[key] ?? searched.get(key);
  if (known !== undefined) return known;
  if (!searching.has(key)) {
    const p = ipc
      .searchInstalledApps(key)
      .then((hits) => {
        const hit = pickHit(key, hits);
        return hit ? { name: hit.name, path: hit.path, icon: hit.path } : null;
      })
      .catch(() => null)
      .then((t) => {
        searched.set(key, t);
        searching.delete(key);
        if (t) notify();
        return t;
      });
    searching.set(key, p);
  }
  return null;
}

export function nameOf(key: string): string {
  const t = targets[key] ?? searched.get(key);
  return t?.name ?? key.charAt(0).toUpperCase() + key.slice(1);
}

export interface Suggestion extends Prediction {
  target: PredictTarget;
}

/** Top suggestions for this moment, resolved to launch targets; empty when off. */
export function suggest(apps: AppEntry[], now = Date.now(), opts: { limit?: number; currentApp?: string | null } = {}): Suggestion[] {
  if (!prefs.enabled) return [];
  const limit = opts.limit ?? prefs.maxSuggestions;
  const exclude = [...dockKeys(apps), ...prefs.blocked];
  const ranked = score(stats, now, { exclude, currentApp: opts.currentApp ?? foreground });
  const paths = dockPaths(apps);
  const out: Suggestion[] = [];
  for (const p of ranked) {
    if (out.length >= limit) break;
    const target = targetOf(p.appKey);
    if (target && !paths.has(target.path.toLowerCase())) out.push({ ...p, target });
  }
  return out;
}

export async function setPredictPrefs(next: PredictPrefs): Promise<void> {
  prefs = normalizePrefs(next);
  notify();
  await setSmart(PREDICT_NS, prefs);
}

/** "Don't suggest this". */
export async function blockSuggestion(key: string): Promise<void> {
  await ensurePredictLoaded();
  const current = normalizePrefs(await getSmart<Partial<PredictPrefs>>(PREDICT_NS, DEFAULT_PREDICT_PREFS).catch(() => prefs));
  if (current.blocked.includes(key)) return;
  await setPredictPrefs({ ...current, blocked: [...current.blocked, key] });
}

/** Settings › Predict › Reset learning: an empty model (screen-time history is not re-imported). */
export async function resetPredictLearning(): Promise<void> {
  const fresh: StoredStats = { ...emptyStats(), boot: true, targets: {}, w: `reset-${Date.now()}` };
  adopt(fresh);
  notify();
  await setSmart(PREDICT_STATS_NS, fresh);
}

// ---------------------------------------------------------------- bootstrap + startup

const dayString = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Cold start: the last three weeks of screen time, per app per day (the IPC has no per-app hours). */
async function bootstrap(alive: () => boolean): Promise<void> {
  if (stats.boot || !prefs.enabled) return;
  for (let d = BOOTSTRAP_DAYS; d >= 1 && alive(); d--) {
    const day = new Date();
    day.setDate(day.getDate() - d);
    day.setHours(12, 0, 0, 0);
    const st = await ipc.getScreenTime(dayString(day)).catch(() => null);
    if (!st) continue;
    const perApp = new Map<string, number>();
    for (const a of st.topApps) perApp.set(a.app, (perApp.get(a.app) ?? 0) + a.seconds);
    for (const [app, seconds] of perApp) recordBootstrap(stats, app, day.getTime(), seconds);
  }
  if (!alive()) return;
  stats.boot = true;
  changed();
}

/** Main dock only (src/smart/boot.ts). Returns the cleanup. */
export function startPredict(): () => void {
  let alive = true;
  const offs: Array<Promise<() => void>> = [];
  learner = !isExtraDock;
  void ensurePredictLoaded().then(() => {
    if (alive && learner) return bootstrap(() => alive);
  });
  offs.push(
    onContext((ctx) => {
      const key = ctx.foregroundExe ? appKeyOf(ctx.foregroundExe) : null;
      if (!key || key === foreground) return;
      foreground = key;
      use(key, ctx.updatedAt > 0 ? Math.min(ctx.updatedAt, Date.now()) : Date.now());
    }),
  );
  const flushNow = () => void flush();
  window.addEventListener("beforeunload", flushNow);
  return () => {
    alive = false;
    window.removeEventListener("beforeunload", flushNow);
    void flush();
    learner = false;
    for (const off of offs) void off.then((f) => f()).catch(() => undefined);
  };
}
