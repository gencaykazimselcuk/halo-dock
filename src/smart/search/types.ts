// Search intent contract: H-10 parses, H-11 renders and executes.

export type SearchIntent =
  | { kind: "calc"; expression: string; result: string }
  | { kind: "convert"; from: string; to: string; result: string }
  | { kind: "timer"; seconds: number; label?: string }
  | { kind: "reminder"; at: number; text: string }
  | { kind: "openApp"; query: string }
  | { kind: "weather"; day: "today" | "tomorrow" | string }
  | { kind: "setting"; tab: string; label: string }
  | { kind: "web"; query: string }
  | { kind: "ask"; question: string };

export interface ScoredIntent {
  /** Stable id for frecency, e.g. "timer", "setting:ai". */
  id: string;
  intent: SearchIntent;
  /** 0..1, higher first. */
  score: number;
}
