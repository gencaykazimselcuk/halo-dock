// Persistent reminders and search timers (H-11). Stored in the smart store, ns "reminders" →
// { items: [{ id, at, text }] }. startReminders() runs in the dock window (src/smart/boot.ts): items are
// checked every 15 s (plus a precise wake-up for the next one), overdue ones fire on startup, and fired
// items are removed. Toasts go through the same path as the AutomationEngine (bus "toast:show" + push_toast).

import { listen } from "@tauri-apps/api/event";
import { bus } from "../engine/EventBus";
import { t } from "../i18n";
import { formatDayTime, formatDuration } from "../lib/format";
import { ipc } from "../lib/ipc";
import { getSmart, setSmart } from "./store";

export const REMINDERS_NS = "reminders";
const CHECK_MS = 15_000;

export interface Reminder {
  id: string;
  /** Epoch ms. */
  at: number;
  text: string;
  /** "timer" items were started from a search timer; `seconds` is the original duration. */
  kind?: "reminder" | "timer";
  seconds?: number;
}

export interface RemindersState {
  items: Reminder[];
}

const EMPTY: RemindersState = { items: [] };

function sanitize(state: RemindersState | null | undefined): Reminder[] {
  const items = Array.isArray(state?.items) ? state.items : [];
  return items.filter((r) => r && typeof r.id === "string" && Number.isFinite(r.at) && typeof r.text === "string");
}

export async function listReminders(): Promise<Reminder[]> {
  const items = sanitize(await getSmart<RemindersState>(REMINDERS_NS, EMPTY));
  return items.sort((a, b) => a.at - b.at);
}

async function save(items: Reminder[]): Promise<void> {
  await setSmart<RemindersState>(REMINDERS_NS, { items: [...items].sort((a, b) => a.at - b.at) });
}

export async function addReminder(input: Omit<Reminder, "id">): Promise<Reminder> {
  const item: Reminder = { id: crypto.randomUUID(), ...input };
  await save([...(await listReminders()), item]);
  return item;
}

export async function removeReminder(id: string): Promise<void> {
  const items = await listReminders();
  if (items.some((r) => r.id === id)) await save(items.filter((r) => r.id !== id));
}

/** A timer of `seconds`, scheduled as a reminder (no countdown widget has a cross-window API). */
export function addTimer(seconds: number, label?: string): Promise<Reminder> {
  return addReminder({ at: Date.now() + Math.max(1, Math.round(seconds)) * 1000, text: label?.trim() ?? "", kind: "timer", seconds });
}

function toastFor(r: Reminder, now: number) {
  const late = now - r.at > 60_000;
  if (r.kind === "timer") {
    const duration = formatDuration(r.seconds ?? 0);
    return {
      id: `halo-timer-${r.id}`,
      kind: "system" as const,
      title: r.text ? t("haloSearch.toast.timerLabel", { label: r.text }) : t("haloSearch.toast.timer"),
      subtitle: t("haloSearch.toast.timerSub", { duration }),
    };
  }
  return {
    id: `halo-reminder-${r.id}`,
    kind: "system" as const,
    title: r.text || t("haloSearch.toast.reminder"),
    subtitle: late ? t("haloSearch.toast.missed", { when: formatDayTime(new Date(r.at), new Date(now)) }) : t("haloSearch.toast.reminder"),
    durationMs: 12_000,
  };
}

/** Fire (and remove) every due item. Exported for tests / manual checks. */
export async function fireDueReminders(now = Date.now()): Promise<number> {
  const items = await listReminders();
  const due = items.filter((r) => r.at <= now);
  if (!due.length) return 0;
  // Remove first: a second window or a slow toast must never fire the same item twice.
  await save(items.filter((r) => r.at > now));
  for (const r of due) {
    const spec = toastFor(r, now);
    bus.emit("toast:show", spec);
    // Reminders are explicit user requests: kind "system" passes Do Not Disturb, like the clock timer.
    void ipc.pushToast(spec).catch(() => undefined);
  }
  return due.length;
}

export function startReminders(): () => void {
  let alive = true;
  let wake = 0;
  let running = false;
  let again = false;
  const check = async (): Promise<void> => {
    if (!alive) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await fireDueReminders();
      // Short timers must not wait for the next 15 s tick: wake exactly when the next item is due.
      const next = (await listReminders())[0];
      window.clearTimeout(wake);
      if (alive && next && next.at - Date.now() < CHECK_MS) wake = window.setTimeout(() => void check(), Math.max(50, next.at - Date.now() + 20));
    } catch {
      /* store unavailable (e.g. during shutdown): retry on the next tick */
    } finally {
      running = false;
    }
    if (again) {
      again = false;
      void check();
    }
  };
  void check(); // overdue items fire on startup
  const interval = window.setInterval(() => void check(), CHECK_MS);
  const unlisten = listen<{ ns: string }>("smart:changed", (e) => {
    if (e.payload?.ns === REMINDERS_NS) void check();
  });
  return () => {
    alive = false;
    window.clearInterval(interval);
    window.clearTimeout(wake);
    void unlisten.then((off) => off()).catch(() => undefined);
  };
}
