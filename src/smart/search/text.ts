// Small text helpers for the intent parser (pure).

/** Lowercase, strip accents, fold a few non-decomposing letters (ı, ß), normalise apostrophes. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/ß/g, "ss")
    .replace(/[’`´]/g, "'");
}

export interface Span {
  start: number;
  end: number;
}

/** Replaces each span with a space (spans may overlap / be unordered). */
export function cutSpans(text: string, spans: Span[]): string {
  const sorted = [...spans].sort((a, b) => b.start - a.start);
  let out = text;
  for (const s of sorted) out = out.slice(0, Math.max(0, s.start)) + " " + out.slice(Math.max(0, s.end));
  return out;
}

export function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Word boundary helpers that also understand accented letters (JS `\b` is ASCII-only). */
export const B = "(?<![\\p{L}\\p{N}])";
export const E = "(?![\\p{L}\\p{N}])";
