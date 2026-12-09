import type { Rule, RuleRun } from "../../../smart/types";

export const newRuleId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? `rule-${crypto.randomUUID()}` : `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** "2 min ago", "yesterday" … in the UI language. */
export function relativeTime(at: number, locale: string, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  const s = Math.round((at - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 86_400 * 30) return rtf.format(Math.round(s / 86_400), "day");
  return new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** Stored values are untrusted: keep only objects that look like rules / runs. */
export function storedRules(v: unknown): Rule[] {
  const list = (v as { rules?: unknown } | null)?.rules;
  return Array.isArray(list) ? list.filter((r): r is Rule => !!r && typeof r === "object" && typeof (r as Rule).id === "string") : [];
}

export function storedRuns(v: unknown): RuleRun[] {
  const list = (v as { runs?: unknown } | null)?.runs;
  return Array.isArray(list) ? list.filter((r): r is RuleRun => !!r && typeof r === "object" && typeof (r as RuleRun).at === "number") : [];
}

export function lastRunByRule(runs: RuleRun[]): Map<string, RuleRun> {
  const out = new Map<string, RuleRun>();
  for (const r of runs) {
    const prev = out.get(r.ruleId);
    if (!prev || r.at > prev.at) out.set(r.ruleId, r);
  }
  return out;
}
