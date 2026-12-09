// Shared Halo smart-feature types. Rules live in the smart store: ns "rules" as `{ rules: Rule[] }`,
// the run log in ns "rules.log" as `{ runs: RuleRun[] }` (capped at 200 entries).

export interface ContextState {
  foregroundExe: string | null;
  foregroundTitle: string | null;
  isFullscreen: boolean;
  idleSeconds: number;
  onBattery: boolean;
  batteryPercent: number | null;
  networkName: string | null;
  micInUse: boolean;
  /** Unix epoch milliseconds. */
  updatedAt: number;
}

export type Trigger =
  | { kind: "app"; exe: string }
  | { kind: "time"; at: string; days?: number[] }
  | { kind: "calendar"; minutesBefore: number; match?: string }
  | { kind: "battery"; below: number }
  | { kind: "network"; name: string }
  | { kind: "idle"; minutes: number }
  | { kind: "fullscreen" }
  | { kind: "mic" };

export type Action =
  | { kind: "dnd"; on: boolean }
  | { kind: "theme"; theme: string }
  | { kind: "volume"; percent: number }
  | { kind: "mute"; on: boolean }
  | { kind: "launch"; target: string }
  | { kind: "openUrl"; url: string }
  | { kind: "toast"; text: string }
  | { kind: "assistant"; prompt: string }
  | { kind: "ecoMode"; on: boolean };

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  match: "any" | "all";
  triggers: Trigger[];
  actions: Action[];
  revertOnExit: boolean;
  cooldownSec: number;
  templateId?: string;
}

export interface RuleRun {
  ruleId: string;
  at: number;
  phase: "enter" | "exit";
  ok: boolean;
  message?: string;
}
