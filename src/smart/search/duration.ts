// Finds a duration like « 10 min », « 1h30 », « 2 hours and 5 minutes », « une demi-heure » (pure).
import { B, E } from "./text.ts";

const HOUR = "hours|hour|hrs|hr|heures|heure|stunden|stunde|std|horas|hora|saat|sa|h";
const MIN = "minutes|minute|minuten|minutos|minuto|mins|min|dakika|dk|mn|m";
const SEC = "seconds|second|secondes|seconde|sekunden|sekunde|segundos|segundo|saniye|secs|sec|sek|sn|s";
const UNIT = `${HOUR}|${MIN}|${SEC}`;

const PART = new RegExp(`${B}(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})(?!\\p{L})`, "iu");
const NEXT = new RegExp(`^(\\s*(?:,|and|et|und|y|ve|e)?\\s*)(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})${E}`, "iu");
// « 1h30 » / « 5m30 »: a bare trailing number counts in the next smaller unit.
const TAIL = /^\s*(\d{1,2})(?![\d.,]|\s*\p{L})/u;

const WORDS: [RegExp, number][] = [
  [new RegExp(`${B}(?:half an hour|une demi[- ]heure|demi[- ]heure|eine halbe stunde|halbe stunde|media hora|yar[ıi]m saat)${E}`, "iu"), 1800],
  [new RegExp(`${B}(?:an hour|one hour|une heure|eine stunde|una hora|bir saat)${E}`, "iu"), 3600],
  [new RegExp(`${B}(?:a minute|one minute|une minute|eine minute|un minuto|bir dakika)${E}`, "iu"), 60],
];

function unitSeconds(u: string): number {
  const x = u.toLowerCase();
  if (new RegExp(`^(?:${HOUR})$`).test(x)) return 3600;
  if (new RegExp(`^(?:${MIN})$`).test(x)) return 60;
  return 1;
}

const num = (s: string) => Number(s.replace(",", "."));

export interface DurationMatch {
  seconds: number;
  start: number;
  end: number;
}

/** First duration in `text` (any case), with its span. */
export function findDuration(text: string): DurationMatch | null {
  const m = PART.exec(text);
  if (m) {
    const start = m.index;
    let end = m.index + m[0].length;
    let unit = unitSeconds(m[2]);
    let seconds = num(m[1]) * unit;
    for (let guard = 0; guard < 4; guard++) {
      const rest = text.slice(end);
      const n = NEXT.exec(rest);
      if (n && unitSeconds(n[3]) < unit) {
        unit = unitSeconds(n[3]);
        seconds += num(n[2]) * unit;
        end += n[0].length;
        continue;
      }
      const t = unit > 1 ? TAIL.exec(rest) : null;
      if (t) {
        seconds += Number(t[1]) * (unit / 60);
        end += t[0].length;
      }
      break;
    }
    seconds = Math.round(seconds);
    return seconds > 0 && Number.isFinite(seconds) ? { seconds, start, end } : null;
  }
  for (const [re, seconds] of WORDS) {
    const w = re.exec(text);
    if (w) return { seconds, start: w.index, end: w.index + w[0].length };
  }
  return null;
}
