// Natural-language intent parser (pure, no IPC). H-10 implements; stub returns nothing.
import type { ScoredIntent } from "./types";

export function parseIntents(query: string, now: Date = new Date(), lang = "en"): ScoredIntent[] {
  void query;
  void now;
  void lang;
  return [];
}
