// « Presse-papiers »: the last texts and images copied (backend: win32/clipboard.rs). The tile shows
// the latest item; the flyout lists pinned items, then recent ones. Clicking an item pastes it into
// the app that had focus; a pin keeps it across restarts. Unpinned history lives in memory only.
// Halo AI actions (H-05): the sparkles button / right-click on a text item summarizes, translates,
// rewrites, explains code or extracts todos (prompts in src/smart/clipboardAi.ts), streamed into a
// result card that replaces the list until closed. Images and secret-looking items are never sent.

import { invoke } from "@tauri-apps/api/core";
import {
  AlignLeft,
  ArrowLeft,
  Check,
  ChevronDown,
  ClipboardList,
  ClipboardPaste,
  Code,
  Copy,
  Languages,
  ListChecks,
  ListPlus,
  Pin,
  PinOff,
  RotateCcw,
  Scissors,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
  WandSparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ContextMenu, type MenuItem } from "../components/ContextMenu";
import { openSettings, Popover, WidgetCard } from "../components/ui";
import { useHub } from "../engine/DataHub";
import { LANGUAGES, useI18n, type Lang, type Params, type Translate, type TranslationKey } from "../i18n";
import { clipboardStrings } from "../i18n/smart/clipboard";
import { formatRelativeDay, formatTime } from "../lib/format";
import { errorMessage, ipc, notifyTodosChanged, subscribe } from "../lib/ipc";
import { aiStream, DEFAULT_AI_PREFS, isAiError, type AiPrefs } from "../smart/ai";
import {
  buildClipboardPrompt,
  clipboardTemperature,
  looksLikeCode,
  looksSensitive,
  parseTodos,
  sameClipText,
  type ClipboardAiAction,
} from "../smart/clipboardAi";
import { useSmart } from "../smart/store";
import type { ClipItem, WidgetProps } from "../types/halo";

function sampleClips(t: Translate): ClipItem[] {
  const now = Date.now();
  const text = (id: number, value: string, minutesAgo: number, pinned = false): ClipItem => ({
    id,
    kind: "text",
    text: value,
    chars: value.length,
    thumb: null,
    width: 0,
    height: 0,
    pinned,
    at: now - minutesAgo * 60_000,
  });
  return [text(1, t("clipboard.sample"), 2), text(2, "npm run tauri dev", 14), text(3, "https://github.com/gencaykazimselcuk/halo-dock", 60, true)];
}

/** Live list: first call starts the backend listener, then `clipboard:changed` keeps it current. */
function useClipboard(enabled: boolean): [ClipItem[], (items: ClipItem[]) => void, string | null] {
  const [items, setItems] = useState<ClipItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const off = subscribe("clipboard:changed", setItems);
    ipc.clipboardList().then(setItems).catch((e) => setError(errorMessage(e)));
    return off;
  }, [enabled]);
  return [items, setItems, error];
}

/** One line for the tile: whitespace collapsed. */
function summary(item: ClipItem | undefined, t: Translate): string {
  if (!item) return t("clipboard.empty");
  if (item.kind === "image") return t("clipboard.image", { w: item.width, h: item.height });
  return item.text.replace(/\s+/g, " ").trim();
}

function when(at: number): string {
  const d = new Date(at);
  return Date.now() - at < 86_400_000 ? formatTime(d) : formatRelativeDay(d);
}

// ------------------------------------------------------------------------------------------- AI actions

type ClipKey = keyof typeof clipboardStrings.en;
type ClipT = (key: ClipKey, params?: Params) => string;

/** Clipboard AI strings in the UI language: this feature's own locales first, then the shared dictionary. */
function useClipT(): ClipT {
  const { t, lang } = useI18n();
  return useCallback(
    (key: ClipKey, params?: Params) => {
      const local = (clipboardStrings as Partial<Record<string, Record<string, string>>>)[lang]?.[key];
      if (local === undefined) return t(key as TranslationKey, params);
      return params ? local.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m)) : local;
    },
    [t, lang],
  );
}

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

const ACTIONS: Record<ClipboardAiAction, { label: ClipKey; icon: LucideIcon }> = {
  summarize: { label: "clipboard.ai.summarize", icon: AlignLeft },
  translate: { label: "clipboard.ai.translate", icon: Languages },
  fix: { label: "clipboard.ai.fix", icon: WandSparkles },
  shorten: { label: "clipboard.ai.shorten", icon: Scissors },
  explainCode: { label: "clipboard.ai.explainCode", icon: Code },
  todos: { label: "clipboard.ai.todos", icon: ListChecks },
};

function langLabel(id: string): string {
  return LANGUAGES.find((l) => l.id === id)?.label ?? id;
}

/** UI language first, then the others: the translate picker. */
function languageItems(ui: Lang, current: Lang | null, pick: (lang: Lang) => void): MenuItem[] {
  const ordered = [...LANGUAGES].sort((a, b) => (a.id === ui ? -1 : b.id === ui ? 1 : 0));
  return ordered.map((l, i) => ({
    id: `lang-${l.id}`,
    label: l.label,
    checked: current === l.id,
    separatorBefore: i === 1,
    onSelect: () => pick(l.id),
  }));
}

interface AiRun {
  key: number;
  item: ClipItem;
  action: ClipboardAiAction;
  targetLang: Lang;
  output: string;
  status: "loading" | "streaming" | "done" | "stopped" | "error" | "notConfigured" | "sensitive";
  error?: string;
  /** Characters sent when the text was cut. */
  sentChars?: number;
  model?: string;
}

type Flash = { kind: "ok" | "info" | "error"; text: string } | null;

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

function PillButton(props: { icon: LucideIcon; label: string; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string; done?: boolean }) {
  const { icon: Icon, label, onClick, primary, disabled, title, done } = props;
  const style: CSSProperties = primary
    ? { background: "linear-gradient(135deg, var(--lb-accent), color-mix(in srgb, var(--lb-accent) 70%, var(--lb-purple)))", color: "#fff", boxShadow: "0 2px 10px color-mix(in srgb, var(--lb-accent) 35%, transparent)" }
    : { background: "var(--lb-card)", color: "var(--lb-text)" };
  return (
    <button
      className="lb-icon-btn lb-focus h-7 gap-1.5 px-2.5 text-[11.5px] font-medium disabled:opacity-40"
      style={style}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
    >
      {done ? <Check size={12} strokeWidth={2.6} /> : <Icon size={12} strokeWidth={2.4} />}
      <span>{label}</span>
    </button>
  );
}

function SkeletonLines(props: { reduced: boolean }) {
  const animation = props.reduced ? undefined : "lb-pulse 1.4s steps(10) infinite";
  return (
    <div className="flex flex-col gap-2 py-1" aria-hidden>
      {["92%", "78%", "56%"].map((w, i) => (
        <div key={w} className="h-2 rounded-full" style={{ width: w, background: "var(--lb-track)", animation, animationDelay: `${i * 140}ms` }} />
      ))}
    </div>
  );
}

function AiResultCard(props: {
  run: AiRun;
  flash: Flash;
  copied: boolean;
  todosAdded: boolean;
  onBack: () => void;
  onStop: () => void;
  onRetry: () => void;
  onPickLang: (anchor: DOMRect) => void;
  onCopy: (text: string) => void;
  onPaste: (text: string) => void;
  onAddTodos: (todos: string[]) => void;
}) {
  const { run, flash, copied, todosAdded, onBack, onStop, onRetry, onPickLang, onCopy, onPaste, onAddTodos } = props;
  const ct = useClipT();
  const reduced = useReducedMotion();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const meta = ACTIONS[run.action];
  const busy = run.status === "loading" || run.status === "streaming";
  const result = run.output.trim();
  const todos = run.action === "todos" && run.status === "done" ? parseTodos(run.output) : [];

  // Follow the stream while it writes.
  useEffect(() => {
    const el = bodyRef.current;
    if (el && busy) el.scrollTop = el.scrollHeight;
  }, [run.output, busy]);

  const title = run.action === "translate" ? ct("clipboard.ai.translateTo", { lang: langLabel(run.targetLang) }) : ct(meta.label);
  const Icon = meta.icon;

  let body;
  if (run.status === "notConfigured") {
    body = (
      <div className="flex flex-col items-center gap-2.5 px-2 py-3 text-center">
        <span className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: "color-mix(in srgb, var(--lb-accent) 18%, transparent)", color: "var(--lb-accent)" }}>
          <Sparkles size={17} strokeWidth={2.2} />
        </span>
        <div className="text-[12px] leading-snug lb-muted">{ct("clipboard.ai.notConfigured")}</div>
        <PillButton primary icon={Settings2} label={ct("clipboard.ai.openSettings")} onClick={() => openSettings("ai")} />
      </div>
    );
  } else if (run.status === "sensitive") {
    body = (
      <div className="flex items-center gap-2 py-1 text-[12px]" style={{ color: "var(--lb-amber)" }}>
        <ShieldAlert size={14} className="shrink-0" />
        <span>{ct("clipboard.ai.sensitive")}</span>
      </div>
    );
  } else if (run.status === "error") {
    body = <div className="py-1 text-[12px] leading-snug" style={{ color: "var(--lb-red)" }}>{run.error}</div>;
  } else if (run.status === "stopped" && !result) {
    body = <div className="py-1 text-[12px] lb-muted">{ct("clipboard.ai.stopped")}</div>;
  } else if (run.status === "loading" || (busy && !result)) {
    body = <SkeletonLines reduced={reduced} />;
  } else if (run.action === "todos" && run.status === "done") {
    body =
      todos.length === 0 ? (
        <div className="py-1 text-[12px] lb-muted">{ct("clipboard.ai.noTodos")}</div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {todos.map((todo) => (
            <li key={todo} className="flex items-start gap-2 text-[12.5px] leading-snug">
              <span
                className="mt-[3px] inline-flex h-[11px] w-[11px] shrink-0 items-center justify-center rounded-full border"
                style={{ borderColor: todosAdded ? "var(--lb-green)" : "var(--lb-muted)", background: todosAdded ? "var(--lb-green)" : undefined }}
              >
                {todosAdded && <Check size={8} strokeWidth={3.4} color="#fff" />}
              </span>
              <span className="min-w-0 break-words">{todo}</span>
            </li>
          ))}
        </ul>
      );
  } else {
    body = (
      <div className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed">
        {run.output.replace(/^\s+/, "")}
        {busy && (
          <span
            aria-hidden
            className="ms-0.5 inline-block h-[0.95em] w-[2px] translate-y-[2px] rounded-full"
            style={{ background: "var(--lb-accent)", animation: reduced ? undefined : "lb-pulse 1s steps(6) infinite" }}
          />
        )}
      </div>
    );
  }

  const canUse = run.status === "done" || (run.status === "stopped" && result.length > 0);
  return (
    <div className="flex flex-col gap-2" data-testid="clipboard-ai-result">
      <div className="flex items-center gap-2">
        <button className="lb-icon-btn lb-focus h-7 w-7 shrink-0" aria-label={ct("clipboard.ai.back")} title={ct("clipboard.ai.back")} onClick={onBack}>
          <ArrowLeft size={14} strokeWidth={2.4} className="rtl-flip" />
        </button>
        <span
          className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px]"
          style={{ background: "linear-gradient(135deg, var(--lb-accent), var(--lb-purple))", color: "#fff", boxShadow: "0 2px 8px color-mix(in srgb, var(--lb-purple) 35%, transparent)" }}
        >
          <Icon size={12} strokeWidth={2.4} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          {run.action === "translate" ? (
            <button
              className="lb-icon-btn lb-focus -ms-1 h-6 max-w-full gap-1 rounded-md px-1 text-[13px] font-semibold"
              style={{ color: "var(--lb-text)" }}
              aria-haspopup="menu"
              disabled={busy}
              onClick={(e) => onPickLang(e.currentTarget.getBoundingClientRect())}
            >
              <span className="truncate">{title}</span>
              <ChevronDown size={12} strokeWidth={2.4} className="shrink-0 opacity-70" />
            </button>
          ) : (
            <div className="truncate text-[13px] font-semibold">{title}</div>
          )}
          <div className="truncate text-[10.5px] lb-faint">
            {busy ? ct("clipboard.ai.thinking") : run.status === "stopped" ? ct("clipboard.ai.stopped") : (run.model ?? "")}
          </div>
        </div>
        {busy ? (
          <button className="lb-icon-btn lb-focus h-7 w-7 shrink-0" aria-label={ct("clipboard.ai.stop")} title={ct("clipboard.ai.stop")} onClick={onStop}>
            <Square size={11} strokeWidth={2.6} fill="currentColor" />
          </button>
        ) : (
          run.status !== "notConfigured" &&
          run.status !== "sensitive" && (
            <button className="lb-icon-btn lb-focus h-7 w-7 shrink-0" aria-label={ct("clipboard.ai.retry")} title={ct("clipboard.ai.retry")} onClick={onRetry}>
              <RotateCcw size={13} strokeWidth={2.4} />
            </button>
          )
        )}
      </div>

      <div
        className="line-clamp-2 whitespace-pre-wrap break-words rounded-lg py-1 pe-2 ps-2.5 text-[11px] leading-snug lb-faint"
        style={{ background: "var(--lb-card)", borderInlineStart: "2px solid color-mix(in srgb, var(--lb-accent) 55%, transparent)" }}
      >
        {run.item.text}
      </div>

      <div
        className="rounded-xl"
        style={{
          background: "linear-gradient(140deg, color-mix(in srgb, var(--lb-accent) 11%, transparent), color-mix(in srgb, var(--lb-purple) 9%, transparent))",
          border: "1px solid color-mix(in srgb, var(--lb-accent) 22%, transparent)",
        }}
      >
        <div ref={bodyRef} className="lb-thin-scroll max-h-[240px] overflow-y-auto px-3 py-2.5" aria-live="polite" aria-busy={busy}>
          {body}
        </div>
      </div>

      {run.sentChars !== undefined && <div className="px-0.5 text-[10.5px] leading-snug lb-faint">{ct("clipboard.ai.truncated", { n: run.sentChars })}</div>}
      {flash && (
        <div
          className="px-0.5 text-[11px] leading-snug"
          style={{ color: flash.kind === "error" ? "var(--lb-red)" : flash.kind === "ok" ? "var(--lb-green)" : "var(--lb-muted)" }}
        >
          {flash.text}
        </div>
      )}

      {canUse && (run.action !== "todos" || todos.length > 0 || run.status === "stopped") && (
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <PillButton icon={Copy} label={copied ? ct("clipboard.ai.copied") : ct("clipboard.ai.copy")} done={copied} onClick={() => onCopy(result)} />
          {run.action === "todos" && todos.length > 0 ? (
            <PillButton primary icon={ListPlus} label={ct("clipboard.ai.addAll")} done={todosAdded} disabled={todosAdded} onClick={() => onAddTodos(todos)} />
          ) : (
            <PillButton primary icon={ClipboardPaste} label={ct("clipboard.ai.paste")} onClick={() => onPaste(result)} />
          )}
        </div>
      )}
    </div>
  );
}

function ClipRow(props: {
  item: ClipItem;
  onPaste: () => void;
  onPin: () => void;
  onDelete: () => void;
  /** AI affordance (text items, AI on): opens the action menu at a point. */
  ai?: { blocked: boolean; onOpen: (anchor: DOMRect | { x: number; y: number }) => void };
}) {
  const { item, onPaste, onPin, onDelete, ai } = props;
  const { t } = useI18n();
  const ct = useClipT();
  const PinIcon = item.pinned ? PinOff : Pin;
  const aiHere = ai && item.kind === "text";
  return (
    <div
      className="lb-row group flex items-start gap-1.5 rounded-lg px-1.5 py-1.5"
      onContextMenu={(e) => {
        if (!aiHere || ai.blocked) return;
        e.preventDefault();
        ai.onOpen({ x: e.clientX, y: e.clientY });
      }}
    >
      <button
        className="lb-focus min-w-0 flex-1 rounded-md border-none bg-transparent p-0.5 text-start"
        style={{ color: "var(--lb-text)" }}
        title={t("clipboard.pasteHint")}
        onClick={onPaste}
      >
        {item.kind === "image" && item.thumb ? (
          <span className="flex items-center gap-2">
            <img src={item.thumb} alt={t("clipboard.image", { w: item.width, h: item.height })} draggable={false} className="max-h-[72px] max-w-[160px] rounded-md object-contain" style={{ background: "var(--lb-track)" }} />
            <span className="text-[11px] tabular-nums lb-muted">{item.width} × {item.height}</span>
          </span>
        ) : (
          <span className="line-clamp-2 whitespace-pre-wrap break-words text-[12.5px] leading-snug">{item.text}</span>
        )}
        <span className="mt-0.5 block text-[10.5px] tabular-nums lb-faint">
          {when(item.at)}
          {item.kind === "text" && item.chars > item.text.length ? ` · ${t("clipboard.chars", { n: item.chars })}` : ""}
        </span>
      </button>
      {aiHere && (
        <button
          className="lb-icon-btn h-6 w-6 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:group-hover:opacity-60"
          aria-label={ai.blocked ? ct("clipboard.ai.sensitive") : ct("clipboard.ai.button")}
          title={ai.blocked ? ct("clipboard.ai.sensitive") : ct("clipboard.ai.menuHint")}
          aria-haspopup="menu"
          disabled={ai.blocked}
          style={{ color: ai.blocked ? "var(--lb-faint)" : "var(--lb-accent)" }}
          onClick={(e) => ai.onOpen(e.currentTarget.getBoundingClientRect())}
          data-testid="clipboard-ai-button"
        >
          {ai.blocked ? <ShieldAlert size={12} strokeWidth={2.4} /> : <Sparkles size={12} strokeWidth={2.4} />}
        </button>
      )}
      <button
        className={`lb-icon-btn h-6 w-6 shrink-0 ${item.pinned ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
        aria-label={item.pinned ? t("clipboard.unpin") : t("clipboard.pin")}
        title={item.pinned ? t("clipboard.unpin") : t("clipboard.pin")}
        aria-pressed={item.pinned}
        onClick={onPin}
      >
        <PinIcon size={12} strokeWidth={2.4} />
      </button>
      <button
        className="lb-icon-btn h-6 w-6 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
        aria-label={t("common.delete")}
        title={t("common.delete")}
        onClick={onDelete}
      >
        <X size={12} strokeWidth={2.4} />
      </button>
    </div>
  );
}

type MenuState = { x: number; y: number; preferUp: boolean; items: MenuItem[] } | null;

export function ClipboardWidget({ span, preview }: WidgetProps) {
  const { t, lang } = useI18n();
  const ct = useClipT();
  const position = useHub((s) => s.position);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const [live, setLive, loadError] = useClipboard(!preview);
  const [error, setError] = useState<string | null>(null);
  const items = preview ? sampleClips(t) : live;
  const pinned = items.filter((i) => i.pinned);
  const recent = items.filter((i) => !i.pinned);

  // AI actions: hidden when the user switched clipboard AI off in Settings › AI.
  const [aiPrefs] = useSmart<AiPrefs>("ai", DEFAULT_AI_PREFS);
  const aiOn = !preview && aiPrefs.enabled?.clipboard !== false;
  const [menu, setMenu] = useState<MenuState>(null);
  const [run, setRun] = useState<AiRun | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [copied, setCopied] = useState(false);
  const [todosAdded, setTodosAdded] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const runKey = useRef(0);
  const liveRef = useRef(live);
  liveRef.current = live;

  const stopAi = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);
  const resetAi = useCallback(() => {
    stopAi();
    runKey.current += 1;
    setRun(null);
    setFlash(null);
    setMenu(null);
  }, [stopAi]);

  // Closing the flyout (or switching AI off) aborts the request and forgets the result.
  useEffect(() => {
    if (!open || !aiOn) resetAi();
  }, [open, aiOn, resetAi]);
  useEffect(() => stopAi, [stopAi]);

  const startAi = async (item: ClipItem, action: ClipboardAiAction, targetLang: Lang = lang) => {
    if (item.kind !== "text") return;
    stopAi();
    const key = ++runKey.current;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setMenu(null);
    setFlash(null);
    setCopied(false);
    setTodosAdded(false);
    const base: AiRun = { key, item, action, targetLang, output: "", status: "loading" };
    setRun(base);
    const update = (patch: Partial<AiRun> | ((r: AiRun) => Partial<AiRun>)) =>
      setRun((r) => (r && r.key === key ? { ...r, ...(typeof patch === "function" ? patch(r) : patch) } : r));

    // The list carries a 400-character preview; long items are read in full on demand.
    let text = item.text;
    if (item.chars > item.text.length) {
      try {
        const full = await invoke<string | null>("clipboard_full_text", { id: item.id });
        if (full === null) return update({ status: "error", error: ct("clipboard.ai.gone") });
        text = full;
      } catch {
        // Older backend: work from the preview (the prompt says the text is cut).
      }
    }
    if (ctl.signal.aborted || key !== runKey.current) return;
    if (looksSensitive(text)) return update({ status: "sensitive" });

    const prompt = buildClipboardPrompt(action, text, lang, { targetLang, totalChars: item.chars });
    update({ sentChars: prompt.truncated ? prompt.sentChars : undefined });
    let streamed = "";
    try {
      const res = await aiStream(
        { messages: prompt.messages, purpose: "clipboard", temperature: clipboardTemperature(action), maxTokens: 1200 },
        (delta) => {
          streamed += delta;
          if (!ctl.signal.aborted) update({ output: streamed, status: "streaming" });
        },
        ctl.signal,
      );
      const output = res.content || streamed;
      update(output.trim() ? { output, status: "done", model: res.model || undefined } : { status: "error", error: ct("clipboard.ai.empty") });
    } catch (e) {
      if (isAiError(e, "ai.aborted") || ctl.signal.aborted) return update({ status: "stopped" });
      if (isAiError(e, "ai.notConfigured")) return update({ status: "notConfigured" });
      update({ status: "error", error: ct("clipboard.ai.error", { error: errorMessage(e).replace(/^[\w.]+:\s*/, "") }) });
    } finally {
      if (abortRef.current === ctl) abortRef.current = null;
    }
  };

  const menuAt = (anchor: DOMRect | { x: number; y: number }) => {
    const up = position === "bottom";
    if (anchor instanceof DOMRect) return { x: anchor.left, y: up ? anchor.top : anchor.bottom, preferUp: up };
    return { x: anchor.x, y: anchor.y, preferUp: up };
  };

  const openAiMenu = (item: ClipItem, anchor: DOMRect | { x: number; y: number }) => {
    // Code first when it is code: that is what the user most likely wants.
    const code = looksLikeCode(item.text);
    const actions: ClipboardAiAction[] = code
      ? ["explainCode", "summarize", "translate", "fix", "shorten", "todos"]
      : ["summarize", "translate", "fix", "shorten", "todos"];
    const entries: MenuItem[] = actions.map((action, i) => ({
      id: `ai-${action}`,
      label: ct(ACTIONS[action].label),
      icon: ACTIONS[action].icon,
      separatorBefore: (code && i === 1) || action === "todos",
      submenu: action === "translate" ? languageItems(lang, null, (l) => void startAi(item, "translate", l)) : undefined,
      onSelect: () => void startAi(item, action),
    }));
    setMenu({ ...menuAt(anchor), items: entries });
  };

  const pickLang = (anchor: DOMRect) => {
    if (!run) return;
    const current = run;
    setMenu({ ...menuAt(anchor), items: languageItems(lang, current.targetLang, (l) => void startAi(current.item, "translate", l)) });
  };

  const copyText = (text: string) => {
    setFlash(null);
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch((e) => setFlash({ kind: "error", text: errorMessage(e) }));
  };

  /** Paste-back reuses the history path: the result goes on the clipboard, shows up as an item, and
   *  `clipboard_paste` focuses the previous app and sends Ctrl+V. */
  const pasteText = async (text: string) => {
    setFlash(null);
    const find = () => liveRef.current.find((i) => i.kind === "text" && sameClipText(i.text, text))?.id;
    let id = find();
    if (id === undefined) {
      try {
        await navigator.clipboard.writeText(text);
      } catch (e) {
        return setFlash({ kind: "error", text: errorMessage(e) });
      }
      for (let waited = 0; id === undefined && waited < 1500; waited += 60) {
        await sleep(60);
        id = find();
      }
    }
    if (id === undefined) return setFlash({ kind: "info", text: ct("clipboard.ai.copiedHint") });
    paste(id);
  };

  const addTodos = async (todos: string[]) => {
    setFlash(null);
    try {
      const layout = (await ipc.getLayout()) ?? [];
      const list = layout.find((w) => w.widgetId === "todos")?.instanceId;
      if (!list) return setFlash({ kind: "info", text: ct("clipboard.ai.noTodoWidget") });
      for (const todo of todos) await ipc.addTodo(list, todo);
      notifyTodosChanged(list);
      setTodosAdded(true);
      setFlash({ kind: "ok", text: ct("clipboard.ai.added", { n: todos.length }) });
    } catch (e) {
      setFlash({ kind: "error", text: errorMessage(e) });
    }
  };

  const act = (p: Promise<ClipItem[]>) => {
    setError(null);
    p.then(setLive).catch((e) => setError(errorMessage(e)));
  };
  const paste = (id: number) => {
    setOpen(false);
    setError(null);
    ipc.clipboardPaste(id).catch((e) => setError(errorMessage(e)));
  };

  const row = (item: ClipItem) => (
    <ClipRow
      key={item.id}
      item={item}
      onPaste={() => paste(item.id)}
      onPin={() => act(ipc.clipboardPin(item.id, !item.pinned))}
      onDelete={() => act(ipc.clipboardDelete(item.id))}
      ai={aiOn && item.kind === "text" ? { blocked: looksSensitive(item.text), onOpen: (anchor) => openAiMenu(item, anchor) } : undefined}
    />
  );
  const sectionLabel = (text: string) => (
    <div className="px-1.5 pb-0.5 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wide lb-faint">{text}</div>
  );

  const shownError = error ?? loadError;
  return (
    <>
      <WidgetCard
        span={span}
        cardRef={ref}
        title={shownError ?? t("widget.clipboard.name")}
        onClick={() => !preview && setOpen((o) => !o)}
        className="cursor-pointer"
      >
        <div className={`flex w-full min-w-0 items-center gap-2 ${span === "1x1" ? "justify-center" : ""}`}>
          <ClipboardList size={17} strokeWidth={2.2} className="shrink-0" style={{ color: "var(--lb-accent)" }} />
          {span === "1x1" ? (
            <span className="font-semibold tabular-nums">{items.length}</span>
          ) : (
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate font-semibold">{t("widget.clipboard.name")}</div>
              <div className="truncate lb-muted" style={{ fontSize: "var(--lb-small)" }}>
                {summary(recent[0] ?? pinned[0], t)}
              </div>
            </div>
          )}
        </div>
      </WidgetCard>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={360} testId="clipboard-flyout">
        {run ? (
          <AiResultCard
            key={run.key}
            run={run}
            flash={flash}
            copied={copied}
            todosAdded={todosAdded}
            onBack={resetAi}
            onStop={stopAi}
            onRetry={() => void startAi(run.item, run.action, run.targetLang)}
            onPickLang={pickLang}
            onCopy={copyText}
            onPaste={(text) => void pasteText(text)}
            onAddTodos={(todos) => void addTodos(todos)}
          />
        ) : (
          <>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-semibold">{t("widget.clipboard.name")}</span>
              {recent.length > 0 && (
                <button className="lb-icon-btn rounded-md px-2 py-0.5 text-[11.5px] lb-muted" onClick={() => act(ipc.clipboardClear())}>
                  {t("clipboard.clear")}
                </button>
              )}
            </div>
            {shownError && <div className="mb-1 text-[11.5px]" style={{ color: "var(--lb-red)" }}>{shownError}</div>}
            {items.length === 0 ? (
              <div className="px-1.5 py-6 text-center text-[12px] lb-muted">{t("clipboard.emptyHint")}</div>
            ) : (
              <div className="lb-thin-scroll -mx-1 max-h-[340px] overflow-y-auto px-1">
                {pinned.length > 0 && sectionLabel(t("clipboard.pinned"))}
                {pinned.map(row)}
                {pinned.length > 0 && recent.length > 0 && sectionLabel(t("clipboard.recent"))}
                {recent.map(row)}
              </div>
            )}
            <div className="mt-1.5 px-1.5 text-[10.5px] leading-snug lb-faint">{t("clipboard.privacy")}</div>
          </>
        )}
      </Popover>
      {menu && <ContextMenu x={menu.x} y={menu.y} preferUp={menu.preferUp} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
}
