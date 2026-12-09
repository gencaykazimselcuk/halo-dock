// Executes parsed search intents (H-11). Pure dispatch over the existing IPC / bus seams; the search
// widget renders the rows and shows the outcome. "ask" streams inline in the widget — executing it here
// hands the question to the assistant panel instead.

import { ipc } from "../../lib/ipc";
import { openAssistant } from "../assistantBridge";
import { addReminder, addTimer } from "../reminders";
import type { SearchIntent } from "./types";

export type IntentOutcome =
  | { kind: "copied"; text: string }
  | { kind: "scheduled"; at: number }
  | { kind: "opened" };

/** Browser search, the same engine as the launcher's « Search the web » row. */
export function webSearchUrl(query: string): string {
  return `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
}

export async function executeIntent(intent: SearchIntent): Promise<IntentOutcome> {
  switch (intent.kind) {
    case "calc":
    case "convert":
      await navigator.clipboard.writeText(intent.result);
      return { kind: "copied", text: intent.result };
    case "timer": {
      const r = await addTimer(intent.seconds, intent.label);
      return { kind: "scheduled", at: r.at };
    }
    case "reminder": {
      const r = await addReminder({ at: intent.at, text: intent.text, kind: "reminder" });
      return { kind: "scheduled", at: r.at };
    }
    case "openApp": {
      // Same index and launcher as the app rows: the best match wins.
      const [hit] = await ipc.searchInstalledApps(intent.query);
      if (!hit) throw `search.noApp: ${intent.query}`;
      await ipc.launchApp(hit.path);
      return { kind: "opened" };
    }
    case "weather":
      await ipc.openTarget(webSearchUrl(`weather ${intent.day}`));
      return { kind: "opened" };
    case "setting":
      await ipc.openWindow("settings", intent.tab);
      return { kind: "opened" };
    case "web":
      await ipc.openTarget(webSearchUrl(intent.query));
      return { kind: "opened" };
    case "ask":
      await openAssistant({ prompt: intent.question, autoSend: true });
      return { kind: "opened" };
  }
}

/** Smart store ns "search" (Settings › Halo › Search). */
export const SEARCH_NS = "search";
export interface SearchPrefs {
  /** Halo group (calc, convert, timers, reminders, settings, weather, web). */
  intents: boolean;
  /** "Ask Halo" inline answers. */
  askHalo: boolean;
  /** Rank by picks (frecency.ts). */
  frecency: boolean;
}
export const DEFAULT_SEARCH_PREFS: SearchPrefs = { intents: true, askHalo: true, frecency: true };
/** localStorage key of the frecency history (frecency.ts, H-10). */
export const FRECENCY_KEY = "halo.search.frecency.v1";
