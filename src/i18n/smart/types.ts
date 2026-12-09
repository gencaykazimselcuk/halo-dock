// One dictionary per smart feature (./ai.ts, ./assistant.ts, ...). English keys are required; any other
// locale is optional — untranslated smart keys fall back to English in translate().
export type SmartDict = { en: Record<string, string> } & Partial<Record<string, Record<string, string>>>;
