// Translator for the AI settings strings (src/i18n/smart/ai.ts). Smart dictionaries only merge English into
// the global TRANSLATIONS today, so this looks up the active language in the AI dictionary first and falls
// back to the regular `t()` (English) — once smart locales are merged globally it is a plain `t()`.

import { useI18n, type Params } from "../../i18n";
import { aiStrings } from "../../i18n/smart/ai";

export type AiKey = keyof typeof aiStrings.en;

const LOCALES = aiStrings as unknown as Record<string, Partial<Record<AiKey, string>> | undefined>;

export function useAiT(): (key: AiKey, params?: Params) => string {
  const { t, lang } = useI18n();
  return (key, params) => {
    const local = LOCALES[lang]?.[key];
    if (local === undefined) return t(key, params);
    if (!params) return local;
    return local.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
  };
}

/** Backend errors are "<code>: message" strings; turn them into friendly, translated text. */
export function friendlyAiError(err: unknown, tt: (key: AiKey, params?: Params) => string): string {
  const raw = typeof err === "string" ? err : err instanceof Error ? err.message : err == null ? "" : String(err);
  const match = /^(ai\.[A-Za-z]+)\s*:\s*([\s\S]*)$/.exec(raw.trim());
  const code = match?.[1] ?? "";
  const message = (match?.[2] ?? raw).trim();
  const lower = `${code} ${message}`.toLowerCase();
  if (code === "ai.notConfigured") return /not implemented/.test(lower) ? tt("ai.err.unavailable") : tt("ai.err.notConfigured");
  if (/not implemented|unknown command|not found.*command|command .* not found/.test(lower)) return tt("ai.err.unavailable");
  if (/auth|unauthori[sz]ed|forbidden|invalid.?key|api.?key|\b401\b|\b403\b/.test(lower)) return tt("ai.err.auth");
  if (/rate.?limit|too many requests|\b429\b|quota/.test(lower)) return tt("ai.err.rateLimit");
  if (/timeout|timed out/.test(lower)) return tt("ai.err.timeout");
  if (/model.*(not found|does not exist|unknown)|unknown model|\bmodel\b.*\b404\b/.test(lower)) return tt("ai.err.model");
  if (/network|connect|dns|resolve|unreachable|refused|offline/.test(lower)) return tt("ai.err.network");
  const shown = message.length > 160 ? `${message.slice(0, 157)}…` : message;
  return tt("ai.err.generic", { message: shown || "?" });
}
