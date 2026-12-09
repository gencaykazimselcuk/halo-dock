// Daily briefing (H-12): pure data assembly + AI prompt. No Tauri / React imports so it runs under
// `node scripts/check-briefing.mjs` (Node strips the types). The widget (src/widgets/BriefingWidget.tsx)
// gathers the raw data, calls these helpers and caches the AI text in smart ns "briefing.cache".

import type { AiMessage } from "./ai";

export type BriefingPeriod = "morning" | "afternoon" | "evening";

/** Smart-store namespace of the cached AI brief. */
export const BRIEFING_CACHE_NS = "briefing.cache";
/** Entries kept in the cache (oldest dropped first). */
export const BRIEFING_CACHE_MAX = 6;

/** Raw inputs, as the widget collects them (calendar events, weather provider, todos, screen time). */
export interface BriefingSource {
  now: Date | number;
  events?: ReadonlyArray<{ title: string; start: string; end: string; allDay: boolean }> | null;
  weather?: {
    city: string;
    unit: "F" | "C";
    current: number | null;
    code: number | null;
    high: number | null;
    low: number | null;
    hourly?: ReadonlyArray<{ time: string; precip?: number | null }>;
  } | null;
  todos?: ReadonlyArray<{ text: string; done: boolean }> | null;
  screenTime?: {
    todaySeconds: number;
    /** Average of the previous days that have data; null when there is no history yet. */
    averageSeconds: number | null;
    topApps?: ReadonlyArray<{ app: string; domain: string | null; seconds: number }>;
  } | null;
}

export interface BriefingEvent {
  title: string;
  /** "HH:MM" local, "" for all-day events. */
  start: string;
  end: string;
  allDay: boolean;
  day: "today" | "tomorrow";
  /** Minutes from now to the start (negative = already running). */
  inMinutes: number;
}

/** The compact JSON handed to the AI: titles and times only, never descriptions / locations / URLs. */
export interface BriefingInput {
  date: string;
  time: string;
  period: BriefingPeriod;
  events: BriefingEvent[];
  weather: { city: string; unit: "F" | "C"; now: number | null; high: number | null; low: number | null; condition: string; rainChance: number | null } | null;
  todos: { open: number; done: number; top: string[] } | null;
  screenTime: { todayMinutes: number; averageMinutes: number | null; deltaPercent: number | null; topApps: { name: string; minutes: number }[] } | null;
}

export interface BriefingCacheEntry {
  text: string;
  /** Epoch ms. */
  at: number;
  lang: string;
}
export interface BriefingCache {
  entries: Record<string, BriefingCacheEntry>;
}
export const EMPTY_BRIEFING_CACHE: BriefingCache = { entries: {} };

const MAX_EVENTS = 5;
const MAX_TODOS = 3;
const MAX_APPS = 3;
const MAX_TEXT = 80;

const pad = (n: number) => String(n).padStart(2, "0");
const toDate = (d: Date | number) => (typeof d === "number" ? new Date(d) : d);

/** Local "YYYY-MM-DD". */
export function localDay(date: Date | number): string {
  const d = toDate(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function hhmm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** morning before 12:00, afternoon before 18:00, evening after. */
export function periodOf(date: Date | number): BriefingPeriod {
  const h = toDate(date).getHours();
  if (h < 12) return "morning";
  if (h < 18) return "afternoon";
  return "evening";
}

/** Cache key: one brief per local day and period. */
export function briefingCacheKey(date: Date | number): string {
  return `${localDay(date)}:${periodOf(date)}`;
}

/** Keeps the newest `max` entries after inserting `entry` under `key`. */
export function putBriefingCache(cache: BriefingCache | null | undefined, key: string, entry: BriefingCacheEntry, max = BRIEFING_CACHE_MAX): BriefingCache {
  const entries = { ...(cache?.entries ?? {}), [key]: entry };
  const kept = Object.entries(entries)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, max);
  return { entries: Object.fromEntries(kept) };
}

function clip(text: string, max = MAX_TEXT): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** WMO weather code -> plain English condition (for the model; the UI localizes its own labels). */
export function weatherCondition(code: number | null): string {
  if (code === null) return "unknown";
  if (code === 0) return "clear";
  if (code === 1) return "mainly clear";
  if (code === 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunderstorm";
  return "unknown";
}

/** Assemble the compact briefing input. Pure: same source, same output. */
export function buildBriefingInput(src: BriefingSource): BriefingInput {
  const now = toDate(src.now);
  const nowMs = now.getTime();
  const period = periodOf(now);
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const tomorrowEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2).getTime();
  // Rest of today; in the evening also tomorrow, so the recap can point at what comes next.
  const horizon = period === "evening" ? tomorrowEnd : tomorrowStart;

  const events: BriefingEvent[] = (src.events ?? [])
    .map((e) => ({ e, start: new Date(e.start).getTime(), end: new Date(e.end).getTime() }))
    .filter((x) => Number.isFinite(x.start) && Number.isFinite(x.end) && x.end > nowMs && x.start < horizon && x.end > dayStart)
    .sort((a, b) => Number(b.e.allDay) - Number(a.e.allDay) || a.start - b.start)
    .slice(0, MAX_EVENTS)
    .map(({ e, start, end }) => ({
      title: clip(e.title || "Untitled"),
      start: e.allDay ? "" : hhmm(new Date(start)),
      end: e.allDay ? "" : hhmm(new Date(end)),
      allDay: e.allDay,
      day: start >= tomorrowStart ? ("tomorrow" as const) : ("today" as const),
      inMinutes: Math.round((start - nowMs) / 60_000),
    }));

  let weather: BriefingInput["weather"] = null;
  if (src.weather) {
    const w = src.weather;
    const next12 = (w.hourly ?? []).slice(0, 12).map((h) => h.precip).filter((p): p is number => typeof p === "number" && Number.isFinite(p));
    weather = {
      city: clip(w.city, 40),
      unit: w.unit,
      now: w.current === null ? null : Math.round(w.current),
      high: w.high === null ? null : Math.round(w.high),
      low: w.low === null ? null : Math.round(w.low),
      condition: weatherCondition(w.code),
      rainChance: next12.length ? Math.round(Math.max(...next12)) : null,
    };
  }

  let todos: BriefingInput["todos"] = null;
  if (src.todos) {
    const open = src.todos.filter((t) => !t.done);
    todos = { open: open.length, done: src.todos.length - open.length, top: open.slice(0, MAX_TODOS).map((t) => clip(t.text)) };
  }

  let screenTime: BriefingInput["screenTime"] = null;
  if (src.screenTime) {
    const s = src.screenTime;
    const today = Math.round(Math.max(0, s.todaySeconds) / 60);
    const avg = s.averageSeconds && s.averageSeconds > 0 ? Math.round(s.averageSeconds / 60) : null;
    screenTime = {
      todayMinutes: today,
      averageMinutes: avg,
      deltaPercent: avg ? Math.round(((today - avg) / avg) * 100) : null,
      topApps: [...(s.topApps ?? [])]
        .sort((a, b) => b.seconds - a.seconds)
        .slice(0, MAX_APPS)
        .map((a) => ({ name: clip(a.domain ?? a.app, 40), minutes: Math.round(a.seconds / 60) })),
    };
  }

  return { date: localDay(now), time: hhmm(now), period, events, weather, todos, screenTime };
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English", fr: "French", es: "Spanish", de: "German", tr: "Turkish", ar: "Arabic", ja: "Japanese",
  pt: "Portuguese", it: "Italian", ru: "Russian", ko: "Korean", zh: "Chinese", nl: "Dutch", fa: "Persian",
};

/** System + user messages for aiComplete({ purpose: "briefing" }). */
export function buildBriefingPrompt(input: BriefingInput, lang: string): AiMessage[] {
  const language = LANGUAGE_NAMES[lang] ?? "English";
  const recap = input.period === "evening";
  const system = [
    "You are Halo, a calm desktop assistant writing a short daily briefing.",
    recap
      ? "It is evening: write a gentle recap of today (screen time, finished tasks) and mention what is next only if something is scheduled."
      : `It is the ${input.period}: tell the user what matters for the rest of the day.`,
    `Write 2 or 3 short sentences in ${language}. Plain prose only: no lists, no markdown, no emoji, no greeting line.`,
    "Use only the facts in the JSON. Never invent events, tasks or numbers. Skip sections that are null or empty.",
    "Times in the JSON are local 24-hour HH:MM; temperatures are in the given unit; durations are minutes.",
  ].join(" ");
  return [
    { role: "system", content: system },
    { role: "user", content: JSON.stringify(input) },
  ];
}

/** Trims model output to clean prose (drops wrapping quotes / markdown bullets). */
export function cleanBriefingText(text: string): string {
  return text
    .trim()
    .replace(/^["“]+|["”]+$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+\.)\s+/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\*\*/g, "")
    .trim();
}
