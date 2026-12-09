// Frecency of picked search results / intents (Mozilla-style). Ids are result or intent ids.
// Each id keeps its last 10 pick times; every pick is worth a weight by age bucket
// (≤4 d ×1.0, ≤14 d ×0.7, ≤31 d ×0.5, ≤90 d ×0.3, older ×0.1); boost = 1 + min(1, score / 10).
// Persisted in localStorage « halo.search.frecency.v1 » (pruned to 300 ids); works without
// localStorage (node checks) and accepts an injected storage for tests. Pure apart from storage.

export interface FrecencyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const FRECENCY_KEY = "halo.search.frecency.v1";
const MAX_PICKS = 10;
const MAX_IDS = 300;
const DAY = 86_400_000;
const BUCKETS: [number, number][] = [
  [4 * DAY, 1],
  [14 * DAY, 0.7],
  [31 * DAY, 0.5],
  [90 * DAY, 0.3],
];

let injected: FrecencyStorage | null | undefined;
let memory = new Map<string, number[]>();
let lastRaw: string | null | undefined;

function storage(): FrecencyStorage | null {
  if (injected !== undefined) return injected;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Use `s` for persistence (`null` = memory only, `undefined` = default localStorage). Resets the cache. */
export function setFrecencyStorage(s: FrecencyStorage | null | undefined): void {
  injected = s;
  memory = new Map();
  lastRaw = undefined;
}

function load(): Map<string, number[]> {
  const st = storage();
  if (!st) return memory;
  let raw: string | null = null;
  try {
    raw = st.getItem(FRECENCY_KEY);
  } catch {
    return memory;
  }
  if (raw === lastRaw) return memory;
  lastRaw = raw;
  const next = new Map<string, number[]>();
  try {
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      for (const [id, picks] of Object.entries(data as Record<string, unknown>)) {
        if (!Array.isArray(picks)) continue;
        const ok = picks.filter((t): t is number => typeof t === "number" && Number.isFinite(t)).slice(-MAX_PICKS);
        if (ok.length) next.set(id, ok);
      }
    }
  } catch {
    /* corrupt value: start over */
  }
  memory = next;
  return memory;
}

function save(map: Map<string, number[]>): void {
  const st = storage();
  if (!st) return;
  try {
    const raw = JSON.stringify(Object.fromEntries(map));
    st.setItem(FRECENCY_KEY, raw);
    lastRaw = raw;
  } catch {
    /* quota / private mode: keep in memory */
  }
}

const ms = (now: number | Date | undefined) => {
  const t = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.now();
  return Number.isFinite(t) ? t : Date.now();
};

export function recordPick(id: string, now?: number | Date): void {
  if (typeof id !== "string" || !id) return;
  const t = ms(now);
  const map = load();
  const picks = [...(map.get(id) ?? []), t].sort((a, b) => a - b).slice(-MAX_PICKS);
  map.delete(id);
  map.set(id, picks);
  if (map.size > MAX_IDS) {
    // Keep the ids picked most recently.
    const keep = [...map.entries()].sort((a, b) => b[1][b[1].length - 1] - a[1][a[1].length - 1]).slice(0, MAX_IDS);
    map.clear();
    for (const [k, v] of keep) map.set(k, v);
  }
  save(map);
}

/** Sum of the age weights of the last 10 picks of `id` (0..10). */
export function frecencyScore(id: string, now?: number | Date): number {
  const picks = load().get(id);
  if (!picks) return 0;
  const t = ms(now);
  let score = 0;
  for (const p of picks) {
    const age = Math.max(0, t - p);
    score += BUCKETS.find(([max]) => age <= max)?.[1] ?? 0.1;
  }
  return score;
}

/** Multiplier >= 1 (max 2) for results the user picks often / recently. */
export function frecencyBoost(id: string, now?: number | Date): number {
  return 1 + Math.min(1, frecencyScore(id, now) / 10);
}

/** Forget every pick (settings « clear history », tests). */
export function clearFrecency(): void {
  const map = load();
  map.clear();
  save(map);
}

/** Number of ids tracked (tests). */
export function frecencySize(): number {
  return load().size;
}
