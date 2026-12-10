// Ask Halo panel state (one per dock window): open / anchor, the transcript (persisted in smart ns
// "assistant.history", last 30 messages), the running turn and the inline confirmations of risky tools.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useSyncExternalStore } from "react";
import { aiStatus, isAiError, type AiMessage, type AiToolCall } from "../../../smart/ai";
import { getSmart, setSmart } from "../../../smart/store";
import { ABORTED, runToolLoop, type ToolStatus } from "./engine";
import { at } from "./i18n";

export const HISTORY_NS = "assistant.history";
export const HISTORY_CAP = 30;

export type ChatItem =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "assistant"; text: string; toolCalls?: AiToolCall[]; stopped?: boolean }
  | { id: string; kind: "tool"; callId: string; name: string; args: string; status: ToolStatus; result?: string }
  | { id: string; kind: "error"; text: string }
  | { id: string; kind: "notice"; text: string };

export interface AssistantState {
  open: boolean;
  anchor: HTMLElement | null;
  items: ChatItem[];
  draft: string;
  busy: boolean;
  /** Live text of the round being streamed (null between rounds / when idle). */
  streaming: string | null;
  /** The AI provider is not set up (ai_status, or an `ai.notConfigured` error). */
  notConfigured: boolean;
  /** Model reported by ai_status, shown under the title. */
  model: string | null;
  /** Bumped to ask the composer to take focus. */
  focusTick: number;
}

let state: AssistantState = { open: false, anchor: null, items: [], draft: "", busy: false, streaming: null, notConfigured: false, model: null, focusTick: 0 };
const listeners = new Set<() => void>();
const pendingConfirms = new Map<string, (ok: boolean) => void>();
let controller: AbortController | null = null;
let loaded: Promise<void> | null = null;
/** Bumped by New chat: a turn still winding down must not write into the fresh transcript. */
let generation = 0;

function set(patch: Partial<AssistantState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function getAssistant(): AssistantState {
  return state;
}

export function useAssistant(): AssistantState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ------------------------------------------------------------------ persistence

/** Last `HISTORY_CAP` messages, starting on a user message (a cut never leaves orphan tool results). */
export function trimHistory(items: ChatItem[]): ChatItem[] {
  const kept = items.filter((i) => i.kind !== "error").slice(-HISTORY_CAP);
  const first = kept.findIndex((i) => i.kind === "user");
  return first < 0 ? [] : kept.slice(first);
}

function persist(): void {
  void setSmart(HISTORY_NS, { messages: trimHistory(state.items) }).catch(() => undefined);
}

function isItem(v: unknown): v is ChatItem {
  return typeof v === "object" && v !== null && typeof (v as ChatItem).id === "string" && typeof (v as ChatItem).kind === "string";
}

export function loadHistory(): Promise<void> {
  loaded ??= getSmart<{ messages: unknown[] }>(HISTORY_NS, { messages: [] })
    .then((v) => {
      if (state.items.length) return;
      const items = (Array.isArray(v?.messages) ? v.messages : []).filter(isItem).map((i): ChatItem =>
        // A turn cut short by a restart: its pending tool never ran.
        i.kind === "tool" && (i.status === "waiting" || i.status === "running") ? { ...i, status: "skipped" } : i,
      );
      set({ items: trimHistory(items) });
    })
    .catch(() => undefined);
  return loaded;
}

// ------------------------------------------------------------------ transcript -> model messages

export function toMessages(items: ChatItem[]): AiMessage[] {
  const out: AiMessage[] = [];
  for (const item of items) {
    if (item.kind === "user") out.push({ role: "user", content: item.text });
    else if (item.kind === "assistant") {
      if (item.toolCalls?.length) out.push({ role: "assistant", content: item.text, toolCalls: item.toolCalls });
      else if (item.text.trim()) out.push({ role: "assistant", content: item.text });
    } else if (item.kind === "tool") out.push({ role: "tool", content: item.result ?? "", toolCallId: item.callId });
  }
  return out;
}

// ------------------------------------------------------------------ actions

export function openPanel(anchor?: HTMLElement | null): void {
  void loadHistory();
  set({ open: true, anchor: anchor ?? state.anchor, focusTick: state.focusTick + 1 });
  // Opened from elsewhere (event, automation): the dock window is created unfocused and needs the keyboard.
  if (!document.hasFocus()) void getCurrentWindow().setFocus().catch(() => undefined);
  // Settings may have been filled in since: ask again on every open.
  void aiStatus()
    .then((s) => set({ notConfigured: !s.configured, model: s.configured ? s.model : null }))
    .catch(() => undefined);
}

export function closePanel(): void {
  if (state.open) set({ open: false });
}

export function togglePanel(anchor: HTMLElement | null): void {
  if (state.open) closePanel();
  else openPanel(anchor);
}

export function setDraft(draft: string): void {
  set({ draft });
}

export function newChat(): void {
  generation++;
  stop();
  set({ items: [], streaming: null, draft: "", focusTick: state.focusTick + 1 });
  persist();
}

export function stop(): void {
  controller?.abort();
  for (const resolve of pendingConfirms.values()) resolve(false);
  pendingConfirms.clear();
}

/** Allow / Deny on a risky tool's inline card (`itemId` = the tool item's id). */
export function decide(itemId: string, ok: boolean): void {
  const resolve = pendingConfirms.get(itemId);
  pendingConfirms.delete(itemId);
  resolve?.(ok);
}

export async function send(text?: string): Promise<void> {
  const prompt = (text ?? state.draft).trim();
  if (!prompt || state.busy) return;
  await loadHistory();
  set({ items: [...state.items, { id: uid(), kind: "user", text: prompt }], draft: "" });
  persist();
  await runTurn();
}

/** Run the turn again after an error (the user message is already in the transcript). */
export async function retry(): Promise<void> {
  if (state.busy) return;
  const items = [...state.items];
  while (items.length && (items[items.length - 1].kind === "error" || items[items.length - 1].kind === "notice")) items.pop();
  set({ items });
  await runTurn();
}

async function runTurn(): Promise<void> {
  const ctl = new AbortController();
  controller = ctl;
  const gen = generation;
  const alive = () => gen === generation;
  const toolItems = new Map<AiToolCall, string>();
  set({ busy: true, streaming: "" });
  // Deltas arrive faster than frames: paint once per frame.
  let buffer = "";
  let frame = 0;
  const paint = () => {
    frame = 0;
    if (controller === ctl) set({ streaming: buffer });
  };
  try {
    const result = await runToolLoop(toMessages(state.items), {
      purpose: "assistant",
      stream: true,
      signal: ctl.signal,
      onDelta: (d) => {
        buffer += d;
        if (!frame) frame = requestAnimationFrame(paint);
      },
      onAssistant: (msg) => {
        cancelAnimationFrame(frame);
        frame = 0;
        buffer = "";
        if (!alive()) return;
        const item: ChatItem = { id: uid(), kind: "assistant", text: msg.content, ...(msg.toolCalls?.length ? { toolCalls: msg.toolCalls } : {}) };
        set({ items: [...state.items, item], streaming: "" });
      },
      onTool: (call, status, result) => {
        if (!alive()) return;
        const id = toolItems.get(call);
        if (id) set({ items: state.items.map((i) => (i.id === id && i.kind === "tool" ? { ...i, status, result } : i)) });
        else {
          const item: ChatItem = { id: uid(), kind: "tool", callId: call.id, name: call.name, args: call.arguments, status, result };
          toolItems.set(call, item.id);
          set({ items: [...state.items, item] });
        }
      },
      confirm: (call) =>
        new Promise<boolean>((resolve) => {
          const id = toolItems.get(call);
          if (ctl.signal.aborted || !id || !alive()) return resolve(false);
          pendingConfirms.set(id, resolve);
          // The panel may be closed (auto-sent prompt, focus moved): bring it back for the decision.
          if (!state.open) set({ open: true, focusTick: state.focusTick + 1 });
        }),
    });
    if (result.hitLimit && alive()) set({ items: [...state.items, { id: uid(), kind: "notice", text: at("assistant.limit", { count: 6 }) }] });
  } catch (e) {
    cancelAnimationFrame(frame);
    if (!alive()) return;
    if (isAiError(e, "ai.aborted") || e === ABORTED || ctl.signal.aborted) {
      // Keep what had streamed so far.
      if (buffer.trim()) set({ items: [...state.items, { id: uid(), kind: "assistant", text: buffer, stopped: true }] });
      else set({ items: [...state.items, { id: uid(), kind: "notice", text: at("assistant.stopped") }] });
    } else if (isAiError(e, "ai.notConfigured")) {
      set({ notConfigured: true });
    } else {
      const message = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e);
      set({ items: [...state.items, { id: uid(), kind: "error", text: message.replace(/^ai\.\w+:\s*/, "") || message }] });
    }
  } finally {
    if (controller === ctl) controller = null;
    for (const [id, resolve] of pendingConfirms) {
      resolve(false);
      pendingConfirms.delete(id);
    }
    set({ busy: false, streaming: null });
    if (alive()) persist();
  }
}
