// Predict strings in the active language. Smart dictionaries only merge English into TRANSLATIONS, so the
// other locales of src/i18n/smart/predict.ts are looked up here first (English via t() otherwise).

import { useMemo } from "react";
import { localeOf, useI18n, type Lang, type Params, type TranslationKey } from "../../i18n";
import { predictStrings } from "../../i18n/smart/predict";
import type { PredictReason } from "./model";

type PredictKey = keyof typeof predictStrings.en & TranslationKey;
export type PredictT = (key: PredictKey, params?: Params) => string;

const fill = (template: string, params?: Params) =>
  params ? template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m)) : template;

export function predictT(lang: Lang, t: (key: TranslationKey, params?: Params) => string): PredictT {
  const dict = (predictStrings as Record<string, Record<string, string> | undefined>)[lang];
  return (key, params) => {
    const own = dict?.[key];
    return own !== undefined ? fill(own, params) : t(key, params);
  };
}

export function usePredictT(): { tp: PredictT; lang: Lang } {
  const { lang, t } = useI18n();
  const tp = useMemo(() => predictT(lang, t), [lang, t]);
  return { tp, lang };
}

/** "9 AM" / "09 h" in the given language. */
export function hourLabel(lang: Lang, hour: number): string {
  try {
    return new Date(2000, 0, 1, hour).toLocaleTimeString(localeOf(lang), { hour: "numeric" });
  } catch {
    return `${hour}:00`;
  }
}

/** The sentence for a reason; `nameOf` turns app keys into display names. */
export function reasonText(tp: PredictT, lang: Lang, appName: string, reason: PredictReason, nameOf: (key: string) => string): string {
  if (reason.kind === "timeOfDay") return tp("predict.reason.timeOfDay", { app: appName, time: hourLabel(lang, reason.hour) });
  if (reason.kind === "follows") return tp("predict.reason.follows", { app: nameOf(reason.after) });
  return tp("predict.reason.frequent");
}
