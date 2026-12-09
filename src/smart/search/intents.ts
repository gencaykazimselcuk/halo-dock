// Natural-language intent parser for the search palette (pure, no IPC — node scripts/check-intents.mjs).
// One query → zero or more scored intents (calc, convert, timer, reminder, openApp, weather, setting,
// web, ask), sorted by confidence. English + French first, German / Spanish / Turkish keywords where cheap;
// keywords of every language are accepted whatever the UI language (`lang` only picks labels).
import { evaluate } from "../../lib/calc.ts";
import { findDuration } from "./duration.ts";
import { SETTING_LINKS } from "./settingsTable.ts";
import { B, E, cutSpans, fold, squash, type Span } from "./text.ts";
import type { ScoredIntent, SearchIntent } from "./types";
import { convertQuery } from "./units.ts";
import { WEEKDAY_EN, findDay, findWeekday, parseWhen } from "./when.ts";

interface Ctx {
  /** Trimmed query. */
  q: string;
  /** Lowercased query (same indices as `q` when `sameLen`). */
  low: string;
  sameLen: boolean;
  /** Folded query (no accents). */
  f: string;
  now: number;
  lang: string;
  found: ScoredIntent[];
}

const has = (ctx: Ctx, kind: SearchIntent["kind"]) => ctx.found.some((s) => s.intent.kind === kind);
/** Original-case slice when indices line up, else the lowercase slice. */
const orig = (ctx: Ctx, text: string) => (ctx.sameLen ? text : text.toLowerCase());

// ---------- calc / convert ----------

const CALC_LEAD = /^(?:=|what(?:'s| is)|how much is|calculate|calc|compute|solve|combien (?:font|fait|vaut)|calcule[rz]?|was ist|wie viel ist|rechne|cu[aá]nto es|calcula|hesapla)\s*/i;
const FN_SPACE = /\b(sqrt|abs|round|floor|ceil|sin|cos|tan|ln|log|exp)\s+(-?\d+(?:[.,]\d+)?|pi|e)\b/gi;

function calc(ctx: Ctx): ScoredIntent | null {
  let s = ctx.q.replace(CALC_LEAD, "").replace(/\s*[=?]\s*$/, "").trim();
  if (!s) return null;
  s = s
    .replace(/√\s*(\d+(?:[.,]\d+)?)/g, "sqrt($1)")
    .replace(/√\s*\(/g, "sqrt(")
    .replace(FN_SPACE, "$1($2)")
    .replace(/(\d)\s*[x×]\s*(?=\d)/g, "$1*");
  const r = evaluate(s);
  if (!r || r.expression.includes("→")) return null;
  return { id: "calc", intent: { kind: "calc", expression: r.expression, result: r.value }, score: 0.95 };
}

function convert(ctx: Ctx): ScoredIntent | null {
  const c = convertQuery(ctx.q);
  return c ? { id: "convert", intent: { kind: "convert", ...c }, score: 0.96 } : null;
}

// ---------- timer ----------

const TIMER_WORD = new RegExp(
  `${B}(?:timer|countdown|minuteur|minuterie|compte [àa] rebours|temporizador|cuenta atr[aá]s|zamanlay[ıi]c[ıi]|geri say[ıi]m|kurzzeitwecker|wecker|chrono)${E}`,
  "iu",
);
const TIMER_FILLER = new Set(
  "set start a an the for of me please mets met lance lancer un une de pour le la les stelle starte einen eine ein fur für auf pon pone poner un una de por para kur bir icin için".split(" "),
);

function timer(ctx: Ctx): ScoredIntent | null {
  const word = TIMER_WORD.exec(ctx.low);
  const dur = findDuration(ctx.low);
  if (!dur || dur.seconds > 7 * 86400) return null;
  if (!word) {
    // A bare duration (« 10 min », « 1h30 ») is probably a timer.
    if (squash(ctx.low.slice(0, dur.start) + ctx.low.slice(dur.end)) !== "") return null;
    return { id: "timer", intent: { kind: "timer", seconds: dur.seconds }, score: 0.5 };
  }
  const spans: Span[] = [dur, { start: word.index, end: word.index + word[0].length }];
  const rest = squash(cutSpans(orig(ctx, ctx.q), spans))
    .split(" ")
    .filter((w) => w && !TIMER_FILLER.has(w.toLowerCase()))
    .join(" ")
    .replace(/^[,:;.\-–]+|[,:;.!?\-–]+$/g, "")
    .trim();
  const intent: SearchIntent = rest ? { kind: "timer", seconds: dur.seconds, label: rest } : { kind: "timer", seconds: dur.seconds };
  return { id: "timer", intent, score: 0.95 };
}

// ---------- reminder ----------

const REMIND_LEAD = new RegExp(
  `^(?:please\\s+)?(?:remind me|remind us|reminder|remind|set a reminder|rappelle[- ]?moi|rappelle[- ]?nous|rappelez[- ]?moi|fais[- ]moi penser|rappel|erinnere mich|erinner mich|erinnerung|recu[eé]rdame|recordatorio|recu[eé]rdamelo|bana hat[ıi]rlat|hat[ıi]rlat(?:ıcı|ici)?)${E}[\\s,:]*`,
  "iu",
);
const REMIND_TAIL = new RegExp(`\\s*(?:bana\\s+)?hat[ıi]rlat${E}\\.?$`, "iu");
const TEXT_LEAD = /^(?:to|that|about|of|de|d['’]|du|des|que|qu['’]|pour|an|dass|zu|para|sobre|ki)(?:\s+|(?<=['’]))/i;

function reminder(ctx: Ctx): ScoredIntent | null {
  let body = ctx.low;
  let offset = 0;
  const lead = REMIND_LEAD.exec(body);
  const tail = lead ? null : REMIND_TAIL.exec(body);
  if (!lead && !tail) return null;
  if (lead) {
    offset = lead[0].length;
    body = body.slice(offset);
  } else if (tail) body = body.slice(0, tail.index);
  const when = parseWhen(body, ctx.now);
  if (!when) return null;
  const src = orig(ctx, ctx.q).slice(offset, offset + body.length);
  let text = squash(cutSpans(src, when.spans)).replace(/[,;]+/g, " ");
  text = squash(text);
  for (let i = 0; i < 3; i++) text = text.replace(TEXT_LEAD, "").trim();
  text = text.replace(/\s+(?:to|de|à|at|um|a|en|in|dans)$/i, "").replace(/^[,:;.\-–]+|[,:;.!\-–]+$/g, "").trim();
  return { id: "reminder", intent: { kind: "reminder", at: when.at, text }, score: text ? 0.97 : 0.75 };
}

// ---------- open app ----------

const OPEN_LEAD = /^(?:open|launch|start|run|ouvre|ouvrir|ouvrez|lance|lancer|lancez|d[ée]marre|d[ée]marrer|[öo]ffne|[öo]ffnen|starte|starten|abre|abrir|inicia|iniciar|ejecuta|ejecutar)\s+(.+)$/iu;
const OPEN_TAIL = /^(.+?)(?:['’]?(?:y?[ıiuü]|n?[ıiuü]))?\s+a[çc](?:ar m[ıi]s[ıi]n)?$/iu;

function openApp(ctx: Ctx): ScoredIntent | null {
  if (has(ctx, "timer") || has(ctx, "reminder") || has(ctx, "web")) return null;
  const m = OPEN_LEAD.exec(ctx.q) ?? OPEN_TAIL.exec(ctx.q);
  if (!m) return null;
  const query = m[1].replace(/^(?:the|le|la|l['’]|das|die|der|el|la)\s+/i, "").replace(/\s+(?:app|application|appli|programm|programa|uygulamas[ıi])$/i, "").trim();
  if (!query || query.length > 60) return null;
  return { id: `openApp:${fold(query)}`, intent: { kind: "openApp", query }, score: 0.85 };
}

// ---------- weather ----------

const WEATHER_WORDS = /(?<![\p{L}])(?:weather|forecast|meteo|previsions?|temps qu'il fait|quel temps|wetter|wettervorhersage|clima|pronostico|el tiempo|hava durumu|hava)(?![\p{L}])/u;
const RAIN_WORDS = /(?<![\p{L}])(?:rain|raining|umbrella|snow|pluie|pleuvoir|pleut|parapluie|neige|regen|regnet|schnee|lluvia|llover|llueve|nieve|yagmur|kar yag)(?![\p{L}])/u;
const WEATHER_FILLER = new Set(
  "what what's whats is the a for in today tomorrow how it will be like quel quelle temps fait il la le de pour aujourd'hui demain wie wird das ist morgen heute que hace el tiempo hoy manana nasil yarin bugun ne olacak forecast weather meteo wetter clima hava durumu previsions prevision on this next le am el".split(" "),
);

function weather(ctx: Ctx): ScoredIntent | null {
  const strong = WEATHER_WORDS.test(ctx.f);
  const rain = !strong && RAIN_WORDS.test(ctx.f);
  if (!strong && !rain) return null;
  const d = findDay(ctx.f);
  const wd = d ? null : findWeekday(ctx.low);
  const day = d ? (d.offset === 0 ? "today" : d.offset === 1 ? "tomorrow" : "in2days") : wd ? WEEKDAY_EN[wd.day] : "today";
  const words = ctx.f.replace(/[?!.,]/g, " ").split(/\s+/).filter(Boolean);
  const pure = words.every((w) => WEATHER_FILLER.has(w) || WEEKDAY_EN.includes(w) || /^(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/.test(w));
  const score = rain ? 0.6 : pure ? 0.9 : 0.72;
  return { id: "weather", intent: { kind: "weather", day: day === "in2days" ? WEEKDAY_EN[(new Date(ctx.now).getDay() + 2) % 7] : day }, score };
}

// ---------- settings ----------

const SETTING_LEAD = /^(?:open |go to |show |change |set |enable |disable |turn on |turn off |toggle |activer |desactiver |ouvrir |ouvre |changer |activer le |aktiviere |cambiar |activar )?(?:the |le |la |les |l')?(.*?)(?: settings?| parametres?| reglages?| einstellungen| ajustes| ayarlar[ıi]?| options?)?$/;

const LINKS = SETTING_LINKS.map((l) => ({ ...l, phrases: l.phrases.map((p) => p.replace(/-/g, " ")) }));

function settings(ctx: Ctx): ScoredIntent[] {
  const f = ctx.f.replace(/[?!.]+$/g, "").replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
  const core = (SETTING_LEAD.exec(f)?.[1] ?? f).trim();
  if (core.length < 2) return [];
  const best = new Map<string, ScoredIntent>();
  const lang2 = (ctx.lang || "en").slice(0, 2).toLowerCase();
  const padded = ` ${f} `;
  for (const link of LINKS) {
    let score = 0;
    for (const p of link.phrases) {
      let s = 0;
      if (core === p || f === p) s = 0.86;
      else if (padded.includes(` ${p} `)) s = 0.74;
      else if (core.length >= 4 && p.startsWith(core)) s = 0.5 + Math.min(0.2, core.length / 50);
      score = Math.max(score, s);
    }
    if (!score) continue;
    const id = `setting:${link.tab}`;
    const prev = best.get(id);
    if (!prev || prev.score < score) {
      best.set(id, { id, intent: { kind: "setting", tab: link.tab, label: link.label[lang2] ?? link.label.en }, score });
    }
  }
  return [...best.values()];
}

// ---------- web ----------

const WEB_LEAD = /^(?:search the web for|search for|search|web search|google|bing|ddg|duckduckgo|look up|lookup|web|cherche sur (?:le web|internet|google)|cherche(?:r)?|recherche(?:r)? sur (?:le web|internet)|recherche(?:r)?|suche nach|suche im web nach|such|suche|google nach|busca(?:r)? en (?:la web|internet|google)|busca(?:r)?|ara[şs]t[ıi]r|internette ara|ara)\s*[:]?\s+(.+)$/iu;
const WEB_TAIL = /^(.+?)\s+(?:googla|google'da ara|ara)$/iu;

function web(ctx: Ctx): ScoredIntent | null {
  const qm = /^\?\s*(.+)$/.exec(ctx.q);
  const m = qm ?? WEB_LEAD.exec(ctx.q) ?? WEB_TAIL.exec(ctx.q);
  if (!m) return null;
  const query = m[1].trim();
  return query ? { id: "web", intent: { kind: "web", query }, score: 0.9 } : null;
}

// ---------- ask ----------

const QUESTION_LEAD = new RegExp(
  `^(?:who|whom|whose|what|what's|whats|why|how|when|where|which|can|could|should|would|will|is|are|do|does|did|explain|tell me|describe|summarize|summarise|translate|write|define|pourquoi|comment|qu['’]est|qu['’]est-ce|quoi|quel|quelle|quels|quelles|qui|quand|o[uù]|combien|est-ce|peux-tu|pouvez-vous|explique|expliquez|traduis|r[ée]sume|[ée]cris|warum|wieso|weshalb|wie|was|wer|wann|wo|welche|welcher|kannst|erkl[äa]re|[üu]bersetze|por qu[eé]|porqu[eé]|c[oó]mo|qu[eé]|qui[eé]n|cu[aá]ndo|d[oó]nde|cu[aá]l|puedes|explica|traduce|neden|nas[ıi]l|ne zaman|nerede|kim|hangi|a[çc][ıi]kla|¿)${E}`,
  "iu",
);

function ask(ctx: Ctx): ScoredIntent | null {
  const q = ctx.q;
  if (q.startsWith("?")) return null;
  const words = q.split(/\s+/).filter(Boolean);
  const question = q.endsWith("?") || q.startsWith("¿") || (words.length >= 2 && QUESTION_LEAD.test(ctx.low));
  if (!question && words.length < 5) return null;
  // Lower when something more specific already understood the query.
  const strong = ctx.found.some((s) => s.score >= 0.85 && s.intent.kind !== "web");
  const base = question ? 0.55 : 0.35;
  return { id: "ask", intent: { kind: "ask", question: q }, score: strong ? base - 0.15 : base };
}

// ---------- entry point ----------

type Parser = (ctx: Ctx) => ScoredIntent | ScoredIntent[] | null;
const PARSERS: Parser[] = [convert, calc, timer, reminder, web, weather, settings, openApp, ask];

export function parseIntents(query: string, now: Date = new Date(), lang = "en"): ScoredIntent[] {
  if (typeof query !== "string") return [];
  const q = query.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 300);
  if (!q) return [];
  const t = now instanceof Date ? now.getTime() : Number(now);
  const low = q.toLowerCase();
  const ctx: Ctx = {
    q,
    low,
    sameLen: low.length === q.length,
    f: fold(q),
    now: Number.isFinite(t) ? t : Date.now(),
    lang: typeof lang === "string" ? lang : "en",
    found: [],
  };
  for (const p of PARSERS) {
    try {
      const r = p(ctx);
      for (const s of Array.isArray(r) ? r : r ? [r] : []) {
        const i = ctx.found.findIndex((x) => x.id === s.id);
        if (i < 0) ctx.found.push(s);
        else if (ctx.found[i].score < s.score) ctx.found[i] = s;
      }
    } catch {
      /* a parser must never break the palette */
    }
  }
  return ctx.found
    .map((s) => ({ ...s, score: Math.round(Math.max(0, Math.min(1, s.score)) * 100) / 100 }))
    .sort((a, b) => b.score - a.score);
}
