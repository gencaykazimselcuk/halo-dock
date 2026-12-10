// Readable one-line summary of a rule ("When VS Code is in front → Do not disturb on, revert after").
// Pure: the translator is injected so scripts/check-rules.mjs can run it with the English dictionary.

import type { Action, Rule, Trigger } from "../types";

export type SummaryT = (key: string, params?: Record<string, string | number>) => string;

/** Friendly names for common executables; anything else shows its file name without ".exe". */
const KNOWN_APPS: Record<string, string> = {
  "code.exe": "VS Code",
  "devenv.exe": "Visual Studio",
  "idea64.exe": "IntelliJ IDEA",
  "pycharm64.exe": "PyCharm",
  "photoshop.exe": "Photoshop",
  "illustrator.exe": "Illustrator",
  "afterfx.exe": "After Effects",
  "premiere pro.exe": "Premiere Pro",
  "figma.exe": "Figma",
  "blender.exe": "Blender",
  "chrome.exe": "Chrome",
  "msedge.exe": "Edge",
  "firefox.exe": "Firefox",
  "teams.exe": "Teams",
  "ms-teams.exe": "Teams",
  "zoom.exe": "Zoom",
  "slack.exe": "Slack",
  "discord.exe": "Discord",
  "spotify.exe": "Spotify",
  "obs64.exe": "OBS",
  "winword.exe": "Word",
  "excel.exe": "Excel",
  "powerpnt.exe": "PowerPoint",
  "outlook.exe": "Outlook",
  "notion.exe": "Notion",
  "obsidian.exe": "Obsidian",
  "steam.exe": "Steam",
};

export function appLabel(exe: string): string {
  const key = exe.trim().toLowerCase();
  if (KNOWN_APPS[key]) return KNOWN_APPS[key];
  const bare = exe.trim().replace(/\.exe$/i, "");
  return bare ? bare.charAt(0).toUpperCase() + bare.slice(1) : exe;
}

function list(items: string[], t: SummaryT, joiner: "or" | "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return t("automations.sum.list", { items: items.slice(0, -1).join(", "), last: items[items.length - 1], joiner: t(`automations.sum.${joiner}`) });
}

const WEEKDAYS = [1, 2, 3, 4, 5];

export function daysLabel(days: number[] | undefined, t: SummaryT): string {
  const set = [...new Set(days ?? [])].sort((a, b) => a - b);
  if (set.length === 0 || set.length === 7) return t("automations.sum.everyDay");
  if (set.length === 5 && WEEKDAYS.every((d) => set.includes(d))) return t("automations.sum.weekdays");
  if (set.length === 2 && set[0] === 0 && set[1] === 6) return t("automations.sum.weekends");
  // Monday first, Sunday last, like a Windows calendar.
  const ordered = [...set.filter((d) => d !== 0), ...set.filter((d) => d === 0)];
  return t("automations.sum.onDays", { days: ordered.map((d) => t(`automations.day.${d}`)).join(", ") });
}

export function triggerPhrase(tr: Trigger, t: SummaryT): string {
  switch (tr.kind) {
    case "app": return t("automations.sum.app", { app: appLabel(tr.exe) });
    case "time": return t("automations.sum.time", { at: tr.at, days: daysLabel(tr.days, t) });
    case "calendar":
      return tr.match ? t("automations.sum.calendarMatch", { n: tr.minutesBefore, match: tr.match }) : t("automations.sum.calendar", { n: tr.minutesBefore });
    case "battery": return t("automations.sum.battery", { n: tr.below });
    case "network": return t("automations.sum.network", { name: tr.name });
    case "idle": return t("automations.sum.idle", { n: tr.minutes });
    case "fullscreen": return t("automations.sum.fullscreen");
    case "mic": return t("automations.sum.mic");
  }
}

/** "C:\\…\\Spotify.lnk" → "Spotify", "shell:AppsFolder\\…!App" → "App", "Spotify" → "Spotify". */
export function launchLabel(target: string): string {
  const last = target.trim().split(/[\\/!]/).pop() || target.trim();
  return appLabel(last.replace(/\.(lnk|url)$/i, ""));
}

const clip = (s: string, n = 32) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

export function actionPhrase(a: Action, t: SummaryT): string {
  const onOff = (on: boolean) => t(on ? "automations.sum.on" : "automations.sum.off");
  switch (a.kind) {
    case "dnd": return t("automations.sum.dnd", { state: onOff(a.on) });
    case "mute": return t(a.on ? "automations.sum.mute" : "automations.sum.unmute");
    case "ecoMode": return t("automations.sum.eco", { state: onOff(a.on) });
    case "theme": return t("automations.sum.theme", { theme: t(`theme.${a.theme}.name`) });
    case "volume": return t("automations.sum.volume", { n: a.percent });
    case "launch": return t("automations.sum.launch", { target: clip(launchLabel(a.target)) });
    case "openUrl": return t("automations.sum.openUrl", { host: hostOf(a.url) });
    case "toast": return t("automations.sum.toast", { text: clip(a.text) });
    case "assistant": return t("automations.sum.assistant", { prompt: clip(a.prompt) });
  }
}

const capitalize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Trigger side of the sentence; several foreground-app triggers in an "any" rule read as one list. */
export function whenPhrase(rule: Pick<Rule, "match" | "triggers">, t: SummaryT): string {
  const joiner = rule.match === "all" ? "and" : "or";
  const apps = rule.match === "any" ? rule.triggers.filter((x): x is Extract<Trigger, { kind: "app" }> => x.kind === "app") : [];
  const parts: string[] = [];
  if (apps.length > 1) parts.push(t("automations.sum.app", { app: list(apps.map((a) => appLabel(a.exe)), t, "or") }));
  for (const tr of rule.triggers) if (!(apps.length > 1 && tr.kind === "app")) parts.push(triggerPhrase(tr, t));
  return list(parts, t, joiner);
}

export function summarizeRule(rule: Pick<Rule, "match" | "triggers" | "actions" | "revertOnExit">, t: SummaryT): string {
  if (rule.triggers.length === 0 || rule.actions.length === 0) return t("automations.sum.incomplete");
  const then = capitalize(rule.actions.map((a) => actionPhrase(a, t)).join(", "));
  const sentence = t("automations.sum.sentence", { when: whenPhrase(rule, t), then });
  return rule.revertOnExit ? `${sentence}${t("automations.sum.revert")}` : sentence;
}
