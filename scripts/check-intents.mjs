// Self-check for src/smart/search/{intents,frecency}.ts (Node strips the TypeScript types): node scripts/check-intents.mjs
import assert from "node:assert/strict";
import { parseIntents } from "../src/smart/search/intents.ts";
import { clearFrecency, frecencyBoost, frecencyScore, frecencySize, recordPick, setFrecencyStorage, FRECENCY_KEY } from "../src/smart/search/frecency.ts";

// Fixed local time: Wednesday 15 January 2025, 10:00.
const NOW = new Date(2025, 0, 15, 10, 0, 0, 0);
const at = (...a) => new Date(...a).getTime();
let n = 0;
const P = (q, lang = "en") => parseIntents(q, NOW, lang);
/** The intent of `kind` in the results of `q` (asserting it exists). */
const get = (q, kind, lang) => {
  const hit = P(q, lang).find((s) => s.intent.kind === kind);
  assert.ok(hit, `${JSON.stringify(q)} should give ${kind}; got ${JSON.stringify(P(q, lang))}`);
  return hit;
};
const top = (q, lang) => P(q, lang)[0];
const eq = (a, b, msg) => (n++, assert.deepEqual(a, b, msg));
const ok = (v, msg) => (n++, assert.ok(v, msg));
const none = (q, kind) => ok(!P(q).some((s) => s.intent.kind === kind), `${JSON.stringify(q)} should not give ${kind}: ${JSON.stringify(P(q))}`);

// --- calc
eq(get("12*7+3", "calc").intent, { kind: "calc", expression: "12*7+3", result: "87" });
eq(get("15% of 80", "calc").intent.result, "12");
eq(get("15 % de 80", "calc").intent.result, "12");
eq(get("sqrt 2", "calc").intent.result, "1.414213562");
eq(get("√16 + 1", "calc").intent.result, "5");
eq(get("what is 12*7", "calc").intent.result, "84");
eq(get("combien font 3 x 4", "calc").intent.result, "12");
eq(top("2^10").id, "calc");
none("2+", "calc");
none("2 +", "calc");
none("42", "calc");
none("7zip", "calc");

// --- convert
eq(get("5 km to miles", "convert").intent, { kind: "convert", from: "5 km", to: "miles", result: "3.106855961 miles" });
eq(get("100 f in c", "convert").intent.result, "37.77777778 c");
eq(get("100°F to °C", "convert").intent.result, "37.77777778 °C");
eq(get("3 cups in ml", "convert").intent.result, "709.7647095 ml");
eq(get("2gb to mb", "convert").intent.result, "2000 mb");
eq(get("1,5 kg en livres", "convert").intent.result, "3.306933933 livres");
eq(get("convert 10 inches to cm", "convert").intent.result, "25.4 cm");
eq(top("5 km to miles").id, "convert");
none("5 kg to km", "convert");
none("5 km to miles", "calc");

// --- timer
eq(get("timer 10 min", "timer").intent, { kind: "timer", seconds: 600 });
eq(get("25m timer", "timer").intent.seconds, 1500);
eq(get("minuteur 5 minutes", "timer").intent.seconds, 300);
eq(get("set a timer for 1h30", "timer").intent.seconds, 5400);
eq(get("timer 1 hour and 15 minutes", "timer").intent.seconds, 4500);
eq(get("minuteur une demi-heure", "timer").intent.seconds, 1800);
eq(get("timer 10 min for pasta", "timer").intent.label, "pasta");
eq(get("temporizador 90 segundos", "timer").intent.seconds, 90);
eq(top("set a timer for 1h30").id, "timer");
ok(get("10 min", "timer").score < 0.7, "a bare duration is a weak timer");
none("timer", "timer");

// --- reminder (absolute times computed from NOW)
let r = get("remind me at 5pm to call mom", "reminder");
eq(r.intent, { kind: "reminder", at: at(2025, 0, 15, 17, 0), text: "call mom" });
eq(r.id, "reminder");
eq(top("remind me at 5pm to call mom").id, "reminder");
eq(get("rappelle-moi dans 20 min de sortir le linge", "reminder").intent, { kind: "reminder", at: NOW.getTime() + 20 * 60_000, text: "sortir le linge" });
eq(get("remind me tomorrow at 9 to send the report", "reminder").intent, { kind: "reminder", at: at(2025, 0, 16, 9, 0), text: "send the report" });
eq(get("rappelle-moi demain à 17h30 d'appeler Maman", "reminder").intent, { kind: "reminder", at: at(2025, 0, 16, 17, 30), text: "appeler Maman" });
eq(get("remind me to stretch in 2 hours", "reminder").intent, { kind: "reminder", at: NOW.getTime() + 2 * 3_600_000, text: "stretch" });
// « at 9 » when it is already 10:00 means 21:00 today; « at 8am » means tomorrow morning.
eq(get("remind me to call mom at 9", "reminder").intent.at, at(2025, 0, 15, 21, 0));
eq(get("remind me at 8am to run", "reminder").intent.at, at(2025, 0, 16, 8, 0));
eq(get("rappelle-moi lundi à 8h de payer le loyer", "reminder").intent, { kind: "reminder", at: at(2025, 0, 20, 8, 0), text: "payer le loyer" });
eq(get("remind me tonight at 9 to water the plants", "reminder").intent.at, at(2025, 0, 15, 21, 0));
eq(get("remind me tomorrow to pay rent", "reminder").intent.at, at(2025, 0, 16, 9, 0));
eq(get("erinnere mich in 10 minuten an den Ofen", "reminder").intent.at, NOW.getTime() + 600_000);
eq(get("recuérdame mañana a las 7 llamar a Ana", "reminder").intent.at, at(2025, 0, 16, 7, 0));
eq(get("remind me at noon to eat", "reminder").intent.at, at(2025, 0, 15, 12, 0));
none("remind me", "reminder");
none("remind me to call mom", "reminder");

// --- open app
eq(get("open spotify", "openApp"), { id: "openApp:spotify", intent: { kind: "openApp", query: "spotify" }, score: 0.85 });
eq(get("launch code", "openApp").intent.query, "code");
eq(get("ouvre discord", "openApp").intent.query, "discord");
eq(get("lance le Bloc-notes", "openApp").intent.query, "Bloc-notes");
eq(get("öffne Firefox", "openApp").intent.query, "Firefox");
eq(get("spotify'ı aç", "openApp").intent.query, "spotify");
none("start a timer for 5 min", "openApp");

// --- weather
eq(get("weather", "weather").intent, { kind: "weather", day: "today" });
eq(get("weather tomorrow", "weather").intent.day, "tomorrow");
eq(get("météo demain", "weather").intent.day, "tomorrow");
eq(get("wetter morgen", "weather").intent.day, "tomorrow");
eq(get("what's the weather on friday", "weather").intent.day, "friday");
eq(top("météo demain").id, "weather");
ok(get("va-t-il pleuvoir demain", "weather").score < get("météo", "weather").score);

// --- settings deep links
eq(get("dark mode", "setting"), { id: "setting:appearance", intent: { kind: "setting", tab: "appearance", label: "Dark mode & theme" }, score: 0.86 });
eq(get("theme", "setting").intent.tab, "appearance");
eq(get("mode sombre", "setting", "fr").intent.label, "Mode sombre et thème");
eq(get("api key", "setting").intent.tab, "ai");
eq(get("ai key", "setting").intent.tab, "ai");
eq(get("openai", "setting").id, "setting:ai");
eq(get("automations", "setting").intent.tab, "haloAutomations");
eq(get("règles", "setting", "fr").intent.tab, "haloAutomations");
eq(get("rules", "setting").intent.tab, "haloAutomations");
eq(get("language", "setting").intent, { kind: "setting", tab: "general", label: "Language" });
eq(get("langue", "setting", "fr").intent.label, "Langue");
eq(get("auto hide", "setting").intent.tab, "general");
eq(get("turn on dark mode", "setting").intent.tab, "appearance");
ok(get("dark m", "setting").score < get("dark mode", "setting").score, "prefix match scores lower");

// --- web
eq(get("search for cats", "web").intent, { kind: "web", query: "cats" });
eq(get("google rust traits", "web").intent.query, "rust traits");
eq(get("? tauri v2", "web").intent.query, "tauri v2");
eq(get("cherche recette crêpes", "web").intent.query, "recette crêpes");
none("? tauri v2", "ask");

// --- ask
eq(get("why is the sky blue", "ask").intent, { kind: "ask", question: "why is the sky blue" });
eq(get("pourquoi le ciel est bleu", "ask").id, "ask");
eq(get("qu'est-ce que rust", "ask").id, "ask");
eq(get("comment faire une capture d'écran", "ask").id, "ask");
eq(get("best pizza dough recipe ever made", "ask").id, "ask");
eq(get("rust or go?", "ask").id, "ask");
ok(get("why is the sky blue", "ask").score < 0.7, "ask stays below specific intents");
ok(get("best pizza dough recipe ever made", "ask").score < get("why is the sky blue", "ask").score, "long statement < question");
ok(get("remind me at 5pm to call mom", "reminder").score > (P("remind me at 5pm to call mom").find((s) => s.id === "ask")?.score ?? 0));

// --- negative cases: plain names give nothing actionable
for (const q of ["spotify", "chrome", "discord", "steam", "7zip", "notepad++", "code"]) {
  const kinds = P(q).map((s) => s.intent.kind);
  ok(!kinds.includes("reminder") && !kinds.includes("timer") && !kinds.includes("calc"), `${q}: ${kinds}`);
}
eq(P(""), []);
eq(P("   "), []);

// --- ordering, score range, never throws (fuzz)
for (const q of ["remind me at 5pm to call mom", "what is 12*7", "set a timer for 1h30", "open dark mode settings"]) {
  const res = P(q);
  ok(res.every((s, i) => s.score >= 0 && s.score <= 1 && (i === 0 || res[i - 1].score >= s.score)), `sorted ${q}`);
  ok(new Set(res.map((s) => s.id)).size === res.length, `unique ids ${q}`);
}
const alphabet = "ab cz0123456789+-*/^().,%?!:hmsàéıüß'’\"\\[]{}$€√×÷@# remindtimer open météo dans";
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const t0 = performance.now();
for (let i = 0; i < 3000; i++) {
  let s = "";
  for (let j = 0, len = Math.floor(rnd() * 50); j < len; j++) s += alphabet[Math.floor(rnd() * alphabet.length)];
  const res = parseIntents(s, NOW, "fr");
  assert.ok(Array.isArray(res) && res.every((x) => x.score >= 0 && x.score <= 1 && typeof x.id === "string"), s);
}
for (const bad of [null, undefined, 42, {}, "(".repeat(500), "1".repeat(5000) + "h", "remind me " + "at 5 ".repeat(80)]) {
  assert.ok(Array.isArray(parseIntents(bad, NOW)));
  assert.ok(Array.isArray(parseIntents(bad, new Date(NaN), undefined)));
}
n++;
const perQuery = (performance.now() - t0) / 3000;
ok(perQuery < 1, `fast enough: ${perQuery.toFixed(3)} ms/query`);

// --- frecency (injected storage, fixed clock)
const mem = new Map();
const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
setFrecencyStorage(storage);
const T = NOW.getTime();
const D = 86_400_000;
eq(frecencyBoost("never"), 1);
eq(frecencyScore("never", T), 0);
recordPick("a", T - 1 * D);
eq(frecencyScore("a", T), 1);
recordPick("b", T - 10 * D);
eq(frecencyScore("b", T), 0.7);
recordPick("c", T - 20 * D);
eq(frecencyScore("c", T), 0.5);
recordPick("d", T - 60 * D);
eq(frecencyScore("d", T), 0.3);
recordPick("e", T - 200 * D);
eq(frecencyScore("e", T), 0.1);
ok(frecencyBoost("a", T) > frecencyBoost("b", T) && frecencyBoost("b", T) > frecencyBoost("e", T), "recent beats old");
// Frequency: three old-ish picks beat one fresh pick.
for (let i = 0; i < 3; i++) recordPick("f", T - 10 * D);
ok(frecencyScore("f", T) > frecencyScore("a", T), "frequent beats single recent");
// Decay: the same picks are worth less as time passes.
ok(frecencyScore("a", T + 30 * D) < frecencyScore("a", T), "decays with age");
eq(frecencyScore("a", T + 30 * D), 0.5);
// Only the last 10 picks count; boost caps at 2.
for (let i = 0; i < 25; i++) recordPick("g", T);
eq(frecencyScore("g", T), 10);
eq(frecencyBoost("g", T), 2);
eq(JSON.parse(mem.get(FRECENCY_KEY)).g.length, 10);
// Persistence: a fresh module state reads the same storage back.
setFrecencyStorage(storage);
eq(frecencyScore("b", T), 0.7);
// Corrupt storage never throws.
mem.set(FRECENCY_KEY, "{not json");
setFrecencyStorage(storage);
eq(frecencyBoost("b", T), 1);
recordPick("__proto__", T);
eq(frecencyScore("__proto__", T), 1);
// Prune to 300 ids, keeping the most recent.
clearFrecency();
for (let i = 0; i < 320; i++) recordPick(`id${i}`, T - (320 - i) * 1000);
eq(frecencySize(), 300);
eq(frecencyScore("id0", T), 0);
eq(frecencyScore("id319", T), 1);
// No storage at all (node without localStorage) still works in memory.
setFrecencyStorage(null);
recordPick("x", T);
eq(frecencyScore("x", T), 1);
setFrecencyStorage(undefined);
ok(frecencyBoost("whatever") >= 1);

console.log(`intents: ok (${n} assertions)`);
