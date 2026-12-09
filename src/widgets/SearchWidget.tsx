// Integrated launcher: replaces the Windows Search (Win+S) overlay, which never opens over halo.
// The backend indexes Start Menu / Desktop shortcuts and App Paths executables
// (`search_installed_apps`, fuzzy + prefix: "riot" -> Client Riot, VALORANT, League of Legends);
// results render in a frosted popover directly above (or below, top dock) the search card.
// A typed local path (« C:\Projects », « %APPDATA% », « ~\Documents ») lists the folder and its
// completions instead: Enter opens it in Explorer (files are revealed, never executed).
// Command palette on top of the launcher: math and unit conversions (« 12*7 », « 5 km to mi », Enter copies),
// open windows by title, clipboard texts (only when the Clipboard widget is on the dock: it is what keeps
// that history), Lock / Sleep / Restart / Shut down / New desktop, and « kill » lists apps that stopped
// responding. Restart, Shut down and ending an app need a second Enter (the row turns red first).
// Halo group (H-11) on top: parsed intents (src/smart/search/intents.ts) — calc / convert (Enter copies),
// timers and reminders (src/smart/reminders.ts), settings tabs, weather, web — blended by score × frecency,
// plus « Ask Halo: … » (last row from 3 letters, first when the query reads as a question), which streams a
// short AI answer inline with « Continue in assistant ». Toggles: Settings › Halo › Search (smart ns "search").
//   ↑ / ↓ select · Enter launches and dismisses · Ctrl+Shift+Enter runs an app as administrator · Esc / click outside closes.
// 1x1: only the magnifying glass; a click (or the Windows key, `winKeySearch`) opens the flyout with the input.
// With `winKeySearch` on, the main dock's widget asks the backend for the lone-Win hook while it is mounted.

import { AppWindow, ArrowUpRight, BellRing, Calculator, Check, ClipboardPaste, Copy, File, Folder, Globe, Layers, Lock, MoonStar, OctagonX, Pin, PinOff, Power, RotateCcw, Search, Settings2, ShieldCheck, Sparkles, Square, Timer, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AppIcon } from "../components/AppIcon";
import { ContextMenu } from "../components/ContextMenu";
import { getHub } from "../engine/DataHub";
import { Popover, WidgetCard, openSettings } from "../components/ui";
import { LANGUAGES, getLang, useI18n, type TranslationKey } from "../i18n";
import { evaluate } from "../lib/calc";
import { fold } from "../lib/smartSearch";
import { useProvider, useSettings } from "../lib/hooks";
import { formatDayTime, formatDuration, formatTime, relativeDayWord } from "../lib/format";
import { canElevate, errorMessage, ipc, isExtraDock, subscribe, acquireWinKey } from "../lib/ipc";
import { uninstallItem } from "../lib/uninstall";
import type { AppEntry, AppHit, ClipItem, HungApp, PathHit, WeatherData, WidgetProps } from "../types/halo";
import { weatherIcon } from "./WeatherWidget";
import { DEFAULT_AI_PREFS, aiStream, isAiError } from "../smart/ai";
import { openAssistant } from "../smart/assistantBridge";
import { useSmart } from "../smart/store";
import { parseIntents } from "../smart/search/intents";
import { frecencyBoost, recordPick } from "../smart/search/frecency";
import { DEFAULT_SEARCH_PREFS, SEARCH_NS, executeIntent } from "../smart/search/execute";
import type { ScoredIntent, SearchIntent } from "../smart/search/types";

type ActionId = "lock" | "sleep" | "restart" | "shutdown" | "new-desktop";

type Item =
  | { kind: "path"; hit: PathHit }
  | { kind: "app"; hit: AppHit }
  | { kind: "calc"; expression: string; value: string }
  | { kind: "window"; hwnd: number; title: string; app: string; iconKey: string }
  | { kind: "action"; id: ActionId }
  | { kind: "hung"; app: HungApp }
  | { kind: "none-hung" }
  | { kind: "clip"; clip: ClipItem }
  | { kind: "url"; url: string }
  | { kind: "web"; query: string }
  | { kind: "intent"; scored: ScoredIntent }
  | { kind: "ask"; question: string };

/** Inline « Ask Halo » answer; `setup`: no AI provider yet. */
type Answer = { question: string; text: string; status: "streaming" | "done" | "error" | "setup"; error?: string };

const ACTIONS: { id: ActionId; label: TranslationKey; icon: LucideIcon; words: string[]; confirm?: boolean }[] = [
  { id: "lock", label: "sysmenu.lock", icon: Lock, words: ["lock", "verrouiller", "bloquear", "sperren", "kilitle", "blocca", "vergrendelen"] },
  { id: "sleep", label: "sysmenu.sleep", icon: MoonStar, words: ["sleep", "veille", "suspend", "suspendre", "energiesparen", "uyku", "slaapstand"] },
  { id: "restart", label: "sysmenu.restart", icon: RotateCcw, words: ["restart", "reboot", "redémarrer", "reiniciar", "neu starten", "riavvia", "opnieuw opstarten", "herstarten"], confirm: true },
  { id: "shutdown", label: "sysmenu.shutdown", icon: Power, words: ["shutdown", "shut down", "power off", "éteindre", "arrêter", "apagar", "herunterfahren", "spegni", "afsluiten", "uitschakelen"], confirm: true },
  { id: "new-desktop", label: "palette.newDesktop", icon: Layers, words: ["new desktop", "nouveau bureau", "virtual desktop", "bureau virtuel", "nuevo escritorio", "nieuw bureaublad"] },
];
const KILL_WORDS = ["kill", "end task", "not responding", "unresponsive", "frozen", "ne répond pas", "tuer", "fin de tâche", "bloqué", "no responde", "taak beëindigen", "reageert niet", "vastgelopen"];

/** A command word matches from 3 letters on, either way round (« redém » and « redémarrer maintenant »). */
function matchesWord(query: string, words: string[]): boolean {
  const q = fold(query);
  return q.length >= 3 && words.some((w) => {
    const f = fold(w);
    return f.startsWith(q) || q.startsWith(f);
  });
}

const itemKey = (item: Item): string =>
  item.kind === "app" || item.kind === "path"
    ? item.hit.path
    : item.kind === "window"
      ? `w${item.hwnd}`
      : item.kind === "action"
        ? item.id
        : item.kind === "hung"
          ? `h${item.app.pid}`
          : item.kind === "clip"
            ? `c${item.clip.id}`
            : item.kind === "intent"
              ? `i:${item.scored.id}`
              : item.kind;

/** Frecency id of a row: intents keep their parser id, apps / paths are keyed by path. */
const pickId = (item: Item): string =>
  item.kind === "intent" ? item.scored.id : item.kind === "app" ? `app:${item.hit.path}` : item.kind === "path" ? `path:${item.hit.path}` : itemKey(item);

/** Rounded glyph tile of a Halo row, tinted by `tone` (or filled with `solid`). */
function Tile({ icon: Icon, tone = "var(--lb-accent)", solid }: { icon: LucideIcon; tone?: string; solid?: string }) {
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
      style={solid ? { background: solid, color: "#fff", boxShadow: "0 1px 3px rgb(0 0 0 / 0.22)" } : { background: `color-mix(in srgb, ${tone} 17%, transparent)`, color: tone }}
    >
      <Icon size={14} strokeWidth={2.3} />
    </span>
  );
}

const ASK_GRADIENT = "linear-gradient(135deg, var(--lb-accent), oklch(62% 0.2 300))";

/** Right-hand hint (or pill) of a Halo row. */
function Hint({ children, pill }: { children: ReactNode; pill?: boolean }) {
  return pill ? (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium" style={{ fontSize: "calc(var(--lb-small) - 1px)", background: "var(--lb-track)", color: "var(--lb-muted)" }}>
      {children}
    </span>
  ) : (
    <span className="max-w-[40%] shrink-0 truncate lb-faint" style={{ fontSize: "var(--lb-small)" }}>
      {children}
    </span>
  );
}

function timerTitle(t: ReturnType<typeof useI18n>["t"], seconds: number, label?: string): string {
  const title = seconds % 60 === 0 && seconds < 3600 ? t("haloSearch.timer.minutes", { n: seconds / 60 }) : t("haloSearch.timer.duration", { duration: formatDuration(seconds) });
  return label ? t("haloSearch.timer.labelled", { title, label }) : title;
}

function reminderTime(at: number): string {
  const d = new Date(at);
  return relativeDayWord(d) === "today" ? formatTime(d) : formatDayTime(d);
}

type DayWeather = { code: number | null; isDay: boolean; temp: number | null; high: number | null; low: number | null };

/** Today's (or tomorrow's / a dated day's) forecast, when a Weather widget feeds the DataHub. */
function weatherFor(d: WeatherData | null, day: string): DayWeather | null {
  if (!d) return null;
  if (day === "today") return { code: d.code, isDay: d.isDay, temp: d.current, high: d.high, low: d.low };
  const index = day === "tomorrow" ? 1 : (d.daily ?? []).findIndex((x) => x.date.startsWith(day));
  const entry = index >= 0 ? d.daily?.[index] : undefined;
  return entry ? { code: entry.code, isDay: true, temp: null, high: entry.high, low: entry.low } : null;
}

const deg = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${Math.round(v)}°`);

const URL_RE = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i;

/** `C:\…`, `C:`, `d:/…`, `~\…`, `%VAR%…` (network shares are not listed). */
export function looksLikePath(q: string): boolean {
  return /^[a-z]:([\\/]|$)/i.test(q) || q.startsWith("~") || q.startsWith("%");
}

export function looksLikeUrl(q: string): boolean {
  return URL_RE.test(q) && !q.includes(" ");
}

/** Alt+Space on a dock with no Search widget: the same search, opened as a palette over the bar. */
export type SearchPalette = { anchor: RefObject<HTMLElement | null>; onClose: () => void };

export function SearchWidget({ span, preview, palette }: WidgetProps & { palette?: SearchPalette }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<AppHit[]>([]);
  const [paths, setPaths] = useState<PathHit[]>([]);
  const [selected, setSelected] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const seq = useRef(0);
  const [ctx, setCtx] = useState<{ x: number; y: number; hit: AppHit; pinned: boolean } | null>(null);
  const [windows, setWindows] = useState<AppEntry[]>([]);
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [hung, setHung] = useState<HungApp[] | null>(null);
  /** Key of the row waiting for its confirming second Enter. */
  const [armed, setArmed] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Halo row that just ran (copied / scheduled) and its confirmation. */
  const [flash, setFlash] = useState<{ key: string; label: string } | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [answerCopied, setAnswerCopied] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const [searchPrefs] = useSmart(SEARCH_NS, DEFAULT_SEARCH_PREFS);
  const [aiPrefs] = useSmart("ai", DEFAULT_AI_PREFS);
  const weather = useProvider<WeatherData>("weather");
  const isPalette = !!palette;
  const compact = span === "1x1" || isPalette;
  /** 1x1: the flyout (with the input) is open. */
  const [expanded, setExpanded] = useState(isPalette);
  const settings = useSettings();
  // The Halo menu takes the Windows key when both are on.
  const winKey = settings?.winKeySearch === true && settings.winKeyMenu !== true;

  useEffect(() => (preview || isPalette || isExtraDock || !winKey ? undefined : acquireWinKey()), [preview, isPalette, winKey]);
  // Lone Windows key: take the keyboard (the backend already brought the dock to the front).
  useEffect(
    () =>
      preview || isPalette || isExtraDock
        ? undefined
        : subscribe("winkey:press", () => {
            if (!winKey) return;
            if (compact) setExpanded(true);
            requestAnimationFrame(() => input.current?.focus());
          }),
    [preview, isPalette, compact, winKey],
  );
  // Alt+Space (`searchHotkey`): the backend chose this dock (the cursor's screen) and already gave it the keyboard.
  useEffect(
    () =>
      preview || isPalette
        ? undefined
        : subscribe("search:summon", (label) => {
            if (label !== getCurrentWindow().label) return;
            if (compact) setExpanded(true);
            requestAnimationFrame(() => input.current?.focus());
          }),
    [preview, isPalette, compact],
  );

  const openPinMenu = (e: React.MouseEvent, hit: AppHit) => {
    e.preventDefault();
    e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY };
    ipc
      .listApps()
      .then((apps) => setCtx({ ...at, hit, pinned: apps.some((a) => a.pinnedPath === hit.path) }))
      .catch((err) => setError(errorMessage(err)));
  };

  const q = query.trim();
  const isPath = looksLikePath(q);
  const lang = getLang();
  // Halo intents, ranked by parser score × how often each was picked.
  const intents = useMemo(() => {
    if (!q || isPath || preview || !searchPrefs.intents) return [];
    const boost = (id: string) => (searchPrefs.frecency ? frecencyBoost(id) : 1);
    return parseIntents(q, new Date(), lang)
      .map((s) => ({ s, rank: s.score * boost(s.id) }))
      .sort((a, b) => b.rank - a.rank)
      .map((x) => x.s);
  }, [q, isPath, preview, searchPrefs.intents, searchPrefs.frecency, lang]);
  const topIntent: SearchIntent | undefined = intents[0]?.intent;
  // « open spotify »: the app rows answer it, searched without the verb.
  const openApp = intents.find((s) => s.intent.kind === "openApp")?.intent;
  const appQuery = (openApp?.kind === "openApp" && openApp.query.trim()) || q;
  // A weak « web » guess stays where the plain « Search the web » row always is: last.
  const haloIntents = intents.filter((s) => s.intent.kind !== "openApp" && s.intent.kind !== "ask" && (s.intent.kind !== "web" || s.score >= 0.5));
  const hasIntent = (kind: SearchIntent["kind"]) => haloIntents.some((s) => s.intent.kind === kind);
  const askIntent = intents.find((s) => s.intent.kind === "ask")?.intent;
  const askOn = !preview && searchPrefs.askHalo && aiPrefs.enabled?.search !== false && !isPath && q.length >= 3;
  const askItem: Item | null = askOn ? { kind: "ask", question: (askIntent?.kind === "ask" && askIntent.question.trim()) || q } : null;
  const askFirst = !!askItem && topIntent?.kind === "ask";
  const calc = isPath || hasIntent("calc") || hasIntent("convert") ? null : evaluate(q);
  const killMode = matchesWord(q, KILL_WORDS);
  const fq = fold(q);
  const windowItems: Item[] =
    fq.length >= 2
      ? windows
          .flatMap((a) => a.windows.filter((w) => w.title && fold(w.title).includes(fq)).map((w) => ({ kind: "window" as const, hwnd: w.hwnd, title: w.title, app: a.name, iconKey: a.iconKey })))
          .slice(0, 5)
      : [];
  const clipItems: Item[] = fq.length >= 3 ? clips.filter((c) => c.kind === "text" && fold(c.text).includes(fq)).slice(0, 3).map((clip) => ({ kind: "clip" as const, clip })) : [];
  const items: Item[] = isPath
    ? paths.map((hit) => ({ kind: "path" as const, hit }))
    : [
        ...(askFirst && askItem ? [askItem] : []),
        ...haloIntents.map((scored) => ({ kind: "intent" as const, scored })),
        ...(calc ? [{ kind: "calc" as const, ...calc }] : []),
        ...(searchPrefs.frecency ? [...hits].sort((a, b) => frecencyBoost(`app:${b.path}`) - frecencyBoost(`app:${a.path}`)) : hits).map((hit) => ({ kind: "app" as const, hit })),
        ...windowItems,
        ...ACTIONS.filter((a) => matchesWord(q, [...a.words, t(a.label)])).map((a) => ({ kind: "action" as const, id: a.id })),
        ...(killMode ? (hung && hung.length ? hung.map((app) => ({ kind: "hung" as const, app })) : hung ? [{ kind: "none-hung" as const }] : []) : []),
        ...clipItems,
        ...(q && looksLikeUrl(q) ? [{ kind: "url" as const, url: q.startsWith("http") ? q : `https://${q}` }] : []),
        ...(q && !hasIntent("web") ? [{ kind: "web" as const, query: q }] : []),
        ...(!askFirst && askItem ? [askItem] : []),
      ];
  /** Leading rows under the « Halo » header (a promoted Ask row, then intents). */
  const haloCount = (askFirst ? 1 : 0) + haloIntents.length;

  // An app installed / removed while results are open: re-run the query against the new index.
  const [indexRev, setIndexRev] = useState(0);
  useEffect(() => (preview ? undefined : subscribe("apps-index-updated", () => setIndexRev((n) => n + 1))), [preview]);

  // Debounced search; stale answers (slower than a newer keystroke) are dropped.
  useEffect(() => {
    if (preview) return;
    if (!q) {
      setHits([]);
      setPaths([]);
      setOpen(false);
      return;
    }
    const id = ++seq.current;
    const timer = window.setTimeout(() => {
      const request: Promise<void> = looksLikePath(q)
        ? ipc.completePath(q).then((r) => {
            if (id === seq.current) setPaths(r);
          })
        : ipc.searchInstalledApps(appQuery).then((r) => {
            if (id === seq.current) setHits(r);
          });
      if (!looksLikePath(q)) {
        void ipc.listApps().then((a) => id === seq.current && setWindows(a)).catch(() => undefined);
        // Clipboard history exists only while its widget is on the dock: never start it from here.
        void ipc
          .getLayout()
          .then((l) => (l ?? []).some((i) => i.widgetId === "clipboard") && !getHub().settings?.disabledModules?.includes("clipboard"))
          .then((on) => (on ? ipc.clipboardList() : []))
          .then((c) => id === seq.current && setClips(c))
          .catch(() => undefined);
        if (matchesWord(q, KILL_WORDS)) void ipc.hungApps().then((h) => id === seq.current && setHung(h)).catch(() => undefined);
      }
      request
        .then(() => {
          if (id !== seq.current) return;
          setSelected(0);
          setOpen(true);
        })
        .catch((e) => id === seq.current && setError(errorMessage(e)));
    }, 70);
    return () => window.clearTimeout(timer);
  }, [q, appQuery, preview, indexRev]);

  // An answer belongs to its query: typing again (or closing) cancels the stream.
  const stopAnswer = () => {
    abort.current?.abort();
    abort.current = null;
  };
  useEffect(() => {
    stopAnswer();
    setAnswer(null);
    setFlash(null);
  }, [q]);
  useEffect(() => stopAnswer, []);

  const ask = (question: string) => {
    stopAnswer();
    const ctl = new AbortController();
    abort.current = ctl;
    setAnswerCopied(false);
    setAnswer({ question, text: "", status: "streaming" });
    const language = LANGUAGES.find((l) => l.id === getLang())?.label ?? "English";
    const live = () => !ctl.signal.aborted && abort.current === ctl;
    const update = (patch: (a: Answer) => Answer) => setAnswer((a) => (a && a.question === question ? patch(a) : a));
    aiStream(
      {
        messages: [
          { role: "system", content: t("haloSearch.ask.system", { language }) },
          { role: "user", content: question },
        ],
        purpose: "search",
        temperature: 0.3,
        maxTokens: 360,
      },
      (delta) => {
        if (live()) update((a) => ({ ...a, text: a.text + delta }));
      },
      ctl.signal,
    )
      .then((res) => {
        if (live()) update((a) => ({ ...a, text: res.content || a.text, status: "done" }));
      })
      .catch((e: unknown) => {
        if (!live() || isAiError(e, "ai.aborted")) return;
        const setup = isAiError(e, "ai.notConfigured");
        update((a) => ({ ...a, status: setup ? "setup" : "error", error: errorMessage(e) }));
      })
      .finally(() => {
        if (abort.current === ctl) abort.current = null;
      });
  };

  const continueInAssistant = (question: string) => {
    stopAnswer();
    void openAssistant({ prompt: question, autoSend: true }).then(dismiss, (e) => setError(errorMessage(e)));
  };

  const copyAnswer = () => {
    if (!answer?.text) return;
    navigator.clipboard
      .writeText(answer.text.trim())
      .then(() => setAnswerCopied(true))
      .catch((e) => setError(errorMessage(e)));
  };

  // A confirmation is for the row it was armed on, with this query.
  useEffect(() => setArmed(null), [q, selected]);

  const dismiss = () => {
    seq.current++;
    stopAnswer();
    setAnswer(null);
    setFlash(null);
    setOpen(false);
    setQuery("");
    setHits([]);
    setPaths([]);
    setHung(null);
    setArmed(null);
    setCopied(false);
    setExpanded(false);
    input.current?.blur();
    palette?.onClose();
  };

  const needsConfirm = (item: Item) => item.kind === "hung" || (item.kind === "action" && !!ACTIONS.find((a) => a.id === item.id)?.confirm);

  const run = (item: Item | undefined) => {
    if (!item || preview || item.kind === "none-hung") return;
    setError(null);
    if (needsConfirm(item) && armed !== itemKey(item)) {
      setArmed(itemKey(item));
      return;
    }
    if (searchPrefs.frecency) recordPick(pickId(item));
    if (item.kind === "ask") {
      // Enter again on a finished answer carries the question over to the assistant.
      const same = answer?.question === item.question;
      if (same && answer?.status === "done") continueInAssistant(item.question);
      else if (!same || answer?.status !== "streaming") ask(item.question);
      return;
    }
    if (item.kind === "intent") {
      const key = itemKey(item);
      const intent = item.scored.intent;
      if (intent.kind === "ask") return ask(intent.question);
      executeIntent(intent)
        .then((out) => {
          if (out.kind === "opened") return dismiss();
          setFlash({ key, label: out.kind === "copied" ? t("haloSearch.copied") : intent.kind === "timer" ? t("haloSearch.timer.started") : t("haloSearch.reminder.saved") });
          window.setTimeout(dismiss, out.kind === "copied" ? 700 : 1100);
        })
        .catch((e) => setError(errorMessage(e)));
      return;
    }
    if (item.kind === "calc") {
      navigator.clipboard
        .writeText(item.value)
        .then(() => {
          setCopied(true);
          window.setTimeout(dismiss, 700);
        })
        .catch((e) => setError(errorMessage(e)));
      return;
    }
    const action: Promise<unknown> =
      item.kind === "path"
        ? ipc.openPath(item.hit.path)
        : item.kind === "app"
          ? ipc.launchApp(item.hit.path)
          : item.kind === "window"
            ? ipc.focusAppWindow(item.hwnd)
            : item.kind === "action"
              ? item.id === "new-desktop"
                ? ipc.switchDesktop({})
                : ipc.powerAction(item.id)
              : item.kind === "hung"
                ? ipc.endHungApp(item.app.pid)
                : item.kind === "clip"
                  ? ipc.clipboardPaste(item.clip.id)
                  : item.kind === "url"
                    ? ipc.openTarget(item.url)
                    : ipc.openTarget(`https://www.bing.com/search?q=${encodeURIComponent(item.query)}`);
    action.then(dismiss).catch((e) => setError(errorMessage(e)));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      setOpen(true);
      const dir = e.key === "ArrowDown" ? 1 : -1;
      setSelected((s) => (s + dir + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[Math.min(selected, items.length - 1)];
      // Ctrl+Shift+Enter runs an app as administrator, as in Windows search.
      if (e.ctrlKey && e.shiftKey && item?.kind === "app" && !preview && canElevate(item.hit.path)) {
        ipc.launchAppAdmin(item.hit.path).then(dismiss, (err) => setError(errorMessage(err)));
        return;
      }
      run(item);
    } else if (e.key === "Escape") {
      e.preventDefault();
      // First Esc folds an open answer, the second closes the search.
      if (answer) {
        stopAnswer();
        setAnswer(null);
      } else dismiss();
    }
  };

  const field = (
    <input
      ref={input}
      data-testid="search-input"
      value={query}
      disabled={preview}
      autoFocus={compact}
      onChange={(e) => {
        setQuery(e.target.value);
        setError(null);
      }}
      onFocus={() => q && setOpen(true)}
      onKeyDown={onKeyDown}
      placeholder={t("search.placeholder")}
      aria-label={t("search.title")}
      spellCheck={false}
      className="min-w-0 flex-1 truncate border-none bg-transparent outline-none placeholder:text-[var(--lb-muted)]"
    />
  );

  const renderRow = (item: Item, i: number) => {
    const active = i === selected;
    const common = {
      "data-active": active,
      onMouseEnter: () => setSelected(i),
      onClick: () => run(item),
      className: "lb-row flex w-full items-center gap-2.5 rounded-lg border-none bg-transparent px-2 py-1.5 text-start",
      style: { color: "var(--lb-text)" },
    };
    if (item.kind === "path") {
      const Icon = item.hit.isDir ? Folder : File;
      return (
        <button key={item.hit.path} data-testid="search-path" {...common}>
          <Icon size={18} className="mx-[3px] shrink-0" style={{ color: item.hit.isDir ? "var(--lb-accent)" : "var(--lb-muted)" }} />
          <span className="min-w-0 flex-1 truncate font-medium">{item.hit.exact && item.hit.isDir ? t("search.openFolder", { name: item.hit.name }) : item.hit.name}</span>
          <span className="max-w-[45%] shrink-0 truncate lb-faint" style={{ fontSize: "var(--lb-small)", direction: "rtl" }} title={item.hit.path}>
            {item.hit.path}
          </span>
        </button>
      );
    }
    if (item.kind === "app") {
      return (
        <button key={item.hit.path} data-testid="search-hit" {...common} onContextMenu={(e) => openPinMenu(e, item.hit)}>
          <AppIcon iconKey={item.hit.path} />
          <span className="min-w-0 flex-1 truncate font-medium">{item.hit.name}</span>
          <span className="max-w-[40%] shrink-0 truncate lb-faint" style={{ fontSize: "var(--lb-small)" }}>
            {item.hit.folder ?? t("search.app")}
          </span>
        </button>
      );
    }
    if (item.kind === "ask") {
      const streaming = answer?.question === item.question && answer.status === "streaming";
      const done = answer?.question === item.question && answer.status === "done";
      return (
        <button key="ask" data-testid="search-ask" {...common}>
          <Tile icon={Sparkles} solid={ASK_GRADIENT} />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{t("haloSearch.ask.row", { q: "" }).trim()}</span> <span>{item.question}</span>
          </span>
          {streaming ? <Hint>{t("haloSearch.ask.thinking")}</Hint> : active ? <Hint pill>{done ? t("haloSearch.ask.continue") : t("haloSearch.ask.hint")} ↵</Hint> : <Hint>{t("haloSearch.ask.hint")}</Hint>}
        </button>
      );
    }
    if (item.kind === "intent") {
      const key = itemKey(item);
      const intent = item.scored.intent;
      const flashed = flash?.key === key ? flash.label : null;
      if (intent.kind === "calc" || intent.kind === "convert") {
        const lhs = intent.kind === "calc" ? `${intent.expression} =` : `${intent.from} → ${intent.to}`;
        return (
          <button key={key} data-testid="search-intent-calc" {...common} className={`${common.className} !py-2`}>
            <Tile icon={Calculator} />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate lb-muted" style={{ fontSize: "var(--lb-small)" }}>{lhs}</span>
              <span className="truncate font-semibold tabular-nums" style={{ fontSize: "calc(var(--lb-font) + 7px)", letterSpacing: "-0.01em" }} title={intent.result}>
                {intent.result}
              </span>
            </span>
            <Hint pill>
              {flashed ? <Check size={11} strokeWidth={2.8} style={{ color: "var(--lb-green)" }} /> : <Copy size={11} strokeWidth={2.4} />}
              {flashed ?? t("haloSearch.copy")}
            </Hint>
          </button>
        );
      }
      if (intent.kind === "weather") {
        const w = weatherFor(weather.data, intent.day);
        const day = intent.day === "today" ? t("haloSearch.weather.today") : intent.day === "tomorrow" ? t("haloSearch.weather.tomorrow") : intent.day;
        const Icon = weatherIcon(w?.code ?? null, w?.isDay ?? true);
        return (
          <button key={key} data-testid="search-intent-weather" {...common} className={`${common.className} !py-2`}>
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
              style={{ background: w?.isDay === false ? "linear-gradient(160deg, oklch(38% 0.08 270), oklch(26% 0.06 265))" : "linear-gradient(160deg, oklch(72% 0.13 235), oklch(58% 0.15 250))", color: "#fff", boxShadow: "0 1px 3px rgb(0 0 0 / 0.22)" }}
            >
              <Icon size={19} strokeWidth={2.2} style={{ filter: "drop-shadow(0 1px 1px rgb(0 0 0 / 0.2))" }} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate font-medium first-letter:uppercase">{t("haloSearch.weather.row", { day })}{weather.data?.city ? ` · ${weather.data.city}` : ""}</span>
              <span className="truncate lb-muted" style={{ fontSize: "var(--lb-small)" }}>
                {w ? t("haloSearch.weather.highLow", { high: deg(w.high), low: deg(w.low) }) : t("haloSearch.weather.web")}
              </span>
            </span>
            {w && w.temp !== null ? (
              <span className="shrink-0 font-semibold tabular-nums" style={{ fontSize: "calc(var(--lb-font) + 8px)", letterSpacing: "-0.02em" }}>{deg(w.temp)}</span>
            ) : (
              <ArrowUpRight size={14} className="shrink-0 lb-faint" />
            )}
          </button>
        );
      }
      const [icon, title, hint]: [LucideIcon, string, string | null] =
        intent.kind === "timer"
          ? [Timer, timerTitle(t, intent.seconds, intent.label), t("haloSearch.timer.ends", { time: formatTime(new Date(Date.now() + intent.seconds * 1000)) })]
          : intent.kind === "reminder"
            ? [BellRing, intent.text ? t("haloSearch.reminder.row", { time: reminderTime(intent.at), text: intent.text }) : t("haloSearch.reminder.rowNoText", { time: reminderTime(intent.at) }), null]
            : intent.kind === "setting"
              ? [Settings2, t("haloSearch.setting.row", { label: intent.label }), t("haloSearch.setting.hint")]
              : intent.kind === "web"
                ? [Globe, t("haloSearch.web.row", { q: intent.query }), null]
                : [Search, intent.kind === "openApp" ? t("haloSearch.app.open", { name: intent.query }) : intent.kind === "ask" ? t("haloSearch.ask.row", { q: intent.question }) : "", null];
      return (
        <button key={key} data-testid={`search-intent-${intent.kind}`} {...common}>
          <Tile icon={icon} tone={intent.kind === "reminder" ? "oklch(72% 0.16 60)" : undefined} />
          <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
          {flashed ? (
            <Hint pill>
              <Check size={11} strokeWidth={2.8} style={{ color: "var(--lb-green)" }} />
              {flashed}
            </Hint>
          ) : (
            hint && <Hint>{hint}</Hint>
          )}
        </button>
      );
    }
    const isArmed = armed === itemKey(item);
    const armedStyle = isArmed ? { color: "var(--lb-red)", boxShadow: "inset 0 0 0 1px var(--lb-red)" } : undefined;
    if (item.kind === "calc") {
      return (
        <button key="calc" data-testid="search-calc" {...common}>
          <Calculator size={18} className="mx-[3px] shrink-0" style={{ color: "var(--lb-accent)" }} />
          <span className="min-w-0 flex-1 truncate">
            <span className="lb-muted">{item.expression} = </span>
            <span className="font-semibold tabular-nums">{item.value}</span>
          </span>
          <span className="shrink-0 lb-faint" style={{ fontSize: "var(--lb-small)" }}>
            {copied ? t("palette.copied") : t("palette.copy")}
          </span>
        </button>
      );
    }
    if (item.kind === "window") {
      return (
        <button key={itemKey(item)} data-testid="search-window" {...common}>
          <AppIcon iconKey={item.iconKey} />
          <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
          <span className="flex max-w-[40%] shrink-0 items-center gap-1 truncate lb-faint" style={{ fontSize: "var(--lb-small)" }}>
            <AppWindow size={11} className="shrink-0" /> {item.app}
          </span>
        </button>
      );
    }
    if (item.kind === "action") {
      const def = ACTIONS.find((a) => a.id === item.id)!;
      const Icon = def.icon;
      return (
        <button key={item.id} data-testid="search-action" {...common} style={{ ...common.style, ...armedStyle }}>
          <Icon size={18} className="mx-[3px] shrink-0" style={{ color: isArmed ? "var(--lb-red)" : "var(--lb-accent)" }} />
          <span className="min-w-0 flex-1 truncate font-medium">{isArmed ? t("palette.confirm", { action: t(def.label) }) : t(def.label)}</span>
          <span className="shrink-0 lb-faint" style={{ fontSize: "var(--lb-small)" }}>
            {t("palette.command")}
          </span>
        </button>
      );
    }
    if (item.kind === "hung" || item.kind === "none-hung") {
      const label = item.kind === "none-hung" ? t("palette.noneHung") : isArmed ? t("palette.confirm", { action: t("palette.endTask", { name: item.app.name }) }) : t("palette.endTask", { name: item.app.name });
      return (
        <button key={itemKey(item)} data-testid="search-hung" {...common} style={{ ...common.style, ...armedStyle }} disabled={item.kind === "none-hung"}>
          {item.kind === "hung" ? <AppIcon iconKey={item.app.iconKey} /> : <OctagonX size={18} className="mx-[3px] shrink-0 lb-muted" />}
          <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          {item.kind === "hung" && (
            <span className="max-w-[40%] shrink-0 truncate lb-faint" style={{ fontSize: "var(--lb-small)" }}>
              {t("palette.notResponding")}
            </span>
          )}
        </button>
      );
    }
    if (item.kind === "clip") {
      return (
        <button key={itemKey(item)} data-testid="search-clip" {...common}>
          <ClipboardPaste size={18} className="mx-[3px] shrink-0 lb-muted" />
          <span className="min-w-0 flex-1 truncate">{item.clip.text.replace(/\s+/g, " ")}</span>
          <span className="shrink-0 lb-faint" style={{ fontSize: "var(--lb-small)" }}>
            {t("palette.paste")}
          </span>
        </button>
      );
    }
    const label = item.kind === "url" ? t("search.openUrl", { url: item.url }) : t("search.web", { q: item.query });
    return (
      <button key={item.kind} {...common}>
        <Globe size={18} className="mx-[3px] shrink-0 lb-muted" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
    );
  };

  /** Inline « Ask Halo » answer card, right under its row. */
  const renderAnswer = (a: Answer) => {
    const pillBtn = "lb-focus inline-flex items-center gap-1 rounded-full border-none px-2.5 py-1 font-semibold";
    const pillStyle = { fontSize: "calc(var(--lb-small) - 1px)", background: "var(--lb-card-hover)", color: "var(--lb-text)" };
    return (
      <div
        key="ask-answer"
        data-testid="search-answer"
        aria-live="polite"
        className="halo-answer relative mx-1 mb-1 mt-0.5 flex flex-col gap-2 rounded-xl px-3 py-2.5"
        style={{ background: "var(--lb-track)", boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--lb-accent) 24%, transparent)" }}
      >
        <button className="lb-icon-btn absolute end-1.5 top-1.5 h-5 w-5" aria-label={t("haloSearch.ask.close")} title={t("haloSearch.ask.close")} onClick={() => (stopAnswer(), setAnswer(null), input.current?.focus())}>
          <X size={12} className="lb-faint" />
        </button>
        {a.status === "setup" ? (
          <div className="flex flex-col items-start gap-2 pe-5">
            <span className="leading-snug" style={{ fontSize: "var(--lb-small)" }}>{t("haloSearch.ask.notConfigured")}</span>
            <button className={pillBtn} style={{ ...pillStyle, background: "var(--lb-accent)", color: "#fff" }} onClick={() => (openSettings("ai"), dismiss())}>
              <Settings2 size={11} strokeWidth={2.4} /> {t("haloSearch.ask.openAiSettings")}
            </button>
          </div>
        ) : (
          <>
            {a.text ? (
              <div className="max-h-[220px] overflow-y-auto whitespace-pre-wrap pe-4 leading-relaxed" style={{ fontSize: "calc(var(--lb-font) - 0.5px)", overflowWrap: "anywhere" }}>
                {a.text.trim()}
                {a.status === "streaming" && <span className="ms-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse rounded-full motion-reduce:animate-none" style={{ background: "var(--lb-accent)" }} aria-hidden="true" />}
              </div>
            ) : a.status === "streaming" ? (
              <div className="flex items-center gap-2 lb-muted" style={{ fontSize: "var(--lb-small)" }}>
                <span className="flex gap-1" aria-hidden="true">
                  {[0, 150, 300].map((d) => (
                    <span key={d} className="h-1.5 w-1.5 animate-pulse rounded-full motion-reduce:animate-none" style={{ background: "var(--lb-accent)", animationDelay: `${d}ms` }} />
                  ))}
                </span>
                {t("haloSearch.ask.thinking")}
              </div>
            ) : null}
            {a.status === "error" && (
              <div className="pe-5 leading-snug" style={{ fontSize: "var(--lb-small)", color: "var(--lb-red)", overflowWrap: "anywhere" }}>
                {t("haloSearch.ask.error", { error: a.error ?? "" })}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {a.status === "streaming" && (
                <button className={pillBtn} style={pillStyle} onClick={() => (stopAnswer(), setAnswer({ ...a, status: "done" }))}>
                  <Square size={9} strokeWidth={3} /> {t("haloSearch.ask.stop")}
                </button>
              )}
              {a.status === "error" && (
                <button className={pillBtn} style={pillStyle} onClick={() => ask(a.question)}>
                  <RotateCcw size={11} strokeWidth={2.4} /> {t("haloSearch.ask.retry")}
                </button>
              )}
              {a.text && a.status !== "error" && (
                <button className={pillBtn} style={pillStyle} onClick={copyAnswer}>
                  {answerCopied ? <Check size={11} strokeWidth={2.8} style={{ color: "var(--lb-green)" }} /> : <Copy size={11} strokeWidth={2.4} />}
                  {answerCopied ? t("haloSearch.ask.copied") : t("haloSearch.ask.copy")}
                </button>
              )}
              <button className={pillBtn} style={{ ...pillStyle, background: ASK_GRADIENT, color: "#fff" }} onClick={() => continueInAssistant(a.question)}>
                <Sparkles size={11} strokeWidth={2.4} /> {t("haloSearch.ask.continue")}
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      {!isPalette && (
        <WidgetCard
          span={span}
          cardRef={card}
          title={error ?? t("search.title")}
          fit={compact ? "icon" : undefined}
          onClick={() => (compact ? !preview && setExpanded((x) => !x) : input.current?.focus())}
        >
          <div className={`flex w-full min-w-0 items-center gap-2 ${compact ? "justify-center" : ""}`}>
            <button
              data-testid="search-open"
              className="lb-icon-btn h-6 w-6 shrink-0"
              onClick={(e) => {
                e.stopPropagation();
                if (compact) {
                  if (!preview) setExpanded((x) => !x);
                } else if (q) run(items[selected]);
                else input.current?.focus();
              }}
              aria-label={t("search.open")}
            >
              <Search size={15} className="lb-muted" />
            </button>
            {!compact && field}
          </div>
        </WidgetCard>
      )}
      <Popover
        anchor={palette?.anchor ?? card}
        open={!preview && (compact ? expanded : open && !!q)}
        onClose={() => {
          stopAnswer();
          setAnswer(null);
          setOpen(false);
          setExpanded(false);
          palette?.onClose();
        }}
        width={380}
      >
        <div data-testid="search-results" className="flex flex-col gap-0.5">
          {compact && (
            <div className="mb-1 flex items-center gap-2 rounded-lg px-2 py-1.5" style={{ background: "var(--lb-track)" }}>
              <Search size={15} strokeWidth={2.4} className="shrink-0 lb-muted" />
              {field}
            </div>
          )}
          {(!compact || (q && open)) && (isPath ? paths.length === 0 : items.every((i) => i.kind === "web" || i.kind === "url" || i.kind === "ask")) && (
            <div className="px-2 py-1.5 lb-muted" style={{ fontSize: "var(--lb-small)" }}>
              {isPath ? t("search.noPath") : t("search.noResults")}
            </div>
          )}
          {(!compact || open) && items.map((item, i) => {
            const row = renderRow(item, i);
            const header =
              i === 0 && haloCount > 0 ? (
                <div key="halo-header" className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 font-semibold uppercase lb-faint" style={{ fontSize: "calc(var(--lb-small) - 2px)", letterSpacing: "0.08em" }}>
                  <Sparkles size={10} strokeWidth={2.6} style={{ color: "var(--lb-accent)" }} />
                  {t("haloSearch.group")}
                </div>
              ) : i === haloCount && haloCount > 0 ? (
                <div key="halo-divider" className="mx-2 my-1 h-px shrink-0" style={{ background: "var(--lb-track)" }} aria-hidden="true" />
              ) : null;
            const inline = item.kind === "ask" && answer && answer.question === item.question ? renderAnswer(answer) : null;
            return header || inline ? (
              <div key={`g-${itemKey(item)}`} className="contents">
                {header}
                {row}
                {inline}
              </div>
            ) : (
              row
            );
          })}
          <div className="mt-1 px-2 lb-faint" style={{ fontSize: "calc(var(--lb-small) - 1px)" }}>
            {t("search.hint")}
          </div>
          {error && (
            <div className="truncate px-2" style={{ fontSize: "var(--lb-small)", color: "var(--lb-red)" }} title={error}>
              {error}
            </div>
          )}
          {ctx && (
            <ContextMenu
              x={ctx.x}
              y={ctx.y}
              preferUp={getHub().position === "bottom"}
              onClose={() => setCtx(null)}
              items={[
                {
                  id: "admin",
                  label: t("apps.runAsAdmin"),
                  icon: ShieldCheck,
                  disabled: !canElevate(ctx.hit.path),
                  onSelect: () => void ipc.launchAppAdmin(ctx.hit.path).then(dismiss, (e) => setError(errorMessage(e))),
                },
                ctx.pinned
                  ? { id: "unpin", label: t("apps.unpin"), icon: PinOff, onSelect: () => ipc.unpinApp(ctx.hit.path).catch((e) => setError(errorMessage(e))) }
                  : { id: "pin", label: t("apps.pin"), icon: Pin, onSelect: () => ipc.pinApp(ctx.hit.path, ctx.hit.name, ctx.hit.path).catch((e) => setError(errorMessage(e))) },
                uninstallItem(ctx.hit.path, ctx.hit.name, setError, dismiss),
              ]}
            />
          )}
        </div>
      </Popover>
    </>
  );
}
