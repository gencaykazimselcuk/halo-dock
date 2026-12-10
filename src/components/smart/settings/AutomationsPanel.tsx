// Settings › Halo › Automations: templates, "describe it" (AI draft), the user's rules with a rule
// editor, and the run log. Rules live in smart ns "rules" ({rules: Rule[]}); the engine (H-08) reads
// them and appends to ns "rules.log" ({runs: RuleRun[]}).

import { useCallback, useEffect, useMemo, useState } from "react";
import { Workflow } from "lucide-react";
import { useI18n, type TranslationKey } from "../../../i18n";
import { useSmart } from "../../../smart/store";
import type { Rule } from "../../../smart/types";
import type { RuleTemplate } from "../../../smart/automations/templates";
import { DescribeBox } from "../automations/DescribeBox";
import { RuleEditor } from "../automations/RuleEditor";
import { RuleList } from "../automations/RuleList";
import { RunLog } from "../automations/RunLog";
import { TemplateGallery } from "../automations/TemplateGallery";
import { lastRunByRule, newRuleId, storedRules, storedRuns } from "../automations/util";

const RULES_FALLBACK = { rules: [] as Rule[] };
const LOG_FALLBACK = { runs: [] };

type Editing = { rule: Rule; isNew: boolean; note?: string } | null;

function blankRule(name: string): Rule {
  return { id: newRuleId(), name, enabled: true, match: "any", triggers: [{ kind: "app", exe: "" }], actions: [{ kind: "dnd", on: true }], revertOnExit: true, cooldownSec: 0 };
}

export default function AutomationsPanel() {
  const { t } = useI18n();
  const [storedRulesValue, writeRules] = useSmart<{ rules: Rule[] }>("rules", RULES_FALLBACK);
  const [storedLog, writeLog] = useSmart<{ runs: unknown[] }>("rules.log", LOG_FALLBACK);
  // Optimistic copy so toggles feel instant; dropped whenever the store reports a change.
  const [local, setLocal] = useState<Rule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);

  const stored = useMemo(() => storedRules(storedRulesValue), [storedRulesValue]);
  useEffect(() => setLocal(null), [storedRulesValue]);
  const rules = local ?? stored;
  const runs = useMemo(() => storedRuns(storedLog), [storedLog]);
  const last = useMemo(() => lastRunByRule(runs), [runs]);

  const save = useCallback(
    async (next: Rule[]) => {
      setLocal(next);
      setError(null);
      try {
        await writeRules({ rules: next });
      } catch (e) {
        setLocal(null);
        const message = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
        setError(t("automations.rules.saveError", { message }));
        throw e;
      }
    },
    [writeRules, t],
  );
  const quiet = (p: Promise<void>) => void p.catch(() => undefined);

  const addTemplate = (tpl: RuleTemplate) => {
    const rule: Rule = {
      ...structuredClone(tpl.rule),
      id: newRuleId(),
      name: t(tpl.nameKey as TranslationKey),
      templateId: tpl.id,
    };
    // Template texts are stored in English; use the UI language for what the user will read.
    if (tpl.id === "night") rule.actions = rule.actions.map((a) => (a.kind === "toast" ? { ...a, text: t("automations.tpl.night.toast") } : a));
    quiet(save([...rules, rule]));
  };

  const commitEdit = async (rule: Rule) => {
    const exists = rules.some((r) => r.id === rule.id);
    await save(exists ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule]);
    setEditing(null);
  };

  const enabledCount = rules.filter((r) => r.enabled).length;
  return (
    <div className="flex flex-col gap-3" data-testid="halo-automations">
      {/* hero */}
      <section
        className="lgs-glass relative flex items-center gap-4 overflow-hidden rounded-[24px] p-5"
        style={{ backgroundImage: "radial-gradient(120% 140% at 0% 0%, color-mix(in oklch, var(--set-accent, var(--lb-accent)) 22%, transparent), transparent 55%), radial-gradient(90% 120% at 100% 100%, color-mix(in oklch, #7c3aed 18%, transparent), transparent 60%)" }}
      >
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px]"
          style={{ color: "#fff", background: "linear-gradient(160deg, color-mix(in oklch, var(--set-accent, #2563eb) 85%, white), color-mix(in oklch, var(--set-accent, #2563eb) 70%, #7c3aed))", boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.45), 0 10px 24px -8px color-mix(in oklch, var(--set-accent, #2563eb) 70%, transparent)" }}
        >
          <Workflow size={22} strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-[15px] font-semibold">{t("automations.hero.title")}</h3>
          <p className="m-0 mt-1 max-w-[560px] text-[11.5px] leading-[1.45] lb-muted">{t("automations.hero.desc")}</p>
        </div>
        <span className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums" style={{ background: "var(--lb-track)", color: enabledCount ? "var(--lb-text)" : "var(--lb-muted)" }}>
          {rules.length ? t("automations.hero.stats", { on: enabledCount, total: rules.length }) : t("automations.hero.none")}
        </span>
      </section>

      {error && (
        <div role="alert" className="rounded-[14px] px-3 py-2 text-[11.5px]" style={{ color: "var(--lb-red)", background: "color-mix(in oklch, var(--lb-red) 10%, transparent)" }}>
          {error}
        </div>
      )}

      <DescribeBox onDraft={(rule) => setEditing({ rule, isNew: true, note: t("automations.describe.review") })} />

      <RuleList
        rules={rules}
        last={last}
        onNew={() => setEditing({ rule: blankRule(""), isNew: true })}
        onToggle={(id, on) => quiet(save(rules.map((r) => (r.id === id ? { ...r, enabled: on } : r))))}
        onEdit={(rule) => setEditing({ rule: structuredClone(rule), isNew: false })}
        onDuplicate={(rule) => {
          const i = rules.findIndex((r) => r.id === rule.id);
          const copy: Rule = { ...structuredClone(rule), id: newRuleId(), name: t("automations.rules.copyName", { name: rule.name }).slice(0, 80) };
          quiet(save([...rules.slice(0, i + 1), copy, ...rules.slice(i + 1)]));
        }}
        onDelete={(id) => quiet(save(rules.filter((r) => r.id !== id)))}
      />

      <TemplateGallery rules={rules} onAdd={addTemplate} />

      <RunLog runs={runs} rules={rules} onClear={() => quiet(writeLog({ runs: [] }))} />

      {editing && <RuleEditor key={editing.rule.id} initial={editing.rule} isNew={editing.isNew} note={editing.note} onSave={commitEdit} onCancel={() => setEditing(null)} />}
    </div>
  );
}
