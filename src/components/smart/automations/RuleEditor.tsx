// Rule editor: a sheet over the Settings canvas. Name, any / all, trigger rows, action rows, options,
// a live sentence preview and inline errors from the shared validator. Nothing is written until Save.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Plus, Sparkles, Trash2, X } from "lucide-react";
import { useI18n, type TranslationKey } from "../../../i18n";
import { ipc } from "../../../lib/ipc";
import { getContext } from "../../../smart/context";
import type { Action, Rule, Trigger } from "../../../smart/types";
import { ACTION_KINDS, LIMITS, THEME_IDS, TRIGGER_KINDS, defaultAction, defaultTrigger, validateRule, type RuleError } from "../../../smart/automations/fromText";
import { appLabel, summarizeRule } from "../../../smart/automations/summary";
import { ACTION_META, TRIGGER_META } from "./meta";
import { FieldError, IconButton, IconTile, Segmented, Toggle, fieldClass, fieldStyle } from "./primitives";
import { SuggestInput, type Suggestion } from "./Suggest";

type Tk = (key: string, params?: Record<string, string | number>) => string;
/** Monday first, like Windows' calendar; values are JS weekdays (0 = Sunday). */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function useTk(): Tk {
  const { t } = useI18n();
  return (key, params) => t(key as TranslationKey, params);
}

const numOrNaN = (v: string) => (v.trim() === "" ? Number.NaN : Number(v));

/** Executables for the "App in front" suggestions: running / pinned apps, then the current foreground app. */
function useExeSuggestions(): (q: string) => Suggestion[] {
  const [pool, setPool] = useState<Suggestion[]>([]);
  useEffect(() => {
    let alive = true;
    const seen = new Map<string, Suggestion>();
    const add = (exe: string | null | undefined, detail?: string) => {
      const base = exe?.split(/[\\/]/).pop()?.trim();
      if (!base || !/\.exe$/i.test(base) || seen.has(base.toLowerCase())) return;
      seen.set(base.toLowerCase(), { value: base, label: appLabel(base), detail: detail ?? base });
    };
    void Promise.allSettled([getContext(), ipc.listApps()]).then(([ctx, apps]) => {
      if (!alive) return;
      if (ctx.status === "fulfilled") add(ctx.value?.foregroundExe);
      if (apps.status === "fulfilled") for (const a of apps.value ?? []) add(a.exePath, a.name ? `${a.name} · ${a.exePath?.split(/[\\/]/).pop() ?? ""}` : undefined);
      setPool([...seen.values()]);
    });
    return () => {
      alive = false;
    };
  }, []);
  return (q) => {
    const s = q.trim().toLowerCase();
    return s ? pool.filter((p) => p.value.toLowerCase().includes(s) || p.label.toLowerCase().includes(s)) : pool;
  };
}

async function installedApps(q: string): Promise<Suggestion[]> {
  if (q.trim().length < 2) return [];
  const hits = await ipc.searchInstalledApps(q.trim());
  return hits.map((h) => ({ value: h.path, label: h.name, detail: h.folder ?? h.kind }));
}

function KindSelect<K extends string>(props: { value: K; kinds: readonly K[]; prefix: string; onChange: (k: K) => void; label: string; invalid?: boolean }) {
  const tk = useTk();
  return (
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value as K)}
      className={`${fieldClass} w-[168px] shrink-0 font-medium`}
      style={fieldStyle(props.invalid)}
    >
      {props.kinds.map((k) => (
        <option key={k} value={k}>
          {tk(`${props.prefix}.${k}`)}
        </option>
      ))}
    </select>
  );
}

function RowShell(props: { icon: ReactNode; kind: ReactNode; children: ReactNode; onRemove: () => void; removeLabel: string; testId?: string }) {
  return (
    <div data-testid={props.testId} className="flex items-start gap-2.5 rounded-[18px] p-2.5" style={{ background: "var(--lb-card)", boxShadow: "inset 0 0 0 1px var(--g-hair)" }}>
      <div className="pt-[1px]">{props.icon}</div>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
        {props.kind}
        <div className="flex min-w-[180px] flex-1 flex-col gap-1.5">{props.children}</div>
      </div>
      <IconButton icon={Trash2} label={props.removeLabel} onClick={props.onRemove} tone="danger" />
    </div>
  );
}

function Unit({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-[11.5px] lb-muted">{children}</span>;
}

function TriggerFields(props: { trigger: Trigger; onChange: (t: Trigger) => void; err: (field: string) => string | undefined; idBase: string; exeSuggest: (q: string) => Suggestion[]; networkHint: string | null }) {
  const tk = useTk();
  const { trigger: tr, onChange, err } = props;
  const eid = (f: string) => `${props.idBase}-${f}`;
  switch (tr.kind) {
    case "app":
      return (
        <>
          <SuggestInput value={tr.exe} onChange={(exe) => onChange({ ...tr, exe })} suggest={props.exeSuggest} placeholder={tk("automations.field.exe")} ariaLabel={tk("automations.field.exeHint")} invalid={!!err("exe")} describedBy={eid("exe")} />
          <FieldError id={eid("exe")} text={err("exe")} />
        </>
      );
    case "time": {
      const days = tr.days ?? [0, 1, 2, 3, 4, 5, 6];
      const toggleDay = (d: number) => {
        const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort((a, b) => a - b);
        onChange(next.length === 7 ? { kind: "time", at: tr.at } : { ...tr, days: next });
      };
      return (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input type="time" aria-label={tk("automations.field.at")} value={tr.at} onChange={(e) => onChange({ ...tr, at: e.target.value })} className={`${fieldClass} w-[104px]`} style={fieldStyle(!!err("at"))} />
            <div className="flex flex-wrap gap-1" role="group" aria-label={tk("automations.field.days")}>
              {DAY_ORDER.map((d) => {
                const on = days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleDay(d)}
                    className="lb-focus h-7 min-w-[34px] rounded-full border-none px-1.5 text-[11px] font-semibold capitalize transition-colors"
                    style={{
                      background: on ? "color-mix(in oklch, var(--set-accent, var(--lb-accent)) 30%, transparent)" : "var(--lb-track)",
                      color: on ? "var(--lb-text)" : "var(--lb-muted)",
                      boxShadow: on ? "inset 0 0 0 1px color-mix(in oklch, var(--set-accent, var(--lb-accent)) 60%, transparent)" : "none",
                    }}
                  >
                    {tk(`automations.day.${d}`)}
                  </button>
                );
              })}
            </div>
          </div>
          <FieldError text={err("at") ?? err("days")} />
        </>
      );
    }
    case "calendar":
      return (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input type="number" min={0} max={LIMITS.minutesBefore} aria-label={tk("automations.field.minutesBefore")} value={Number.isFinite(tr.minutesBefore) ? tr.minutesBefore : ""} onChange={(e) => onChange({ ...tr, minutesBefore: numOrNaN(e.target.value) })} className={`${fieldClass} w-[72px]`} style={fieldStyle(!!err("minutesBefore"))} />
            <Unit>{tk("automations.field.minutesBefore")}</Unit>
          </div>
          <input aria-label={tk("automations.field.match")} placeholder={tk("automations.field.match")} value={tr.match ?? ""} onChange={(e) => onChange(e.target.value ? { ...tr, match: e.target.value } : { kind: "calendar", minutesBefore: tr.minutesBefore })} className={`${fieldClass} w-full`} style={fieldStyle(!!err("match"))} />
          <FieldError text={err("minutesBefore") ?? err("match")} />
        </>
      );
    case "battery":
      return (
        <>
          <div className="flex items-center gap-2.5">
            <Unit>{tk("automations.field.below")}</Unit>
            <input type="range" min={5} max={95} step={5} aria-label={tk("automations.trigger.battery")} value={Number.isFinite(tr.below) ? tr.below : 20} onChange={(e) => onChange({ ...tr, below: Number(e.target.value) })} className="min-w-0 flex-1" style={{ accentColor: "var(--lb-green)" }} />
            <span className="w-10 shrink-0 text-end text-[12px] font-semibold tabular-nums">{tr.below} %</span>
          </div>
          <FieldError text={err("below")} />
        </>
      );
    case "network":
      return (
        <>
          <input aria-label={tk("automations.field.networkName")} placeholder={tk("automations.field.networkName")} value={tr.name} onChange={(e) => onChange({ ...tr, name: e.target.value })} className={`${fieldClass} w-full`} style={fieldStyle(!!err("name"))} />
          {props.networkHint && props.networkHint !== tr.name && (
            <button type="button" onClick={() => onChange({ ...tr, name: props.networkHint! })} className="lb-focus w-fit rounded-full border-none px-2.5 py-0.5 text-[11px]" style={{ background: "var(--lb-track)", color: "var(--lb-muted)" }}>
              {props.networkHint}
            </button>
          )}
          <FieldError text={err("name")} />
        </>
      );
    case "idle":
      return (
        <>
          <div className="flex items-center gap-2">
            <Unit>{tk("automations.field.idleFor")}</Unit>
            <input type="number" min={1} max={LIMITS.idleMinutes} aria-label={tk("automations.trigger.idle")} value={Number.isFinite(tr.minutes) ? tr.minutes : ""} onChange={(e) => onChange({ ...tr, minutes: numOrNaN(e.target.value) })} className={`${fieldClass} w-[72px]`} style={fieldStyle(!!err("minutes"))} />
            <Unit>{tk("automations.editor.minutes")}</Unit>
          </div>
          <FieldError text={err("minutes")} />
        </>
      );
    case "fullscreen":
    case "mic":
      return <div className="py-1.5 text-[11.5px] lb-muted">{tk(tr.kind === "mic" ? "automations.field.micHint" : "automations.field.fullscreenHint")}</div>;
  }
}

function ActionFields(props: { action: Action; onChange: (a: Action) => void; err: (field: string) => string | undefined }) {
  const tk = useTk();
  const { action: a, onChange, err } = props;
  switch (a.kind) {
    case "dnd":
    case "mute":
    case "ecoMode":
      return (
        <Segmented
          label={tk(`automations.action.${a.kind}`)}
          value={a.on ? "on" : "off"}
          options={[
            { value: "on", label: tk("automations.field.on") },
            { value: "off", label: tk("automations.field.off") },
          ]}
          onChange={(v) => onChange({ ...a, on: v === "on" })}
        />
      );
    case "theme":
      return (
        <>
          <select aria-label={tk("automations.action.theme")} value={a.theme} onChange={(e) => onChange({ ...a, theme: e.target.value })} className={`${fieldClass} w-full`} style={fieldStyle(!!err("theme"))}>
            {THEME_IDS.map((id) => (
              <option key={id} value={id}>
                {tk(`theme.${id}.name`)}
              </option>
            ))}
          </select>
          <FieldError text={err("theme")} />
        </>
      );
    case "volume":
      return (
        <>
          <div className="flex items-center gap-2.5">
            <input type="range" min={0} max={100} aria-label={tk("automations.action.volume")} value={Number.isFinite(a.percent) ? a.percent : 40} onChange={(e) => onChange({ ...a, percent: Number(e.target.value) })} className="min-w-0 flex-1" style={{ accentColor: "var(--set-accent, var(--lb-accent))" }} />
            <span className="w-10 shrink-0 text-end text-[12px] font-semibold tabular-nums">{a.percent} %</span>
          </div>
          <FieldError text={err("percent")} />
        </>
      );
    case "launch":
      return (
        <>
          <SuggestInput value={a.target} onChange={(target) => onChange({ ...a, target })} suggest={installedApps} placeholder={tk("automations.field.searchApps")} ariaLabel={tk("automations.field.target")} invalid={!!err("target")} />
          <FieldError text={err("target")} />
        </>
      );
    case "openUrl":
      return (
        <>
          <input type="url" aria-label={tk("automations.action.openUrl")} placeholder={tk("automations.field.url")} value={a.url} onChange={(e) => onChange({ ...a, url: e.target.value })} className={`${fieldClass} w-full`} style={fieldStyle(!!err("url"))} />
          <FieldError text={err("url")} />
        </>
      );
    case "toast":
      return (
        <>
          <input aria-label={tk("automations.field.text")} placeholder={tk("automations.field.text")} maxLength={LIMITS.text} value={a.text} onChange={(e) => onChange({ ...a, text: e.target.value })} className={`${fieldClass} w-full`} style={fieldStyle(!!err("text"))} />
          <FieldError text={err("text")} />
        </>
      );
    case "assistant":
      return (
        <>
          <textarea rows={2} aria-label={tk("automations.field.prompt")} placeholder={tk("automations.field.prompt")} maxLength={LIMITS.prompt} value={a.prompt} onChange={(e) => onChange({ ...a, prompt: e.target.value })} className="lb-focus w-full resize-y rounded-[14px] border-none px-3 py-2 text-[12px] outline-none" style={fieldStyle(!!err("prompt"))} />
          <FieldError text={err("prompt")} />
        </>
      );
  }
}

function SectionLabel(props: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 pb-1.5 pt-1">
      <span className="flex-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] lb-faint">{props.children}</span>
      {props.aside}
    </div>
  );
}

function AddButton(props: { label: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onClick}
      className="lb-focus flex w-full items-center justify-center gap-1.5 rounded-[16px] border-none py-2 text-[12px] font-semibold transition-colors hover:bg-[var(--lb-card)] disabled:opacity-40"
      style={{ background: "transparent", color: "var(--set-accent, var(--lb-accent))", boxShadow: "inset 0 0 0 1px var(--g-hair)", outline: "1px dashed transparent" }}
    >
      <Plus size={13} strokeWidth={2.6} /> {props.label}
    </button>
  );
}

export function RuleEditor(props: { initial: Rule; isNew: boolean; note?: string; onSave: (rule: Rule) => Promise<void>; onCancel: () => void }) {
  const tk = useTk();
  const [draft, setDraft] = useState<Rule>(props.initial);
  // AI drafts show their problems right away; hand-made rules only after a first Save attempt.
  const [showErrors, setShowErrors] = useState(!!props.note);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [networkHint, setNetworkHint] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const exeSuggest = useExeSuggestions();

  useEffect(() => {
    nameRef.current?.focus();
    getContext()
      .then((c) => setNetworkHint(c?.networkName ?? null))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onCancel]);

  const result = useMemo(() => validateRule(draft), [draft]);
  const errors: RuleError[] = result.ok ? [] : result.errors;
  const errAt = (path: string) => {
    if (!showErrors) return undefined;
    const e = errors.find((x) => x.path === path);
    return e ? tk(`automations.err.${e.code}`) : undefined;
  };
  const patch = (p: Partial<Rule>) => setDraft((d) => ({ ...d, ...p }));
  const setTrigger = (i: number, t: Trigger) => patch({ triggers: draft.triggers.map((x, j) => (j === i ? t : x)) });
  const setAction = (i: number, a: Action) => patch({ actions: draft.actions.map((x, j) => (j === i ? a : x)) });
  const preview = summarizeRule(draft, tk);

  const save = async () => {
    setShowErrors(true);
    if (!result.ok) return;
    setSaving(true);
    setSaveError(null);
    try {
      await props.onSave(result.rule);
    } catch (e) {
      setSaveError(tk("automations.rules.saveError", { message: typeof e === "string" ? e : e instanceof Error ? e.message : String(e) }));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-6" style={{ background: "rgb(4 6 10 / 0.55)", backdropFilter: "blur(6px)" }} onPointerDown={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div role="dialog" aria-modal="true" aria-label={tk(props.isNew ? "automations.editor.newTitle" : "automations.editor.editTitle")} data-testid="rule-editor" className="lgs-glass lb-pop flex max-h-full w-[min(660px,100%)] flex-col overflow-hidden rounded-[26px]">
        {/* header */}
        <div className="flex items-center gap-3 px-5 pb-3 pt-4">
          <h3 className="m-0 flex-1 text-[15px] font-semibold">{tk(props.isNew ? "automations.editor.newTitle" : "automations.editor.editTitle")}</h3>
          <IconButton icon={X} label={tk("automations.editor.cancel")} onClick={props.onCancel} />
        </div>

        <div className="lb-thin-scroll flex flex-1 flex-col gap-4 overflow-y-auto px-5 pb-4">
          {props.note && (
            <div className="flex items-center gap-2 rounded-[14px] px-3 py-2 text-[11.5px]" style={{ background: "color-mix(in oklch, #7c3aed 18%, transparent)", boxShadow: "inset 0 0 0 1px color-mix(in oklch, #a78bfa 40%, transparent)" }}>
              <Sparkles size={13} className="shrink-0" style={{ color: "#c4b5fd" }} />
              {props.note}
            </div>
          )}
          <div>
            <input
              ref={nameRef}
              data-testid="rule-name"
              aria-label={tk("automations.editor.name")}
              placeholder={tk("automations.editor.namePlaceholder")}
              maxLength={LIMITS.name}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              className={`${fieldClass} w-full py-2 text-[14px] font-semibold`}
              style={fieldStyle(!!errAt("name"))}
            />
            <FieldError text={errAt("name")} />
          </div>
          <div className="rounded-[16px] px-3.5 py-2.5" style={{ background: "color-mix(in oklch, var(--set-accent, var(--lb-accent)) 12%, transparent)", boxShadow: "inset 0 0 0 1px color-mix(in oklch, var(--set-accent, var(--lb-accent)) 30%, transparent)" }}>
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] lb-faint">{tk("automations.editor.preview")}</div>
            <div data-testid="rule-preview" className="pt-0.5 text-[12.5px]" style={{ overflowWrap: "anywhere" }}>{preview}</div>
          </div>

          {/* triggers */}
          <div>
            <SectionLabel
              aside={
                draft.triggers.length > 1 && (
                  <Segmented
                    label={tk("automations.editor.when")}
                    value={draft.match}
                    options={[
                      { value: "any", label: tk("automations.editor.matchAny") },
                      { value: "all", label: tk("automations.editor.matchAll") },
                    ]}
                    onChange={(match) => patch({ match })}
                  />
                )
              }
            >
              {tk("automations.editor.when")}
            </SectionLabel>
            <div className="flex flex-col gap-2">
              {draft.triggers.map((tr, i) => {
                const m = TRIGGER_META[tr.kind];
                return (
                  <RowShell
                    key={i}
                    testId={`trigger-${i}`}
                    icon={<IconTile icon={m.icon} hue={m.hue} size={30} />}
                    kind={<KindSelect label={tk("automations.editor.when")} value={tr.kind} kinds={TRIGGER_KINDS} prefix="automations.trigger" onChange={(k) => setTrigger(i, defaultTrigger(k))} invalid={!!errAt(`triggers.${i}.kind`)} />}
                    onRemove={() => patch({ triggers: draft.triggers.filter((_, j) => j !== i) })}
                    removeLabel={tk("automations.editor.remove")}
                  >
                    <TriggerFields trigger={tr} onChange={(t) => setTrigger(i, t)} err={(f) => errAt(`triggers.${i}.${f}`)} idBase={`tr-${i}`} exeSuggest={exeSuggest} networkHint={networkHint} />
                  </RowShell>
                );
              })}
              <AddButton testId="add-trigger" label={tk("automations.editor.addTrigger")} disabled={draft.triggers.length >= LIMITS.triggers} onClick={() => patch({ triggers: [...draft.triggers, defaultTrigger("app")] })} />
              <FieldError text={errAt("triggers")} />
            </div>
          </div>

          {/* actions */}
          <div>
            <SectionLabel>{tk("automations.editor.then")}</SectionLabel>
            <div className="flex flex-col gap-2">
              {draft.actions.map((a, i) => {
                const m = ACTION_META[a.kind];
                return (
                  <RowShell
                    key={i}
                    testId={`action-${i}`}
                    icon={<IconTile icon={m.icon} hue={m.hue} size={30} />}
                    kind={<KindSelect label={tk("automations.editor.then")} value={a.kind} kinds={ACTION_KINDS} prefix="automations.action" onChange={(k) => setAction(i, defaultAction(k))} invalid={!!errAt(`actions.${i}.kind`)} />}
                    onRemove={() => patch({ actions: draft.actions.filter((_, j) => j !== i) })}
                    removeLabel={tk("automations.editor.remove")}
                  >
                    <ActionFields action={a} onChange={(x) => setAction(i, x)} err={(f) => errAt(`actions.${i}.${f}`)} />
                  </RowShell>
                );
              })}
              <AddButton testId="add-action" label={tk("automations.editor.addAction")} disabled={draft.actions.length >= LIMITS.actions} onClick={() => patch({ actions: [...draft.actions, defaultAction("dnd")] })} />
              <FieldError text={errAt("actions")} />
            </div>
          </div>

          {/* options */}
          <div>
            <SectionLabel>{tk("automations.editor.options")}</SectionLabel>
            <div className="flex flex-col rounded-[18px] px-3.5" style={{ background: "var(--lb-card)", boxShadow: "inset 0 0 0 1px var(--g-hair)" }}>
              <OptionRow label={tk("automations.editor.revert")} hint={tk("automations.editor.revertHint")}>
                <Toggle label={tk("automations.editor.revert")} checked={draft.revertOnExit} onChange={(revertOnExit) => patch({ revertOnExit })} />
              </OptionRow>
              <OptionRow label={tk("automations.editor.cooldown")} hint={errAt("cooldownSec") ?? tk("automations.editor.cooldownHint")} invalid={!!errAt("cooldownSec")}>
                <input type="number" min={0} max={LIMITS.cooldownSec} step={30} aria-label={tk("automations.editor.cooldown")} value={Number.isFinite(draft.cooldownSec) ? draft.cooldownSec : ""} onChange={(e) => patch({ cooldownSec: numOrNaN(e.target.value) })} className={`${fieldClass} w-[86px] text-end`} style={fieldStyle(!!errAt("cooldownSec"))} />
                <Unit>{tk("automations.editor.seconds")}</Unit>
              </OptionRow>
              <OptionRow label={tk("automations.editor.enabled")}>
                <Toggle label={tk("automations.editor.enabled")} checked={draft.enabled} onChange={(enabled) => patch({ enabled })} />
              </OptionRow>
            </div>
          </div>
        </div>

        {/* footer */}
        <div className="flex items-center gap-3 border-0 border-t border-solid px-5 py-3" style={{ borderColor: "var(--g-hair)" }}>
          <div className="min-w-0 flex-1 text-[11.5px]" style={{ color: "var(--lb-red)" }} role="status">
            {saveError ?? (showErrors && !result.ok ? tk("automations.editor.fixErrors") : "")}
          </div>
          <button type="button" className="lgs-btn lb-focus rounded-full border-none px-4 py-1.5 text-[12px] font-semibold" onClick={props.onCancel}>
            {tk("automations.editor.cancel")}
          </button>
          <button type="button" data-testid="rule-save" disabled={saving} className="lgs-primary lb-focus rounded-full border-none px-4 py-1.5 text-[12px] font-semibold disabled:opacity-60" onClick={() => void save()}>
            {tk("automations.editor.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

function OptionRow(props: { label: string; hint?: string; invalid?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 border-0 border-t border-solid py-2.5 first:border-t-0" style={{ borderColor: "var(--g-hair)" }}>
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px]">{props.label}</div>
        {props.hint && <div className="text-[11px]" style={{ color: props.invalid ? "var(--lb-red)" : "var(--lb-muted)" }}>{props.hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{props.children}</div>
    </div>
  );
}
