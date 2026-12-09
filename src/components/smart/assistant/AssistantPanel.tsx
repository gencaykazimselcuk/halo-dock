// The Ask Halo command-bar panel: header, transcript (markdown answers, tool cards, inline confirmations), empty
// state with suggestions, setup state when no AI provider is configured, and the composer.

import {
  ArrowUp,
  Ban,
  CalendarDays,
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Copy,
  FolderOpen,
  KeyRound,
  Loader,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  SquarePen,
  Timer,
  Volume1,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { openSettings } from "../../ui";
import { getTool } from "../../../smart/tools";
import { Markdown, copyText } from "./Markdown";
import { useAssistantT, type AssistantKey } from "./i18n";
import { closePanel, decide, newChat, retry, send, setDraft, stop, useAssistant, type ChatItem } from "./store";
import type { ToolStatus } from "./engine";

export const PANEL_WIDTH = 468;
const RADIUS = 22;

export const PANEL_SURFACE: CSSProperties = {
  borderRadius: RADIUS,
  padding: 0,
  background: "var(--lb-menu)",
  border: "1px solid rgb(255 255 255 / 0.14)",
  boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.16), inset 0 0 0 1px rgb(255 255 255 / 0.03), var(--lb-shadow)",
  backdropFilter: "blur(30px) saturate(170%)",
  WebkitBackdropFilter: "blur(30px) saturate(170%)",
  overflow: "hidden",
};

const SUGGESTIONS: { key: AssistantKey; icon: LucideIcon }[] = [
  { key: "assistant.suggest.calendar", icon: CalendarDays },
  { key: "assistant.suggest.focus", icon: Timer },
  { key: "assistant.suggest.volume", icon: Volume1 },
  { key: "assistant.suggest.downloads", icon: FolderOpen },
];

const TEXT: CSSProperties = { fontSize: "calc(var(--lb-font) + 1px)" };
const SMALL: CSSProperties = { fontSize: "var(--lb-small)" };

export function HaloOrb({ size, busy }: { size: number; busy?: boolean }) {
  return (
    <span className="halo-ask-orb inline-flex shrink-0 items-center justify-center" data-busy={busy ? "true" : undefined} style={{ width: size, height: size }} aria-hidden>
      <Sparkles size={Math.round(size * 0.52)} strokeWidth={2.2} />
    </span>
  );
}

/** "set_volume" -> "Set volume". */
function toolLabel(name: string): string {
  const words = name.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

function shortResult(result: string | undefined): string {
  const line = (result ?? "").replace(/\s+/g, " ").trim();
  return line.length > 110 ? `${line.slice(0, 110)}…` : line;
}

function prettyArgs(args: string): string {
  try {
    const parsed = JSON.parse(args || "{}") as Record<string, unknown>;
    const entries = Object.entries(parsed);
    if (!entries.length) return "";
    return entries.map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");
  } catch {
    return args;
  }
}

const STATUS: Record<ToolStatus, { icon: LucideIcon; color: string; label: AssistantKey; spin?: boolean }> = {
  waiting: { icon: ShieldAlert, color: "var(--lb-amber)", label: "assistant.tool.waiting" },
  running: { icon: Loader, color: "var(--lb-accent)", label: "assistant.tool.running", spin: true },
  ok: { icon: CircleCheck, color: "var(--lb-green)", label: "assistant.tool.done" },
  error: { icon: CircleX, color: "var(--lb-red)", label: "assistant.tool.failed" },
  denied: { icon: Ban, color: "var(--lb-muted)", label: "assistant.tool.denied" },
  skipped: { icon: Ban, color: "var(--lb-faint)", label: "assistant.tool.skipped" },
};

function ToolCard({ item }: { item: Extract<ChatItem, { kind: "tool" }> }) {
  const t = useAssistantT();
  const s = STATUS[item.status];
  const Icon = s.icon;
  const desc = getTool(item.name)?.def.description;
  if (item.status === "waiting") {
    const args = prettyArgs(item.args);
    return (
      <div className="halo-ask-confirm halo-ask-enter flex flex-col gap-2 rounded-[14px] p-3" role="alertdialog" aria-label={t("assistant.confirm.title", { name: toolLabel(item.name) })}>
        <div className="flex items-start gap-2.5">
          <ShieldAlert size={18} className="mt-px shrink-0" style={{ color: "var(--lb-amber)" }} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-semibold">{t("assistant.confirm.title", { name: toolLabel(item.name) })}</span>
            <span className="lb-muted" style={SMALL}>
              {desc ?? t("assistant.confirm.body")}
            </span>
            {args && (
              <span className="mt-1 truncate lb-muted" style={{ ...SMALL, fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace" }} title={args}>
                {args}
              </span>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="halo-ask-btn h-7 rounded-full px-3.5 font-medium" data-variant="ghost" onClick={() => decide(item.id, false)}>
            {t("assistant.confirm.deny")}
          </button>
          <button type="button" className="halo-ask-btn h-7 rounded-full px-3.5 font-semibold" data-variant="primary" onClick={() => decide(item.id, true)}>
            {t("assistant.confirm.allow")}
          </button>
        </div>
      </div>
    );
  }
  const summary = item.status === "ok" || item.status === "error" ? shortResult(item.result) : "";
  return (
    <div className="halo-ask-card halo-ask-enter flex items-center gap-2.5 rounded-[12px] px-2.5 py-2" title={item.result ?? desc}>
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px]" style={{ background: "var(--lb-track)" }}>
        <Wrench size={12} className="lb-muted" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{toolLabel(item.name)}</span>
        {summary && (
          <span className="truncate lb-muted" style={SMALL}>
            {summary}
          </span>
        )}
      </div>
      <span className="flex shrink-0 items-center gap-1" style={{ ...SMALL, color: s.color }}>
        <Icon size={13} className={s.spin ? "halo-ask-spin" : undefined} />
        {t(s.label)}
      </span>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useAssistantT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <button
      type="button"
      className="halo-ask-copy lb-icon-btn h-6 w-6"
      title={t("assistant.copyAnswer")}
      aria-label={t("assistant.copyAnswer")}
      onClick={() => void copyText(text).then(() => setCopied(true), () => undefined)}
    >
      {copied ? <Check size={12} style={{ color: "var(--lb-green)" }} /> : <Copy size={12} className="lb-muted" />}
    </button>
  );
}

function Message({ item, last }: { item: ChatItem; last: boolean }) {
  const t = useAssistantT();
  switch (item.kind) {
    case "user":
      return (
        <div className="halo-ask-enter flex justify-end">
          <div className="halo-ask-user max-w-[85%] rounded-[16px] rounded-ee-[6px] px-3 py-2" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {item.text}
          </div>
        </div>
      );
    case "assistant":
      if (!item.text.trim()) return null;
      return (
        <div className="halo-ask-msg flex flex-col gap-1">
          <Markdown text={item.text} />
          <div className="flex h-6 items-center gap-1.5">
            <CopyButton text={item.text} />
            {item.stopped && (
              <span className="lb-faint" style={SMALL}>
                {t("assistant.stopped")}
              </span>
            )}
          </div>
        </div>
      );
    case "tool":
      return <ToolCard item={item} />;
    case "error":
      return (
        <div className="halo-ask-error halo-ask-enter flex items-start gap-2.5 rounded-[14px] px-3 py-2.5">
          <CircleAlert size={16} className="mt-px shrink-0" style={{ color: "var(--lb-red)" }} />
          <span className="min-w-0 flex-1" style={{ overflowWrap: "anywhere" }}>
            {t("assistant.error", { message: item.text })}
          </span>
          {last && (
            <button type="button" className="halo-ask-btn h-6 shrink-0 gap-1 rounded-full px-2.5" data-variant="ghost" style={SMALL} onClick={() => void retry()}>
              <RotateCcw size={11} />
              {t("assistant.retry")}
            </button>
          )}
        </div>
      );
    case "notice":
      return (
        <div className="text-center lb-faint" style={SMALL}>
          {item.text}
        </div>
      );
  }
}

function Thinking() {
  const t = useAssistantT();
  return (
    <div className="flex items-center gap-2 lb-muted" role="status" aria-label={t("assistant.thinking")}>
      <span className="flex items-center gap-1" aria-hidden>
        <span className="halo-ask-dot" />
        <span className="halo-ask-dot" />
        <span className="halo-ask-dot" />
      </span>
      <span style={SMALL}>{t("assistant.thinking")}</span>
    </div>
  );
}

function SetupCard() {
  const t = useAssistantT();
  return (
    <div className="halo-ask-card halo-ask-enter flex flex-col items-center gap-2 rounded-[16px] px-5 py-5 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: "color-mix(in srgb, var(--lb-accent) 18%, transparent)" }}>
        <KeyRound size={18} style={{ color: "var(--lb-accent)" }} />
      </span>
      <span className="font-semibold" style={{ fontSize: "calc(var(--lb-font) + 2px)" }}>
        {t("assistant.setup.title")}
      </span>
      <span className="max-w-[340px] lb-muted">{t("assistant.setup.body")}</span>
      <button
        type="button"
        className="halo-ask-btn mt-1 h-8 rounded-full px-4 font-semibold"
        data-variant="primary"
        onClick={() => {
          openSettings("ai");
          closePanel();
        }}
      >
        {t("assistant.setup.open")}
      </button>
    </div>
  );
}

function EmptyState() {
  const t = useAssistantT();
  return (
    <div className="flex flex-col items-center gap-3 px-1 pb-1 pt-3">
      <HaloOrb size={40} />
      <div className="flex flex-col items-center gap-0.5 text-center">
        <span className="font-semibold" style={{ fontSize: "calc(var(--lb-font) + 4px)", letterSpacing: "-0.01em" }}>
          {t("assistant.greeting")}
        </span>
        <span className="lb-muted">{t("assistant.greetingSub")}</span>
      </div>
      <div className="mt-1 grid w-full grid-cols-2 gap-1.5">
        {SUGGESTIONS.map(({ key, icon: Icon }) => (
          <button key={key} type="button" className="halo-ask-chip flex items-center gap-2 rounded-[12px] border-none px-2.5 py-2 text-start" onClick={() => void send(t(key))}>
            <Icon size={14} className="shrink-0" style={{ color: "var(--lb-accent)" }} />
            <span className="min-w-0 flex-1 leading-snug">{t(key)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Composer() {
  const t = useAssistantT();
  const { draft, busy, focusTick, open } = useAssistant();
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [draft]);

  useEffect(() => {
    if (!open) return;
    // After the popover is placed (it is hidden on its first frame).
    const id = requestAnimationFrame(() => requestAnimationFrame(() => ref.current?.focus({ preventScroll: true })));
    return () => cancelAnimationFrame(id);
  }, [focusTick, open]);

  const canSend = !busy && draft.trim().length > 0;
  return (
    <div className="halo-ask-composer flex items-end gap-2 rounded-[16px] py-1.5 pe-1.5 ps-3">
      <textarea
        ref={ref}
        data-testid="assistant-input"
        rows={1}
        value={draft}
        spellCheck
        placeholder={t("assistant.placeholder")}
        aria-label={t("assistant.placeholder")}
        className="halo-ask-scroll min-h-[22px] flex-1 py-[5px]"
        style={{ ...TEXT, lineHeight: 1.45, maxHeight: 132 }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) void send();
          }
        }}
      />
      {busy ? (
        <button type="button" className="halo-ask-btn h-8 w-8 shrink-0 rounded-full" data-variant="ghost" title={t("assistant.stop")} aria-label={t("assistant.stop")} onClick={stop}>
          <Square size={12} fill="currentColor" strokeWidth={0} />
        </button>
      ) : (
        <button
          type="button"
          data-testid="assistant-send"
          className="halo-ask-btn h-8 w-8 shrink-0 rounded-full"
          data-variant="primary"
          disabled={!canSend}
          title={t("assistant.send")}
          aria-label={t("assistant.send")}
          onClick={() => void send()}
        >
          <ArrowUp size={16} strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
}

export function AssistantPanel() {
  const t = useAssistantT();
  const { items, busy, streaming, notConfigured, model } = useAssistant();
  const scroller = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);

  // Follow the answer while it streams, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, streaming, notConfigured]);

  const empty = items.length === 0 && !busy;
  const lastIndex = items.length - 1;
  const waiting = items.some((i) => i.kind === "tool" && i.status === "waiting");

  return (
    <div className="relative flex flex-col" style={{ ...TEXT, color: "var(--lb-text)" }} data-testid="assistant-body">
      <div aria-hidden className="halo-ask-glow pointer-events-none absolute inset-0" style={{ borderRadius: RADIUS }} />

      <div className="relative flex items-center gap-2.5 px-4 pb-2 pt-3">
        <HaloOrb size={24} busy={busy} />
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="font-semibold" style={{ fontSize: "calc(var(--lb-font) + 2px)", letterSpacing: "-0.01em" }}>
            {t("assistant.title")}
          </span>
          {model && (
            <span className="truncate lb-faint" style={SMALL}>
              {model}
            </span>
          )}
        </div>
        {items.length > 0 && (
          <button type="button" className="lb-icon-btn h-7 w-7" title={t("assistant.newChat")} aria-label={t("assistant.newChat")} onClick={newChat}>
            <SquarePen size={14} className="lb-muted" />
          </button>
        )}
        <button type="button" className="lb-icon-btn h-7 w-7" title={t("assistant.close")} aria-label={t("assistant.close")} onClick={closePanel}>
          <X size={15} className="lb-muted" />
        </button>
      </div>

      <div
        ref={scroller}
        className="halo-ask-scroll relative flex flex-col gap-3 overflow-y-auto px-4 pb-3 pt-1"
        style={{ maxHeight: "min(440px, calc(100vh - 200px))", minHeight: empty ? undefined : 120 }}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        aria-live="polite"
      >
        {empty && !notConfigured && <EmptyState />}
        {items.map((item, i) => (
          <Message key={item.id} item={item} last={i === lastIndex} />
        ))}
        {busy && streaming !== null && !waiting && (
          streaming.trim() ? (
            <div className="flex flex-col">
              <Markdown text={streaming} />
              <span className="halo-ask-caret" aria-hidden />
            </div>
          ) : (
            !items.some((i) => i.kind === "tool" && i.status === "running") && <Thinking />
          )
        )}
        {notConfigured && !busy && <SetupCard />}
      </div>

      <div className="relative flex flex-col gap-1.5 px-3 pb-2.5">
        <Composer />
        <span className="px-1 text-center lb-faint" style={{ fontSize: "calc(var(--lb-small) - 0.5px)" }}>
          {t("assistant.hint")}
        </span>
      </div>
    </div>
  );
}
