// Daily Briefing (H-12): a greeting tile with the next event or a weather glance; the flyout gathers
// Next up (calendar), Weather today, Todos (every Todos widget on the dock), Screen time (today vs the
// 7-day average) and an optional "Halo brief" written by the AI from a compact JSON of the above
// (src/smart/briefing.ts), cached per day + period in smart ns "briefing.cache". Evenings turn into a
// "Today's recap". Everything but the brief works without AI.

import { CalendarDays, Hourglass, ListTodo, Moon, RefreshCw, Sparkles, Sun, Sunrise, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { openSettings, Popover, WidgetCard } from "../components/ui";
import { upcomingEvents } from "../engine/DataHub";
import { useI18n, type TranslationKey } from "../i18n";
import { briefingStrings } from "../i18n/smart/briefing";
import { formatCountdown, formatDuration, formatLongDate, formatTime } from "../lib/format";
import { useNow, usePreview, useProvider } from "../lib/hooks";
import { ipc } from "../lib/ipc";
import { weatherIcon } from "./WeatherWidget";
import { aiComplete, aiStatus, DEFAULT_AI_PREFS, isAiError, type AiPrefs } from "../smart/ai";
import { getSmart, setSmart } from "../smart/store";
import {
  BRIEFING_CACHE_NS,
  briefingCacheKey,
  buildBriefingInput,
  buildBriefingPrompt,
  cleanBriefingText,
  EMPTY_BRIEFING_CACHE,
  periodOf,
  putBriefingCache,
  type BriefingCache,
  type BriefingCacheEntry,
  type BriefingPeriod,
  type BriefingSource,
} from "../smart/briefing";
import type { CalendarData, CalendarEvent, ScreenTimeApp, Todo, WeatherData, WidgetProps } from "../types/halo";

// ---------------------------------------------------------------- strings

type BriefingKey = keyof typeof briefingStrings.en;
type Params = Record<string, string | number>;
const DICTS = briefingStrings as unknown as Record<string, Partial<Record<BriefingKey, string>> | undefined>;

/** Briefing strings in the active language: the feature's own locales first, then English. */
function useBriefingT() {
  const i18n = useI18n();
  const tb = useCallback(
    (key: BriefingKey, params?: Params) => {
      const template = DICTS[i18n.lang]?.[key] ?? briefingStrings.en[key];
      return params ? template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m)) : template;
    },
    [i18n.lang],
  );
  return { ...i18n, tb };
}

// ---------------------------------------------------------------- look

const PERIOD_SKY: Record<BriefingPeriod, { gradient: string; tint: string; icon: LucideIcon }> = {
  morning: { gradient: "linear-gradient(135deg in oklch, #F59E0B 0%, #F472B6 100%)", tint: "#F59E0B", icon: Sunrise },
  afternoon: { gradient: "linear-gradient(135deg in oklch, #0EA5E9 0%, #60A5FA 100%)", tint: "#38BDF8", icon: Sun },
  evening: { gradient: "linear-gradient(135deg in oklch, #4338CA 0%, #A855F7 100%)", tint: "#8B5CF6", icon: Moon },
};

function PeriodDisc({ period, size }: { period: BriefingPeriod; size: number }) {
  const sky = PERIOD_SKY[period];
  const Icon = sky.icon;
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: sky.gradient, boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.35), 0 1px 3px rgb(0 0 0 / 0.25)" }}
    >
      <Icon size={Math.round(size * 0.56)} strokeWidth={2.3} color="#fff" />
    </span>
  );
}

const deg = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v)}°`);

function conditionKey(code: number | null): TranslationKey {
  if (code === null) return "weather.cond.unknown";
  if (code === 0) return "weather.cond.clear";
  if (code === 1) return "weather.cond.mainlyClear";
  if (code === 2) return "weather.cond.partlyCloudy";
  if (code === 3) return "weather.cond.overcast";
  if (code === 45 || code === 48) return "weather.cond.fog";
  if (code >= 51 && code <= 57) return "weather.cond.drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "weather.cond.rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "weather.cond.snow";
  if (code >= 95) return "weather.cond.thunder";
  return "weather.cond.unknown";
}

// ---------------------------------------------------------------- sample data (widget picker previews)

interface ScreenSummary {
  todaySeconds: number;
  averageSeconds: number | null;
  topApps: ScreenTimeApp[];
}

const SAMPLE_SCREEN: ScreenSummary = {
  todaySeconds: 15_300,
  averageSeconds: 19_800,
  topApps: [
    { app: "Code", domain: null, seconds: 6_900 },
    { app: "chrome", domain: "github.com", seconds: 3_400 },
    { app: "Figma", domain: null, seconds: 2_100 },
  ],
};

function sampleTodos(tb: (k: BriefingKey) => string): Todo[] {
  const keys: BriefingKey[] = ["briefing.sampleTodo1", "briefing.sampleTodo2", "briefing.sampleTodo3"];
  return keys.map((k, i) => ({ id: i + 1, listId: "", text: tb(k), done: i === 2, position: i, createdAt: 0 }));
}

// ---------------------------------------------------------------- live data

/** Every Todos widget keeps its own list (keyed by instance id): merge them all. */
async function loadAllTodos(): Promise<Todo[]> {
  // Read the raw layout (not WidgetRegistry.sanitizeLayout: the registry imports this file).
  const layout = (await ipc.getLayout()) ?? [];
  const lists = layout.filter((item) => item?.widgetId === "todos" && item.instanceId).map((item) => item.instanceId);
  const results = await Promise.allSettled(lists.map((list) => ipc.listTodos(list)));
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

function dayString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Today plus the average of the previous 7 days that have any foreground time. */
async function loadScreenSummary(): Promise<ScreenSummary> {
  const now = new Date();
  const previous = Array.from({ length: 7 }, (_, i) => dayString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1 - i)));
  const [today, ...days] = await Promise.allSettled([ipc.getScreenTime(), ...previous.map((d) => ipc.getScreenTime(d))]);
  if (today.status !== "fulfilled") throw today.reason;
  const totals = days.flatMap((d) => (d.status === "fulfilled" && d.value.totalSeconds > 0 ? [d.value.totalSeconds] : []));
  return {
    todaySeconds: today.value.totalSeconds,
    averageSeconds: totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : null,
    topApps: today.value.topApps,
  };
}

type AiState = { kind: "unknown" } | { kind: "off" } | { kind: "setup" } | { kind: "ready" };

// ---------------------------------------------------------------- pieces

function Section(props: { icon: LucideIcon; title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  const Icon = props.icon;
  return (
    <section className={`flex min-w-0 flex-col gap-1.5 rounded-xl px-3 py-2.5 ${props.className ?? ""}`} style={{ background: "var(--lb-card)" }}>
      <header className="flex items-center gap-1.5">
        <Icon size={12} strokeWidth={2.4} className="shrink-0 lb-muted" />
        <h3 className="m-0 min-w-0 flex-1 truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] lb-muted">{props.title}</h3>
        {props.aside}
      </header>
      {props.children}
    </section>
  );
}

function NextUp({ events, nowMs, connected, sample }: { events: CalendarEvent[]; nowMs: number; connected: boolean; sample: string | null }) {
  const { tb } = useBriefingT();
  const now = new Date(nowMs);
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const horizon = periodOf(now) === "evening" ? tomorrowStart + 86_400_000 : tomorrowStart;
  const list = events
    .filter((e) => new Date(e.end).getTime() > nowMs && new Date(e.start).getTime() < horizon)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start))
    .slice(0, 3);

  if (!connected) {
    return (
      <button className="lb-focus self-start border-none bg-transparent p-0 text-[12px] font-medium" style={{ color: "var(--lb-accent)" }} onClick={() => openSettings("calendar")}>
        {tb("briefing.noCalendar")}
      </button>
    );
  }
  if (list.length === 0) {
    return (
      <div className="leading-snug">
        <div className="text-[12.5px] font-medium">{tb("briefing.nothingNext")}</div>
        <div className="text-[11.5px] lb-muted">{tb("briefing.freeRest")}</div>
      </div>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {list.map((e, i) => {
        const start = new Date(e.start);
        const minutes = (start.getTime() - nowMs) / 60_000;
        const running = minutes <= 0;
        const tomorrow = start.getTime() >= tomorrowStart;
        const when = e.allDay ? tb("briefing.allDay") : tomorrow ? `${tb("briefing.tomorrow")} ${formatTime(start)}` : formatTime(start);
        const soon = !e.allDay && minutes > 0 && minutes <= 10;
        return (
          <li key={e.uid} className="flex min-w-0 items-center gap-2 text-[12.5px]">
            <span className="h-[18px] w-[3px] shrink-0 rounded-full" style={{ background: running ? "var(--lb-green)" : e.allDay ? "var(--lb-purple)" : "var(--lb-accent)", opacity: i === 0 ? 1 : 0.6 }} />
            <span className="w-[62px] shrink-0 truncate tabular-nums lb-muted">{when}</span>
            <span className={`min-w-0 flex-1 truncate ${i === 0 ? "font-semibold" : ""}`}>{sample ?? e.title}</span>
            {i === 0 && !e.allDay && (
              <span className="shrink-0 text-[11px] font-semibold tabular-nums" style={{ color: running ? "var(--lb-green)" : soon ? "var(--lb-red)" : "var(--lb-accent)" }}>
                {running ? tb("briefing.now") : formatCountdown(minutes, true)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function WeatherToday({ weather }: { weather: WeatherData | null }) {
  const { t, tb } = useBriefingT();
  if (!weather) {
    return (
      <button className="lb-focus self-start border-none bg-transparent p-0 text-start text-[12px] font-medium" style={{ color: "var(--lb-accent)" }} onClick={() => openSettings("widgets")}>
        {tb("briefing.noWeather")}
      </button>
    );
  }
  const Icon = weatherIcon(weather.code, weather.isDay);
  const sunny = weather.isDay && weather.code !== null && weather.code <= 2;
  const rain = Math.max(0, ...weather.hourly.slice(0, 12).map((h) => h.precip ?? 0));
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Icon size={26} strokeWidth={2} className="shrink-0" style={{ color: sunny ? "oklch(80% 0.15 80)" : "var(--lb-text)" }} />
      <div className="min-w-0 leading-tight">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[20px] font-light tabular-nums">{deg(weather.current)}</span>
          <span className="truncate text-[11.5px] lb-muted">{t(conditionKey(weather.code))}</span>
        </div>
        <div className="truncate text-[11px] tabular-nums lb-muted">
          {tb("briefing.highLow", { high: deg(weather.high), low: deg(weather.low) })}
          {rain >= 30 ? ` · ${tb("briefing.rain", { n: Math.round(rain) })}` : ""}
        </div>
      </div>
    </div>
  );
}

function ScreenTime({ summary, showApps }: { summary: ScreenSummary | null; showApps: boolean }) {
  const { tb } = useBriefingT();
  if (!summary) return <div className="h-[34px] rounded-md motion-safe:animate-pulse" style={{ background: "var(--lb-track)" }} />;
  const { todaySeconds, averageSeconds } = summary;
  const max = Math.max(todaySeconds, averageSeconds ?? 0, 1);
  const delta = averageSeconds ? Math.round(((todaySeconds - averageSeconds) / averageSeconds) * 100) : null;
  const apps = [...summary.topApps].sort((a, b) => b.seconds - a.seconds).slice(0, 3);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[20px] font-light tabular-nums leading-none">{formatDuration(todaySeconds)}</span>
        <span className="truncate text-[11px] tabular-nums lb-muted">{averageSeconds ? tb("briefing.avg", { d: formatDuration(averageSeconds) }) : tb("briefing.noHistory")}</span>
      </div>
      {/* Today against the 7-day average, on one shared scale. */}
      <div className="relative h-[5px] rounded-full" style={{ background: "var(--lb-track)" }} role="img" aria-label={delta === null ? tb("briefing.noHistory") : undefined}>
        <div className="h-full rounded-full" style={{ width: `${(todaySeconds / max) * 100}%`, background: "var(--lb-accent)" }} />
        {averageSeconds ? <span className="absolute top-[-3px] h-[11px] w-[2px] -translate-x-1/2 rounded-full" style={{ left: `${(averageSeconds / max) * 100}%`, background: "var(--lb-text)", opacity: 0.7 }} /> : null}
      </div>
      {delta !== null && (
        <div className="text-[11px] lb-muted">
          {Math.abs(delta) < 5 ? tb("briefing.vsAvgSame") : delta > 0 ? tb("briefing.vsAvgUp", { n: delta }) : tb("briefing.vsAvgDown", { n: -delta })}
        </div>
      )}
      {showApps && apps.length > 0 && (
        <div className="mt-0.5 flex flex-col gap-1">
          {apps.map((a) => (
            <div key={`${a.app}-${a.domain ?? ""}`} className="flex flex-col gap-0.5 text-[11.5px]">
              <div className="flex justify-between gap-2">
                <span className="truncate">{a.domain ?? a.app}</span>
                <span className="shrink-0 tabular-nums lb-muted">{formatDuration(a.seconds)}</span>
              </div>
              <div className="h-[3px] rounded-full" style={{ background: "var(--lb-track)" }}>
                <div className="h-full rounded-full" style={{ width: `${(a.seconds / apps[0].seconds) * 100}%`, background: "var(--lb-accent)", opacity: 0.75 }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Todos({ todos, recap }: { todos: Todo[] | null; recap: boolean }) {
  const { tb } = useBriefingT();
  if (!todos) return <div className="h-[34px] rounded-md motion-safe:animate-pulse" style={{ background: "var(--lb-track)" }} />;
  const open = todos.filter((x) => !x.done);
  const done = todos.length - open.length;
  if (todos.length === 0) return <div className="text-[11.5px] lb-muted">{tb("briefing.noTodos")}</div>;
  return (
    <div className="flex flex-col gap-1">
      {recap && done > 0 && <div className="text-[12.5px] font-medium" style={{ color: "var(--lb-green)" }}>{tb("briefing.todosDone", { n: done })}</div>}
      {open.length === 0 ? (
        <div className="text-[12.5px] lb-muted">{tb("briefing.todosNone")}</div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {open.slice(0, 3).map((x) => (
            <li key={`${x.listId}-${x.id}`} className="flex min-w-0 items-center gap-2 text-[12.5px]">
              <span className="h-[11px] w-[11px] shrink-0 rounded-full" style={{ boxShadow: "inset 0 0 0 1.5px var(--lb-faint)" }} />
              <span className="min-w-0 flex-1 truncate">{x.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HaloBrief(props: { period: BriefingPeriod; entry: BriefingCacheEntry | null; busy: boolean; error: boolean; onRefresh: () => void; disabled: boolean }) {
  const { tb } = useBriefingT();
  const { period, entry, busy, error, onRefresh, disabled } = props;
  const tint = PERIOD_SKY[period].tint;
  return (
    <section
      aria-busy={busy}
      className="relative flex flex-col gap-1.5 overflow-hidden rounded-xl px-3 py-2.5"
      style={{
        background: `linear-gradient(135deg in oklch, color-mix(in oklch, ${tint} 16%, var(--lb-card)) 0%, var(--lb-card) 70%)`,
        boxShadow: `inset 0 0 0 1px color-mix(in oklch, ${tint} 28%, transparent)`,
      }}
    >
      <header className="flex items-center gap-1.5">
        <Sparkles size={12} strokeWidth={2.4} className="shrink-0" style={{ color: tint }} />
        <h3 className="m-0 min-w-0 flex-1 truncate text-[10.5px] font-semibold uppercase tracking-[0.06em]" style={{ color: tint }}>
          {period === "evening" ? `${tb("briefing.brief")} · ${tb("briefing.recap")}` : tb("briefing.brief")}
        </h3>
        <button className="lb-icon-btn h-6 w-6 shrink-0" aria-label={tb("briefing.refresh")} title={tb("briefing.refresh")} disabled={busy || disabled} onClick={onRefresh} style={{ opacity: busy || disabled ? 0.5 : 1 }}>
          <RefreshCw size={12} strokeWidth={2.4} className={busy ? "motion-safe:animate-spin" : ""} />
        </button>
      </header>
      <div aria-live="polite">
        {busy && !entry ? (
          <div className="flex flex-col gap-1.5 py-0.5" aria-label={tb("briefing.writing")}>
            {[100, 92, 64].map((w) => (
              <span key={w} className="h-[9px] rounded-full motion-safe:animate-pulse" style={{ width: `${w}%`, background: "var(--lb-track)" }} />
            ))}
          </div>
        ) : entry ? (
          <p className="m-0 text-[12.5px] leading-[1.5] transition-opacity duration-300 motion-reduce:transition-none" style={{ opacity: busy ? 0.55 : 1 }}>{entry.text}</p>
        ) : error ? (
          <p className="m-0 text-[12px]" style={{ color: "var(--lb-amber)" }}>{tb("briefing.error")}</p>
        ) : null}
      </div>
      {entry && !busy && entry.at > 0 && <div className="text-[10.5px] lb-faint">{tb("briefing.generatedAt", { time: formatTime(new Date(entry.at)) })}</div>}
    </section>
  );
}

// ---------------------------------------------------------------- widget

export function BriefingWidget({ span }: WidgetProps) {
  const { t, tb, lang } = useBriefingT();
  const preview = usePreview();
  const nowMs = useNow(60_000);
  const now = new Date(nowMs);
  const period = periodOf(now);
  const calendar = useProvider<CalendarData>("calendar");
  const weatherView = useProvider<WeatherData>("weather");
  const weather = weatherView.data;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  // Calendar: the DataHub's upcoming list (sample feed in the picker preview).
  const sampleTitle = calendar.isSample ? t("toast.test.sampleMeeting") : null;
  const events: CalendarEvent[] = calendar.isSample ? (calendar.data?.events ?? []) : calendar.data ? upcomingEvents(nowMs).map((u) => u.event) : [];
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const nextTimed = events.find((e) => !e.allDay && new Date(e.end).getTime() > nowMs && new Date(e.start).getTime() < tomorrowStart);

  // Flyout data, loaded on open.
  const [todos, setTodos] = useState<Todo[] | null>(null);
  const [screen, setScreen] = useState<ScreenSummary | null>(null);
  const [ai, setAi] = useState<AiState>({ kind: "unknown" });
  const [cache, setCache] = useState<BriefingCache>(EMPTY_BRIEFING_CACHE);
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const attempted = useRef<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    if (!open) return;
    if (preview) {
      setTodos(sampleTodos(tb));
      setScreen(SAMPLE_SCREEN);
      setLoaded(true);
      return;
    }
    let alive = true;
    setLoaded(false);
    void Promise.allSettled([
      loadAllTodos().then((v) => alive && setTodos(v)),
      loadScreenSummary().then((v) => alive && setScreen(v)),
      getSmart<BriefingCache>(BRIEFING_CACHE_NS, EMPTY_BRIEFING_CACHE).then((v) => alive && setCache(v)),
      Promise.all([getSmart<AiPrefs>("ai", DEFAULT_AI_PREFS), aiStatus()]).then(([prefs, status]) => {
        if (!alive) return;
        const enabled = prefs.enabled?.briefing ?? true;
        setAi(!enabled ? { kind: "off" } : status.configured ? { kind: "ready" } : { kind: "setup" });
      }),
    ]).then((results) => {
      if (!alive) return;
      if (results[0].status === "rejected") setTodos([]);
      if (results[3].status === "rejected") setAi({ kind: "setup" });
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [open, preview, tb]);

  const key = `${briefingCacheKey(now)}:${lang}`;
  const cached = cache.entries[key] ?? null;

  const generate = useCallback(async () => {
    const id = ++request.current;
    setBusy(true);
    setAiError(false);
    try {
      const source: BriefingSource = {
        now: Date.now(),
        events,
        weather,
        todos: todos ?? null,
        screenTime: screen,
      };
      const input = buildBriefingInput(source);
      const res = await aiComplete({ messages: buildBriefingPrompt(input, lang), purpose: "briefing", temperature: 0.4, maxTokens: 220 });
      const text = cleanBriefingText(res.content);
      if (id !== request.current) return;
      if (!text) throw "ai.empty: no text";
      const latest = await getSmart<BriefingCache>(BRIEFING_CACHE_NS, EMPTY_BRIEFING_CACHE).catch(() => cache);
      const next = putBriefingCache(latest, key, { text, at: Date.now(), lang });
      setCache(next);
      void setSmart(BRIEFING_CACHE_NS, next).catch(() => undefined);
    } catch (e) {
      if (id !== request.current) return;
      if (isAiError(e, "ai.notConfigured")) setAi({ kind: "setup" });
      else setAiError(true);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }, [events, weather, todos, screen, lang, key, cache]);

  // First open of a period: write the brief once (Refresh re-writes it on demand).
  useEffect(() => {
    if (!open || preview || !loaded || ai.kind !== "ready" || cached || busy || attempted.current === key) return;
    attempted.current = key;
    void generate();
  }, [open, preview, loaded, ai.kind, cached, busy, key, generate]);

  const greeting = tb(`briefing.greet.${period}` as BriefingKey);
  const recap = period === "evening";

  // ------------------------------------------------ tile
  let subline: string;
  let short: string | null = null;
  if (nextTimed) {
    const minutes = (new Date(nextTimed.start).getTime() - nowMs) / 60_000;
    const title = sampleTitle ?? nextTimed.title;
    subline = minutes <= 0 ? `${tb("briefing.now")} · ${title}` : `${title} · ${formatCountdown(minutes)}`;
    short = minutes <= 0 ? tb("briefing.now") : formatCountdown(minutes, true);
  } else if (weather) {
    subline = `${deg(weather.current)} · ${t(conditionKey(weather.code))}`;
    short = deg(weather.current);
  } else {
    subline = formatLongDate(now);
  }
  const WeatherGlyph = weather ? weatherIcon(weather.code, weather.isDay) : null;

  const brief: BriefingCacheEntry | null = preview ? { text: tb("briefing.sampleBrief"), at: 0, lang } : cached;

  return (
    <>
      <WidgetCard span={span} cardRef={ref} className="gap-2" title={`${greeting} · ${subline}`} onClick={() => !preview && setOpen((o) => !o)}>
        {span === "1x1" ? (
          <div className="flex w-full min-w-0 flex-col items-center justify-center gap-0.5 leading-tight">
            <PeriodDisc period={period} size={short ? 18 : 24} />
            {short && <span className="max-w-full truncate font-semibold tabular-nums" style={{ fontSize: "var(--lb-small)" }}>{short}</span>}
          </div>
        ) : (
          <>
            <PeriodDisc period={period} size={26} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate font-semibold">{greeting}</div>
              <div className="truncate lb-muted" style={{ fontSize: "var(--lb-small)" }}>{subline}</div>
            </div>
            {span === "3x1" && nextTimed && weather && WeatherGlyph && (
              <span className="flex shrink-0 items-center gap-1 rounded-full px-2 py-[3px]" style={{ background: "var(--lb-card-hover)", fontSize: "var(--lb-small)" }}>
                <WeatherGlyph size={13} strokeWidth={2.3} />
                <span className="tabular-nums">{deg(weather.current)}</span>
              </span>
            )}
          </>
        )}
      </WidgetCard>

      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={380} testId="briefing-popover">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2.5 px-0.5 pb-0.5">
            <PeriodDisc period={period} size={34} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[15px] font-bold">{greeting}</div>
              <div className="truncate text-[11.5px] capitalize lb-muted">{recap ? `${tb("briefing.recap")} · ${formatLongDate(now)}` : formatLongDate(now)}</div>
            </div>
            <button className="lb-icon-btn h-7 w-7 shrink-0" aria-label={t("common.close")} onClick={() => setOpen(false)}>
              <X size={15} strokeWidth={2.4} />
            </button>
          </div>

          {(preview || ai.kind === "ready") && (
            <HaloBrief period={period} entry={brief} busy={busy} error={aiError} disabled={preview || !loaded} onRefresh={() => void generate()} />
          )}

          {recap ? (
            <>
              <Section icon={Hourglass} title={tb("briefing.screenTime")}>
                <ScreenTime summary={screen} showApps />
              </Section>
              <div className="grid grid-cols-2 gap-2">
                <Section icon={ListTodo} title={tb("briefing.todos")} aside={todos && todos.length > 0 ? <Count n={todos.filter((x) => !x.done).length} label={tb("briefing.todosOpen", { n: todos.filter((x) => !x.done).length })} /> : null}>
                  <Todos todos={todos} recap />
                </Section>
                <Section icon={weather ? weatherIcon(weather.code, weather.isDay) : Sun} title={tb("briefing.weather")}>
                  <WeatherToday weather={weather} />
                </Section>
              </div>
              <Section icon={CalendarDays} title={tb("briefing.nextUp")}>
                <NextUp events={events} nowMs={nowMs} connected={Boolean(calendar.data)} sample={sampleTitle} />
              </Section>
            </>
          ) : (
            <>
              <Section icon={CalendarDays} title={tb("briefing.nextUp")}>
                <NextUp events={events} nowMs={nowMs} connected={Boolean(calendar.data)} sample={sampleTitle} />
              </Section>
              <div className="grid grid-cols-2 gap-2">
                <Section icon={weather ? weatherIcon(weather.code, weather.isDay) : Sun} title={tb("briefing.weather")}>
                  <WeatherToday weather={weather} />
                </Section>
                <Section icon={Hourglass} title={tb("briefing.screenTime")}>
                  <ScreenTime summary={screen} showApps={false} />
                </Section>
              </div>
              <Section icon={ListTodo} title={tb("briefing.todos")} aside={todos && todos.length > 0 ? <Count n={todos.filter((x) => !x.done).length} label={tb("briefing.todosOpen", { n: todos.filter((x) => !x.done).length })} /> : null}>
                <Todos todos={todos} recap={false} />
              </Section>
            </>
          )}

          {!preview && ai.kind === "setup" && (
            <button
              className="lb-focus flex items-center gap-1.5 self-center rounded-full border-none bg-transparent px-2 py-1 text-[11px] lb-muted hover:opacity-100"
              style={{ opacity: 0.85 }}
              onClick={() => {
                setOpen(false);
                openSettings("ai");
              }}
            >
              <Sparkles size={11} strokeWidth={2.4} />
              {tb("briefing.setupAi")}
            </button>
          )}
        </div>
      </Popover>
    </>
  );
}

function Count({ n, label }: { n: number; label: string }) {
  return (
    <span className="shrink-0 rounded-full px-1.5 py-[1px] text-[10.5px] font-semibold tabular-nums" title={label} style={{ background: "var(--lb-card-hover)", color: n > 0 ? "var(--lb-text)" : "var(--lb-muted)" }}>
      {label}
    </span>
  );
}
