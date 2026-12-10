// Starter automations for Settings › Halo › Automations. Pure data (no Tauri, no React) so
// scripts/check-rules.mjs can validate every template. `icon` is a lucide-react export name.

import type { Rule } from "../types";

export interface RuleTemplate {
  id: string;
  nameKey: string;
  descKey: string;
  icon: string;
  rule: Omit<Rule, "id">;
}

export const TEMPLATES: RuleTemplate[] = [
  {
    id: "focus",
    nameKey: "automations.tpl.focus.name",
    descKey: "automations.tpl.focus.desc",
    icon: "Code2",
    rule: {
      name: "Focus",
      enabled: true,
      match: "any",
      triggers: [
        { kind: "app", exe: "code.exe" },
        { kind: "app", exe: "devenv.exe" },
        { kind: "app", exe: "idea64.exe" },
      ],
      actions: [{ kind: "dnd", on: true }],
      revertOnExit: true,
      cooldownSec: 0,
      templateId: "focus",
    },
  },
  {
    id: "meeting",
    nameKey: "automations.tpl.meeting.name",
    descKey: "automations.tpl.meeting.desc",
    icon: "Video",
    rule: {
      name: "Meeting",
      enabled: true,
      match: "any",
      triggers: [{ kind: "mic" }, { kind: "calendar", minutesBefore: 2 }],
      actions: [
        { kind: "dnd", on: true },
        { kind: "volume", percent: 40 },
      ],
      revertOnExit: true,
      cooldownSec: 0,
      templateId: "meeting",
    },
  },
  {
    id: "gaming",
    nameKey: "automations.tpl.gaming.name",
    descKey: "automations.tpl.gaming.desc",
    icon: "Gamepad2",
    rule: {
      name: "Gaming",
      enabled: true,
      match: "any",
      triggers: [{ kind: "fullscreen" }],
      actions: [
        { kind: "dnd", on: true },
        { kind: "ecoMode", on: false },
      ],
      revertOnExit: true,
      cooldownSec: 0,
      templateId: "gaming",
    },
  },
  {
    id: "night",
    nameKey: "automations.tpl.night.name",
    descKey: "automations.tpl.night.desc",
    icon: "MoonStar",
    rule: {
      name: "Night",
      enabled: true,
      match: "any",
      triggers: [{ kind: "time", at: "22:00" }],
      actions: [
        { kind: "theme", theme: "obsidian" },
        { kind: "toast", text: "Wind down" },
      ],
      revertOnExit: false,
      cooldownSec: 0,
      templateId: "night",
    },
  },
  {
    id: "battery",
    nameKey: "automations.tpl.battery.name",
    descKey: "automations.tpl.battery.desc",
    icon: "BatteryLow",
    rule: {
      name: "Battery saver",
      enabled: true,
      match: "any",
      triggers: [{ kind: "battery", below: 20 }],
      actions: [{ kind: "ecoMode", on: true }],
      revertOnExit: true,
      cooldownSec: 300,
      templateId: "battery",
    },
  },
  {
    id: "homeWifi",
    nameKey: "automations.tpl.homeWifi.name",
    descKey: "automations.tpl.homeWifi.desc",
    icon: "Wifi",
    rule: {
      name: "Home Wi-Fi",
      enabled: false,
      match: "any",
      triggers: [{ kind: "network", name: "My Home Wi-Fi" }],
      actions: [{ kind: "launch", target: "Spotify" }],
      revertOnExit: false,
      cooldownSec: 3600,
      templateId: "homeWifi",
    },
  },
];

export function getTemplate(id: string | undefined): RuleTemplate | undefined {
  return id ? TEMPLATES.find((t) => t.id === id) : undefined;
}
