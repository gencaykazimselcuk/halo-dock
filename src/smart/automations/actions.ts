// Action runners for context automations (H-08). Everything goes through existing IPC:
// settings via patchSettings (dnd / theme / ecoMode), audio_set_volume / audio_set_mute, launch_app,
// open_target (http/https only), the toast:push path shared with AutomationEngine, and the assistant bridge.

import { bus } from "../../engine/EventBus";
import { getHub } from "../../engine/DataHub";
import { THEMES } from "../../engine/ThemeEngine";
import { patchSettings } from "../../lib/hooks";
import { errorMessage, ipc } from "../../lib/ipc";
import { getLang } from "../../i18n";
import { automationsEngineStrings } from "../../i18n/smart/automationsEngine";
import { runAssistantPrompt } from "../assistantBridge";
import type { Action, Rule } from "../types";
import type { ThemeId, ToastSpec } from "../../types/halo";

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Settings an action can change and an exit can restore. */
export type SettingKey = "dnd" | "theme" | "volume" | "mute" | "ecoMode";
export type SettingValue = boolean | string | number;

type EngineKey = keyof (typeof automationsEngineStrings)["en"];

/** Engine-local lookup so the French dictionary is used even though smart dicts merge English-only. */
export function tr(key: EngineKey, params: Record<string, string | number> = {}): string {
  const dicts = automationsEngineStrings as Record<string, Record<string, string> | undefined>;
  const template = dicts[getLang()]?.[key] ?? automationsEngineStrings.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

const onOff = (on: boolean) => tr(on ? "automationsEngine.on" : "automationsEngine.off");

/** The setting an action writes (revertible), or null for fire-and-forget actions. */
export function settingOf(action: Action): SettingKey | null {
  switch (action.kind) {
    case "dnd":
    case "theme":
    case "volume":
    case "mute":
    case "ecoMode":
      return action.kind;
    default:
      return null;
  }
}

/** The value a revertible action applies. */
export function valueOf(action: Action): SettingValue | null {
  switch (action.kind) {
    case "dnd":
    case "mute":
    case "ecoMode":
      return action.on;
    case "theme":
      return action.theme;
    case "volume":
      return clampPercent(action.percent);
    default:
      return null;
  }
}

function clampPercent(n: number): number {
  return Math.round(Math.min(100, Math.max(0, Number(n) || 0)));
}

export function describeSetting(key: SettingKey, value: SettingValue): string {
  switch (key) {
    case "dnd":
      return tr("automationsEngine.dnd", { state: onOff(Boolean(value)) });
    case "ecoMode":
      return tr("automationsEngine.ecoMode", { state: onOff(Boolean(value)) });
    case "theme":
      return tr("automationsEngine.theme", { theme: String(value) });
    case "volume":
      return tr("automationsEngine.volume", { percent: Number(value) });
    case "mute":
      return tr("automationsEngine.mute", { state: tr(value ? "automationsEngine.muted" : "automationsEngine.unmuted") });
  }
}

export function settingName(key: SettingKey): string {
  return tr(`automationsEngine.setting.${key}`);
}

async function currentSettings() {
  return getHub().settings ?? (await ipc.getSettings());
}

/** Read the current value of a setting (the snapshot taken before an action applies). */
export async function readSetting(key: SettingKey): Promise<SettingValue> {
  switch (key) {
    case "dnd":
      return (await currentSettings()).doNotDisturb;
    case "theme":
      return (await currentSettings()).theme;
    case "ecoMode":
      return (await currentSettings()).ecoMode;
    case "volume":
      return (await ipc.audioState()).volume;
    case "mute":
      return (await ipc.audioState()).muted;
  }
}

export async function writeSetting(key: SettingKey, value: SettingValue): Promise<void> {
  switch (key) {
    case "dnd":
      await patchSettings((s) => ({ ...s, doNotDisturb: Boolean(value) }));
      return;
    case "ecoMode":
      await patchSettings((s) => ({ ...s, ecoMode: Boolean(value) }));
      return;
    case "theme": {
      const theme = String(value);
      if (!Object.hasOwn(THEMES, theme)) throw new Error(`unknown theme "${theme}"`);
      await patchSettings((s) => ({ ...s, theme: theme as ThemeId }));
      return;
    }
    case "volume":
      await ipc.audioSetVolume(clampPercent(Number(value)));
      return;
    case "mute":
      await ipc.audioSetMute(Boolean(value));
      return;
  }
}

/** Show a Halo toast the same way AutomationEngine does (bus + toast window; muted by DND). */
export function pushRuleToast(rule: Rule, text: string): void {
  const spec: ToastSpec = {
    id: `rule-${rule.id}-${Date.now()}`,
    title: tr("automationsEngine.ruleToast", { name: rule.name }),
    subtitle: text,
    durationMs: 10_000,
  };
  bus.emit("toast:show", spec);
  if (getHub().settings?.doNotDisturb) return;
  void ipc.pushToast(spec).catch((err) => console.warn("[halo] rule toast failed", err));
}

export function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function truncate(text: string, max = 280): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function fail(what: string, err: unknown): ActionResult {
  return { ok: false, message: tr("automationsEngine.failed", { what, error: errorMessage(err) }) };
}

/**
 * Run one action. Revertible actions write their setting directly (the engine snapshots the previous
 * value first); the rest are fire-and-forget. Never throws.
 */
export async function runAction(action: Action, rule: Rule): Promise<ActionResult> {
  const key = settingOf(action);
  if (key) {
    const value = valueOf(action)!;
    const label = describeSetting(key, value);
    try {
      await writeSetting(key, value);
      return { ok: true, message: label };
    } catch (err) {
      return fail(label, err);
    }
  }
  switch (action.kind) {
    case "launch": {
      const label = tr("automationsEngine.launch", { target: action.target });
      try {
        await ipc.launchApp(action.target);
        return { ok: true, message: label };
      } catch (err) {
        return fail(label, err);
      }
    }
    case "openUrl": {
      if (!isHttpUrl(action.url)) return { ok: false, message: tr("automationsEngine.badUrl", { url: action.url }) };
      const url = new URL(action.url.trim()).toString();
      const label = tr("automationsEngine.openUrl", { url });
      try {
        await ipc.openTarget(url);
        return { ok: true, message: label };
      } catch (err) {
        return fail(label, err);
      }
    }
    case "toast":
      pushRuleToast(rule, action.text);
      return { ok: true, message: tr("automationsEngine.toast") };
    case "assistant": {
      const label = tr("automationsEngine.assistant");
      try {
        const answer = truncate(await runAssistantPrompt(action.prompt));
        if (answer) pushRuleToast(rule, answer);
        return { ok: true, message: label };
      } catch (err) {
        return fail(label, err);
      }
    }
    default:
      return { ok: false, message: tr("automationsEngine.unknown") };
  }
}
