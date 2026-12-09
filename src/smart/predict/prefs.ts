// Predictive dock preferences (smart ns "predict") and the stats namespace.

export const PREDICT_NS = "predict";
export const PREDICT_STATS_NS = "predict.stats";

export interface PredictPrefs {
  enabled: boolean;
  /** 1..4 extra icons. */
  maxSuggestions: number;
  showReason: boolean;
  /** App keys the user asked never to see suggested ("Don't suggest this"). */
  blocked: string[];
}

export const DEFAULT_PREDICT_PREFS: PredictPrefs = { enabled: true, maxSuggestions: 2, showReason: true, blocked: [] };

export function clampMax(n: unknown): number {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(4, Math.max(1, v)) : DEFAULT_PREDICT_PREFS.maxSuggestions;
}

export function normalizePrefs(p: Partial<PredictPrefs> | null | undefined): PredictPrefs {
  return {
    enabled: p?.enabled !== false,
    maxSuggestions: clampMax(p?.maxSuggestions ?? DEFAULT_PREDICT_PREFS.maxSuggestions),
    showReason: p?.showReason !== false,
    blocked: Array.isArray(p?.blocked) ? p.blocked.filter((k): k is string => typeof k === "string") : [],
  };
}
