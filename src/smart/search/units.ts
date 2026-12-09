// Unit conversion for the intent parser: « 5 km to miles », « 100 f in c », « 3 cups in ml », « 2gb to mb ».
// Extends the units of src/lib/calc.ts with spelled-out names (EN/FR/DE/ES) and kitchen volumes. Pure.
import { evaluate, formatNumber } from "../../lib/calc.ts";

type Dim = "len" | "mass" | "vol" | "time" | "data" | "speed" | "area";

/** [dimension, factor to the base unit, aliases...] */
const TABLE: [Dim, number, string[]][] = [
  ["len", 1e-9, ["nm", "nanometer", "nanometre"]],
  ["len", 1e-6, ["µm", "um", "micrometer", "micrometre", "micron"]],
  ["len", 0.001, ["mm", "millimeter", "millimetre", "millimetro", "millimeter"]],
  ["len", 0.01, ["cm", "centimeter", "centimetre", "zentimeter", "centimetro"]],
  ["len", 0.1, ["dm", "decimeter", "decimetre"]],
  ["len", 1, ["m", "meter", "metre", "metro"]],
  ["len", 1000, ["km", "kms", "kilometer", "kilometre", "kilometro"]],
  ["len", 0.0254, ["in", "inch", "inches", "pouce", "zoll", "pulgada", '"']],
  ["len", 0.3048, ["ft", "foot", "feet", "pied", "fuss", "pie"]],
  ["len", 0.9144, ["yd", "yard"]],
  ["len", 1609.344, ["mi", "mile", "meile", "milla"]],
  ["len", 1852, ["nmi", "nautical mile", "mille marin"]],
  ["mass", 0.001, ["mg", "milligram", "milligramme", "miligramo"]],
  ["mass", 1, ["g", "gr", "gram", "gramme", "gramm", "gramo"]],
  ["mass", 1000, ["kg", "kgs", "kilo", "kilogram", "kilogramme", "kilogramm", "kilogramo"]],
  ["mass", 1e6, ["t", "ton", "tonne", "tonelada"]],
  ["mass", 28.349523125, ["oz", "ounce", "once", "onza", "unze"]],
  ["mass", 453.59237, ["lb", "lbs", "pound", "livre", "pfund", "libra"]],
  ["mass", 6350.29318, ["st", "stone"]],
  ["vol", 0.001, ["ml", "milliliter", "millilitre", "mililitro"]],
  ["vol", 0.01, ["cl", "centiliter", "centilitre"]],
  ["vol", 0.1, ["dl", "deciliter", "decilitre"]],
  ["vol", 1, ["l", "liter", "litre", "litro"]],
  ["vol", 1000, ["m3", "m³", "cubic meter", "cubic metre", "metre cube", "metro cubico"]],
  ["vol", 3.785411784, ["gal", "gallon", "galon"]],
  ["vol", 0.946352946, ["qt", "quart"]],
  ["vol", 0.473176473, ["pt", "pint", "pinte"]],
  ["vol", 0.2365882365, ["cup", "cups", "tasse", "taza", "becher"]],
  ["vol", 0.0295735295625, ["floz", "fl oz", "fl.oz", "fluid ounce"]],
  ["vol", 0.01478676478125, ["tbsp", "tablespoon", "cuillere a soupe", "cas", "el"]],
  ["vol", 0.00492892159375, ["tsp", "teaspoon", "cuillere a cafe", "cac"]],
  ["time", 0.001, ["ms", "millisecond", "milliseconde"]],
  ["time", 1, ["s", "sec", "secs", "second", "seconde", "sekunde", "segundo"]],
  ["time", 60, ["min", "mins", "minute", "minuto", "minuten"]],
  ["time", 3600, ["h", "hr", "hrs", "hour", "heure", "stunde", "stunden", "hora"]],
  ["time", 86400, ["d", "day", "days", "jour", "tag", "tage", "dia"]],
  ["time", 604800, ["wk", "week", "semaine", "woche", "wochen", "semana"]],
  ["time", 31557600, ["yr", "year", "an", "annee", "jahr", "jahre", "ano"]],
  ["data", 0.125, ["bit"]],
  ["data", 1, ["b", "byte", "octet"]],
  ["data", 1e3, ["kb", "ko", "kilobyte", "kilooctet"]],
  ["data", 1e6, ["mb", "mo", "megabyte", "megaoctet"]],
  ["data", 1e9, ["gb", "go", "gigabyte", "gigaoctet"]],
  ["data", 1e12, ["tb", "terabyte", "teraoctet"]],
  ["data", 1024, ["kib", "kibibyte"]],
  ["data", 1024 ** 2, ["mib", "mebibyte"]],
  ["data", 1024 ** 3, ["gib", "gibibyte"]],
  ["data", 1024 ** 4, ["tib", "tebibyte"]],
  ["speed", 1, ["m/s", "mps"]],
  ["speed", 1 / 3.6, ["km/h", "kmh", "kph", "kmph"]],
  ["speed", 0.44704, ["mph", "mi/h"]],
  ["speed", 0.514444, ["kn", "kt", "knot", "noeud"]],
  ["area", 1, ["m2", "m²", "square meter", "square metre", "metre carre", "sqm"]],
  ["area", 1e6, ["km2", "km²", "square kilometer", "square kilometre"]],
  ["area", 0.09290304, ["ft2", "ft²", "sq ft", "sqft", "square foot", "square feet"]],
  ["area", 10000, ["ha", "hectare"]],
  ["area", 4046.8564224, ["acre"]],
];

const UNITS = new Map<string, [Dim, number]>();
for (const [dim, f, names] of TABLE) for (const n of names) if (!UNITS.has(n)) UNITS.set(n, [dim, f]);

const TEMPS: Record<string, "c" | "f" | "k"> = {
  c: "c", "°c": "c", celsius: "c", centigrade: "c", degc: "c", "°": "c",
  f: "f", "°f": "f", fahrenheit: "f", degf: "f",
  k: "k", kelvin: "k",
};

function clean(unit: string): string {
  return unit
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^(?:degrees?|degres?|grad|grados?|derece)\s+/, "")
    .replace(/^°\s+/, "°")
    .replace(/\s+/g, " ")
    .trim();
}

type Resolved = { kind: "temp"; t: "c" | "f" | "k" } | { kind: "unit"; dim: Dim; f: number };

function resolve(raw: string): Resolved | null {
  const u = clean(raw);
  if (!u || u.length > 24) return null;
  if (Object.hasOwn(TEMPS, u)) return { kind: "temp", t: TEMPS[u] };
  const tries = [u, u.replace(/ /g, "")];
  if (u.length > 3 && u.endsWith("s")) tries.push(u.slice(0, -1));
  if (u.length > 4 && u.endsWith("es")) tries.push(u.slice(0, -2));
  for (const t of tries) {
    const hit = UNITS.get(t);
    if (hit) return { kind: "unit", dim: hit[0], f: hit[1] };
  }
  return null;
}

const toK = (v: number, t: string) => (t === "c" ? v + 273.15 : t === "f" ? (v - 32) * (5 / 9) + 273.15 : v);
const fromK = (k: number, t: string) => (t === "c" ? k - 273.15 : t === "f" ? (k - 273.15) * (9 / 5) + 32 : k);

export function convertValue(value: number, from: string, to: string): number | null {
  const a = resolve(from);
  const b = resolve(to);
  if (!a || !b) return null;
  if (a.kind === "temp" && b.kind === "temp") return fromK(toK(value, a.t), b.t);
  if (a.kind === "unit" && b.kind === "unit" && a.dim === b.dim) return (value * a.f) / b.f;
  return null;
}

function parseQuantity(text: string): number | null {
  const t = text.trim();
  if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ""));
  if (/^-?\d+(?:[.,]\d+)?$/.test(t)) return Number(t.replace(",", "."));
  const r = evaluate(t.replace(/(\d)\s*x\s*(?=\d)/g, "$1*"));
  if (!r || r.expression.includes("→")) return null;
  const n = Number(r.value);
  return Number.isFinite(n) ? n : null;
}

export interface Conversion {
  from: string;
  to: string;
  result: string;
}

const LEAD = /^(?:convert|convertir|convertis|conversion|umrechnen|rechne|convierte|convertir|cevir|çevir)\s+/i;
const QTY = /^(-?(?:\d[\d.,]*|\.\d+)(?:\s*[*/+\-x^]\s*(?:\d[\d.,]*|\.\d+))*)\s*(.+)$/i;
const CONNECTOR = /\s+(?:to|into|in|en|vers|nach|zu|in|a|em|para|as)\s+|\s*(?:->|→|=>|=)\s*/gi;

/** « <quantity> <unit> to <unit> » → conversion, or null. */
export function convertQuery(input: string): Conversion | null {
  const q = input.trim().replace(LEAD, "").replace(/\s*[?=]\s*$/, "");
  if (!q || q.length > 120) return null;
  const m = QTY.exec(q);
  if (!m) return null;
  const value = parseQuantity(m[1]);
  if (value === null) return null;
  const rest = m[2];
  CONNECTOR.lastIndex = 0;
  for (let c = CONNECTOR.exec(rest); c; c = CONNECTOR.exec(rest)) {
    const fromU = rest.slice(0, c.index).trim();
    const toU = rest.slice(c.index + c[0].length).trim();
    if (!fromU || !toU) continue;
    const out = convertValue(value, fromU, toU);
    if (out !== null && Number.isFinite(out)) {
      return { from: `${formatNumber(value)} ${fromU}`, to: toU, result: `${formatNumber(out)} ${toU}` };
    }
  }
  return null;
}
