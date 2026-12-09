// Assistant strings: the active locale from ./i18n/smart/assistant.ts first (also merged globally by smartLocale; kept
// so the panel never depends on the shared merge), then the regular dictionary (English fallback).

import { getLang, translate, useI18n, type Lang, type Params } from "../../../i18n";
import { assistantStrings } from "../../../i18n/smart/assistant";

export type AssistantKey = keyof typeof assistantStrings.en;

const DICTS = assistantStrings as unknown as Partial<Record<string, Record<string, string>>>;

function fill(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

export function assistantT(lang: Lang, key: AssistantKey, params?: Params): string {
  const local = DICTS[lang]?.[key];
  return local !== undefined ? fill(local, params) : translate(lang, key, params);
}

/** Non-React call sites. */
export function at(key: AssistantKey, params?: Params): string {
  return assistantT(getLang(), key, params);
}

export function useAssistantT(): (key: AssistantKey, params?: Params) => string {
  const { lang } = useI18n();
  return (key, params) => assistantT(lang, key, params);
}
