// Resolves the time of a reminder (« at 5pm », « in 20 min », « tomorrow at 9 », « demain à 17h30 »,
// « lundi », « dans une heure ») to an absolute epoch ms relative to `now`. Pure, local time.
import { findDuration } from "./duration.ts";
import { B, E, type Span } from "./text.ts";

const DAYS: [RegExp, number, number?][] = [
  [new RegExp(`${B}(?:the )?(?:day after tomorrow|apr[eè]s[- ]demain|[üu]bermorgen|pasado ma[ñn]ana|[öo]b[üu]r g[üu]n)${E}`, "iu"), 2],
  [new RegExp(`${B}(?:tonight|this evening|ce soir|heute abend|esta noche|bu ak[şs]am)${E}`, "iu"), 0, 20],
  [new RegExp(`${B}(?:tomorrow morning|demain matin|morgen fr[üu]h)${E}`, "iu"), 1, 9],
  [new RegExp(`${B}(?:tomorrow|demain|morgen|ma[ñn]ana|yar[ıi]n)${E}`, "iu"), 1],
  [new RegExp(`${B}(?:today|aujourd['’]hui|heute|hoy|bug[üu]n)${E}`, "iu"), 0],
];

// Index = Date.getDay() (0 = Sunday).
const WEEKDAYS: string[][] = [
  ["sunday", "dimanche", "sonntag", "domingo", "pazar"],
  ["monday", "lundi", "montag", "lunes", "pazartesi"],
  ["tuesday", "mardi", "dienstag", "martes", "sali", "salı"],
  ["wednesday", "mercredi", "mittwoch", "miercoles", "miércoles", "carsamba", "çarşamba"],
  ["thursday", "jeudi", "donnerstag", "jueves", "persembe", "perşembe"],
  ["friday", "vendredi", "freitag", "viernes", "cuma"],
  ["saturday", "samedi", "samstag", "sabado", "sábado", "cumartesi"],
];
export const WEEKDAY_EN = WEEKDAYS.map((w) => w[0]);
const WEEKDAY_RE = new RegExp(`${B}(?:(?:on|next|le|am|el|this|ce) )?(${WEEKDAYS.flat().join("|")})${E}`, "iu");

/** Finds a weekday name; returns its getDay() index and span. */
export function findWeekday(text: string): { day: number; start: number; end: number } | null {
  const m = WEEKDAY_RE.exec(text);
  if (!m) return null;
  const w = m[1].toLowerCase();
  const day = WEEKDAYS.findIndex((names) => names.includes(w));
  return day < 0 ? null : { day, start: m.index, end: m.index + m[0].length };
}

/** Finds a relative day word (tomorrow / demain / …). */
export function findDay(text: string): { offset: number; hour?: number; start: number; end: number } | null {
  for (const [re, offset, hour] of DAYS) {
    const m = re.exec(text);
    if (m) return { offset, hour, start: m.index, end: m.index + m[0].length };
  }
  return null;
}

const CLOCK = new RegExp(
  `${B}(?:(at|[àa]|vers|um|a las|a la|saat|@)\\s*)?(\\d{1,2})(?:\\s*(?::|h|\\.)\\s*(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?|h|uhr|heures?)?(?![\\p{L}\\p{N}:])`,
  "giu",
);
const NOON = new RegExp(`${B}(?:(?:at|[àa]) )?(?:noon|midday|midi|mittag|mediod[ií]a|[öo][ğg]le(?:n|yin))${E}`, "iu");
const MIDNIGHT = new RegExp(`${B}(?:(?:at|[àa]) )?(?:midnight|minuit|mitternacht|medianoche|gece yar[ıi]s[ıi])${E}`, "iu");
const REL_BEFORE = /(?:^|\s)(?:in|dans|en|d['’]ici|within|nach|after|apr[eè]s|en|im)\s*$/iu;
const REL_AFTER = /^\s*(?:sonra|later|from now|plus tard|sp[äa]ter)(?![\p{L}])/iu;

interface Clock {
  h: number;
  m: number;
  meridiem: "am" | "pm" | null;
  start: number;
  end: number;
}

function findClock(text: string, avoid: Span | null): Clock | null {
  const noon = NOON.exec(text);
  if (noon) return { h: 12, m: 0, meridiem: "pm", start: noon.index, end: noon.index + noon[0].length };
  const mid = MIDNIGHT.exec(text);
  if (mid) return { h: 0, m: 0, meridiem: "am", start: mid.index, end: mid.index + mid[0].length };
  CLOCK.lastIndex = 0;
  for (let m = CLOCK.exec(text); m; m = CLOCK.exec(text)) {
    const start = m.index;
    const end = start + m[0].length;
    if (!m[1] && !m[3] && !m[4]) continue; // a bare number is not a time
    // « 2h » alone inside a duration is a duration; « à 8h » / « 8:30 » / « 5pm » are clock times.
    const onlyH = !m[1] && !m[3] && /^(?:h|heures?)$/i.test(m[4] ?? "");
    if (onlyH && avoid && start < avoid.end && end > avoid.start) continue;
    const h = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0;
    const suf = (m[4] ?? "").toLowerCase().replace(/\./g, "");
    const meridiem = suf === "am" ? "am" : suf === "pm" ? "pm" : null;
    if (min > 59 || h > 23 || (meridiem && (h < 1 || h > 12))) continue;
    return { h, m: min, meridiem, start, end };
  }
  return null;
}

export interface When {
  at: number;
  spans: Span[];
}

/** Absolute time named in `text`, or null when it names none. */
export function parseWhen(text: string, nowMs: number): When | null {
  const dur = findDuration(text);
  if (dur) {
    const before = REL_BEFORE.exec(text.slice(0, dur.start));
    const after = REL_AFTER.exec(text.slice(dur.end));
    if (before || after) {
      const start = before ? dur.start - before[0].length : dur.start;
      const end = after ? dur.end + after[0].length : dur.end;
      return { at: nowMs + dur.seconds * 1000, spans: [{ start, end }] };
    }
  }
  const day = findDay(text);
  const wd = day ? null : findWeekday(text);
  const clock = findClock(text, dur);
  if (!day && !wd && !clock) {
    return dur ? { at: nowMs + dur.seconds * 1000, spans: [dur] } : null;
  }
  const now = new Date(nowMs);
  const d = new Date(nowMs);
  const spans: Span[] = [];
  let offset: number | null = null;
  if (day) {
    offset = day.offset;
    spans.push(day);
  } else if (wd) {
    offset = (wd.day - now.getDay() + 7) % 7 || 7;
    spans.push(wd);
  }
  let h = day?.hour ?? 9;
  let mi = 0;
  if (clock) {
    spans.push(clock);
    h = clock.h;
    mi = clock.m;
    if (clock.meridiem === "pm" && h < 12) h += 12;
    if (clock.meridiem === "am" && h === 12) h = 0;
    // « tonight at 9 » means 21:00.
    if (!clock.meridiem && day?.hour !== undefined && day.hour >= 12 && h < 12) h += 12;
  }
  if (offset !== null) d.setDate(d.getDate() + offset);
  d.setHours(h, mi, 0, 0);
  if (offset === null && d.getTime() <= nowMs) {
    // « at 9 » at 10:00 means 21:00 today; « at 5pm » at 18:00 means tomorrow.
    if (clock && !clock.meridiem && h < 12) {
      d.setHours(h + 12, mi, 0, 0);
      if (d.getTime() <= nowMs) {
        d.setHours(h, mi, 0, 0);
        d.setDate(d.getDate() + 1);
      }
    } else d.setDate(d.getDate() + 1);
  }
  return { at: d.getTime(), spans };
}
