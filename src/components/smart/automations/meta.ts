// Icons and tints for templates, trigger kinds and action kinds.

import {
  AppWindow,
  BatteryLow,
  BellOff,
  Bot,
  CalendarClock,
  Clock,
  Code2,
  Gamepad2,
  Globe,
  Leaf,
  Maximize2,
  MessageSquare,
  Mic,
  MoonStar,
  Palette,
  Rocket,
  Timer,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { Action, Trigger } from "../../../smart/types";

/** Template `icon` names (src/smart/automations/templates.ts) → components; unknown names fall back. */
const TEMPLATE_ICONS: Record<string, LucideIcon> = { Code2, Video, Gamepad2, MoonStar, BatteryLow, Wifi };
export const templateIcon = (name: string): LucideIcon => TEMPLATE_ICONS[name] ?? Workflow;

/** OKLCH hues so each template card has its own colour. */
export const TEMPLATE_HUES: Record<string, number> = { focus: 250, meeting: 300, gaming: 20, night: 275, battery: 140, homeWifi: 200 };

export const TRIGGER_META: Record<Trigger["kind"], { icon: LucideIcon; hue: number }> = {
  app: { icon: AppWindow, hue: 250 },
  time: { icon: Clock, hue: 70 },
  calendar: { icon: CalendarClock, hue: 300 },
  battery: { icon: BatteryLow, hue: 140 },
  network: { icon: Wifi, hue: 200 },
  idle: { icon: Timer, hue: 40 },
  fullscreen: { icon: Maximize2, hue: 20 },
  mic: { icon: Mic, hue: 340 },
};

export const ACTION_META: Record<Action["kind"], { icon: LucideIcon; hue: number }> = {
  dnd: { icon: BellOff, hue: 290 },
  theme: { icon: Palette, hue: 330 },
  volume: { icon: Volume2, hue: 220 },
  mute: { icon: VolumeX, hue: 10 },
  launch: { icon: Rocket, hue: 30 },
  openUrl: { icon: Globe, hue: 200 },
  toast: { icon: MessageSquare, hue: 80 },
  assistant: { icon: Bot, hue: 265 },
  ecoMode: { icon: Leaf, hue: 150 },
};
