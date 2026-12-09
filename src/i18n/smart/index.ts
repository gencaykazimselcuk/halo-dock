// Per-feature smart dictionaries. English is required in every file; other locales are optional and
// fall back to English via translate().

import { aiStrings } from "./ai";
import { assistantStrings } from "./assistant";
import { toolsStrings } from "./tools";
import { clipboardStrings } from "./clipboard";
import { contextStrings } from "./context";
import { predictStrings } from "./predict";
import { automationsStrings } from "./automations";
import { automationsEngineStrings } from "./automationsEngine";
import { searchStrings } from "./search";
import { briefingStrings } from "./briefing";
import { designStrings } from "./design";
import { brandStrings } from "./brand";

export const SMART_EN = {
  ...aiStrings.en,
  ...assistantStrings.en,
  ...toolsStrings.en,
  ...clipboardStrings.en,
  ...contextStrings.en,
  ...predictStrings.en,
  ...automationsStrings.en,
  ...automationsEngineStrings.en,
  ...searchStrings.en,
  ...briefingStrings.en,
  ...designStrings.en,
  ...brandStrings.en,
};

export type SmartTranslationKey = keyof typeof SMART_EN;

const ALL_SMART: Array<Record<string, Record<string, string> | undefined>> = [
  aiStrings, assistantStrings, toolsStrings, clipboardStrings, contextStrings, predictStrings, automationsStrings, automationsEngineStrings, searchStrings, briefingStrings, designStrings, brandStrings,
];

/** Non-English smart strings per language, merged over the base locale dictionaries (missing keys fall back to English). */
export function smartLocale(lang: string): Partial<Record<SmartTranslationKey, string>> {
  const out: Record<string, string> = {};
  for (const dict of ALL_SMART) Object.assign(out, dict[lang] ?? {});
  return out as Partial<Record<SmartTranslationKey, string>>;
}
