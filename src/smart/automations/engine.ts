// Context automations engine (H-08). Runs in the dock window, started from src/smart/boot.ts.
//
// Inputs: context:changed (src/smart/context.ts), a 30 s clock tick (time triggers, calendar windows,
// idle), DataHub calendar ticks. Rules come from smart ns "rules" ({rules: Rule[]}, reloaded on
// smart:changed); every enter / exit is logged to ns "rules.log" ({runs: RuleRun[]}, newest last, cap 200).
//
// Semantics (see evaluate.ts):
// - inactive → active: run the actions ("enter"), at most once per cooldownSec.
// - active → inactive with revertOnExit: restore the settings the actions changed ("exit"); launch /
//   openUrl / toast / assistant only ever run on enter.
// - a "time" match is a one-shot: enter once per matching minute, no exit, nothing to revert.
// - overlapping rules on one setting: last entered wins; exits restore in stack order (evaluate.ts).
//
// Lucent's built-in alerts (src/engine/AutomationEngine.ts) are separate and keep running.

import { listen } from "@tauri-apps/api/event";
import { bus } from "../../engine/EventBus";
import { upcomingEvents } from "../../engine/DataHub";
import { getContext, onContext } from "../context";
import { getSmart, setSmart } from "../store";
import type { ContextState, Rule, RuleRun } from "../types";
import { EMPTY_CONTEXT, cooldownOk, minuteKey, ruleState, stackRemove, type StackEntry } from "./evaluate";
import { errorMessage } from "../../lib/ipc";
import { describeSetting, readSetting, runAction, settingName, settingOf, tr, writeSetting, type ActionResult, type SettingKey, type SettingValue } from "./actions";

export const RULES_NS = "rules";
export const RULES_LOG_NS = "rules.log";
export const RULES_LOG_CAP = 200;
const TICK_MS = 30_000;

function sanitizeRules(value: unknown): Rule[] {
  const list = (value as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (r): r is Rule =>
      !!r && typeof r === "object" && typeof (r as Rule).id === "string" && Array.isArray((r as Rule).triggers) && Array.isArray((r as Rule).actions),
  );
}

function summarize(results: ActionResult[]): { ok: boolean; message: string } {
  if (results.length === 0) return { ok: true, message: tr("automationsEngine.noActions") };
  return { ok: results.every((r) => r.ok), message: results.map((r) => r.message).join(" · ") };
}

class RuleEngineImpl {
  private rules: Rule[] = [];
  private ctx: ContextState = EMPTY_CONTEXT;
  private active = new Set<string>();
  private lastEnter = new Map<string, number>();
  private firedMinute = new Map<string, string>();
  private stacks: Record<SettingKey, StackEntry<SettingValue>[]> = { dnd: [], theme: [], volume: [], mute: [], ecoMode: [] };
  private queue: Promise<void> = Promise.resolve();
  private scheduled = false;
  private logQueue: Promise<void> = Promise.resolve();
  private running = false;

  start(): () => void {
    if (this.running) return () => {};
    this.running = true;
    let alive = true;
    const offs: Array<() => void> = [];
    const later = (p: Promise<() => void>) => {
      void p.then((off) => (alive ? offs.push(off) : off())).catch((err) => console.warn("[halo] rules listener failed", err));
    };

    void this.reloadRules().then(() => this.schedule());
    void getContext()
      .then((c) => {
        if (c) this.ctx = c;
        this.schedule();
      })
      .catch(() => {
        /* context backend not ready: time / calendar triggers still work on EMPTY_CONTEXT */
      });
    later(
      onContext((c) => {
        this.ctx = c;
        this.schedule();
      }),
    );
    later(
      listen<{ ns: string }>("smart:changed", (e) => {
        if (e.payload?.ns === RULES_NS) void this.reloadRules().then(() => this.schedule());
      }),
    );
    offs.push(bus.on("calendar:tick", () => this.schedule()));
    const timer = window.setInterval(() => this.schedule(), TICK_MS);

    return () => {
      alive = false;
      this.running = false;
      window.clearInterval(timer);
      offs.forEach((off) => off());
    };
  }

  /** Ids of rules currently active (for the automations UI). */
  activeRuleIds(): string[] {
    return [...this.active];
  }

  private async reloadRules(): Promise<void> {
    try {
      this.rules = sanitizeRules(await getSmart<unknown>(RULES_NS, { rules: [] }));
    } catch (err) {
      console.warn("[halo] could not load rules", err);
    }
  }

  /** Coalesced, serialized evaluation: setting writes never interleave between rules. */
  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    this.queue = this.queue
      .then(async () => {
        this.scheduled = false;
        await this.tick();
      })
      .catch((err) => console.warn("[halo] rules tick failed", err));
  }

  private async tick(): Promise<void> {
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const snapshot = { ctx: this.ctx, now, events: upcomingEvents(nowMs) };
    const byId = new Map(this.rules.map((r) => [r.id, r]));

    // Rules deleted while active: exit them (restores whatever they changed).
    for (const id of [...this.active]) {
      if (!byId.has(id)) {
        this.active.delete(id);
        await this.exit(id);
      }
    }

    for (const rule of this.rules) {
      const state = ruleState(rule, snapshot);
      const wasActive = this.active.has(rule.id);
      if (state === "active" && !wasActive) {
        // Within the cooldown the rule stays pending and enters once the cooldown has elapsed.
        if (!cooldownOk(this.lastEnter.get(rule.id), rule.cooldownSec, nowMs)) continue;
        this.active.add(rule.id);
        await this.enter(rule, rule.revertOnExit, nowMs);
      } else if (state !== "active" && wasActive) {
        this.active.delete(rule.id);
        await this.exit(rule.id);
      }
      if (state === "instant") {
        const key = minuteKey(now);
        if (this.firedMinute.get(rule.id) === key) continue;
        this.firedMinute.set(rule.id, key);
        if (!cooldownOk(this.lastEnter.get(rule.id), rule.cooldownSec, nowMs)) continue;
        await this.enter(rule, false, nowMs);
      }
    }
  }

  private async enter(rule: Rule, revertible: boolean, at: number): Promise<void> {
    this.lastEnter.set(rule.id, at);
    const results: ActionResult[] = [];
    const fireAndForget: Promise<ActionResult>[] = [];
    for (const action of rule.actions) {
      const key = settingOf(action);
      if (!key) {
        // launch / openUrl / toast / assistant: don't hold the queue (the assistant may take a while).
        fireAndForget.push(runAction(action, rule));
        continue;
      }
      let before: { value: SettingValue } | null = null;
      if (revertible) {
        try {
          before = { value: await readSetting(key) };
        } catch (err) {
          console.warn(`[halo] rule ${rule.id}: could not snapshot ${key}`, err);
        }
      }
      const res = await runAction(action, rule);
      results.push(res);
      if (!res.ok) continue;
      if (revertible && before) this.stacks[key].push({ ruleId: rule.id, before: before.value });
      else if (!revertible) this.stacks[key] = []; // committed: earlier snapshots no longer apply
    }
    if (fireAndForget.length === 0) {
      this.log({ ruleId: rule.id, at, phase: "enter", ...summarize(results) });
      return;
    }
    // runAction never rejects; the log entry is written once the slow actions finish.
    void Promise.all(fireAndForget).then((rest) => this.log({ ruleId: rule.id, at, phase: "enter", ...summarize([...results, ...rest]) }));
  }

  private async exit(ruleId: string): Promise<void> {
    const results: ActionResult[] = [];
    for (const key of Object.keys(this.stacks) as SettingKey[]) {
      const stack = this.stacks[key];
      if (!stack.some((e) => e.ruleId === ruleId)) continue;
      const { stack: next, restore } = stackRemove(stack, ruleId);
      this.stacks[key] = next;
      if (!restore) {
        results.push({ ok: true, message: tr("automationsEngine.kept", { what: settingName(key) }) });
        continue;
      }
      const label = describeSetting(key, restore.value);
      try {
        await writeSetting(key, restore.value);
        results.push({ ok: true, message: tr("automationsEngine.restored", { what: label }) });
      } catch (err) {
        results.push({ ok: false, message: tr("automationsEngine.failed", { what: label, error: errorMessage(err) }) });
      }
    }
    if (results.length > 0) this.log({ ruleId, at: Date.now(), phase: "exit", ...summarize(results) });
  }

  private log(run: RuleRun): void {
    this.logQueue = this.logQueue
      .then(async () => {
        const current = await getSmart<{ runs: RuleRun[] }>(RULES_LOG_NS, { runs: [] });
        const runs = Array.isArray(current?.runs) ? current.runs : [];
        await setSmart(RULES_LOG_NS, { runs: [...runs, run].slice(-RULES_LOG_CAP) });
      })
      .catch((err) => console.warn("[halo] could not write rules.log", err));
  }
}

export const RuleEngine = new RuleEngineImpl();

/** Start the context automations engine (dock window only). Returns a cleanup. */
export function startRuleEngine(): () => void {
  return RuleEngine.start();
}
