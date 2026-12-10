import { useEffect, useState } from "react";
import { AlertTriangle, Copy, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useI18n, type TranslationKey } from "../../../i18n";
import { validateRule } from "../../../smart/automations/fromText";
import { summarizeRule } from "../../../smart/automations/summary";
import { getTemplate } from "../../../smart/automations/templates";
import type { Rule, RuleRun } from "../../../smart/types";
import { TEMPLATE_HUES, TRIGGER_META, templateIcon } from "./meta";
import { Card, IconButton, IconTile, Toggle } from "./primitives";
import { relativeTime } from "./util";

function RuleRow(props: { rule: Rule; last?: RuleRun; onToggle: (on: boolean) => void; onEdit: () => void; onDuplicate: () => void; onDelete: () => void }) {
  const { t, locale } = useI18n();
  const tk = (k: string, p?: Record<string, string | number>) => t(k as TranslationKey, p);
  const { rule, last } = props;
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const h = window.setTimeout(() => setConfirm(false), 3000);
    return () => window.clearTimeout(h);
  }, [confirm]);

  const valid = validateRule(rule).ok;
  let summary: string;
  try {
    summary = summarizeRule(rule, tk);
  } catch {
    summary = t("automations.sum.incomplete");
  }
  const tpl = getTemplate(rule.templateId);
  const first = Array.isArray(rule.triggers) ? rule.triggers[0] : undefined;
  const meta = first && TRIGGER_META[first.kind];
  const icon = tpl ? templateIcon(tpl.icon) : (meta?.icon ?? ListChecks);
  const hue = tpl ? (TEMPLATE_HUES[tpl.id] ?? 250) : (meta?.hue ?? 250);

  return (
    <div data-testid={`rule-${rule.id}`} className="group flex items-center gap-3 border-0 border-t border-solid py-3 first:border-t-0" style={{ borderColor: "var(--g-hair)" }}>
      <div style={{ opacity: rule.enabled ? 1 : 0.5, filter: rule.enabled ? undefined : "saturate(0.3)", transition: "opacity 160ms, filter 160ms" }}>
        <IconTile icon={icon} hue={hue} size={32} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[12.5px] font-semibold" style={{ opacity: rule.enabled ? 1 : 0.7 }}>{rule.name || t("automations.sum.incomplete")}</span>
          {!valid && (
            <span className="flex shrink-0 items-center gap-1 rounded-full px-1.5 text-[10px] font-semibold leading-[16px]" style={{ color: "var(--lb-amber)", background: "color-mix(in oklch, var(--lb-amber) 14%, transparent)" }}>
              <AlertTriangle size={10} strokeWidth={2.6} /> {t("automations.rules.invalid")}
            </span>
          )}
        </div>
        <div className="text-[11.5px] lb-muted" style={{ overflowWrap: "anywhere" }}>{summary}</div>
        <div className="flex items-center gap-1.5 pt-0.5 text-[10.5px] lb-faint">
          {last ? (
            <>
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: last.ok ? "var(--lb-green)" : "var(--lb-red)" }} />
              <span title={new Date(last.at).toLocaleString(locale)} style={{ color: last.ok ? undefined : "var(--lb-red)" }}>
                {t(last.ok ? "automations.rules.lastRun" : "automations.rules.lastError", { time: relativeTime(last.at, locale) })}
                {!last.ok && last.message ? ` · ${last.message}` : ""}
              </span>
            </>
          ) : (
            <span>{t("automations.rules.never")}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <IconButton icon={Pencil} label={t("automations.rules.edit")} onClick={props.onEdit} testId={`rule-edit-${rule.id}`} />
        <IconButton icon={Copy} label={t("automations.rules.duplicate")} onClick={props.onDuplicate} />
        {confirm ? (
          <button type="button" className="lgs-danger lb-focus rounded-full border-none px-2.5 py-1 text-[11px] font-semibold" onClick={props.onDelete} autoFocus>
            {t("automations.rules.confirmDelete")}
          </button>
        ) : (
          <IconButton icon={Trash2} label={t("automations.rules.delete")} onClick={() => setConfirm(true)} tone="danger" />
        )}
      </div>
      <Toggle label={t("automations.rules.enabled", { name: rule.name })} checked={!!rule.enabled} onChange={props.onToggle} />
    </div>
  );
}

export function RuleList(props: {
  rules: Rule[];
  last: Map<string, RuleRun>;
  onNew: () => void;
  onToggle: (id: string, on: boolean) => void;
  onEdit: (rule: Rule) => void;
  onDuplicate: (rule: Rule) => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Card
      title={t("automations.rules.title")}
      description={t("automations.rules.desc")}
      icon={ListChecks}
      testId="automation-rules"
      aside={
        <button type="button" data-testid="rule-new" className="lgs-btn lb-focus flex shrink-0 items-center gap-1.5 rounded-full border-none px-3 py-1 text-[12px] font-semibold" onClick={props.onNew}>
          <Plus size={12} strokeWidth={2.6} /> {t("automations.new")}
        </button>
      }
    >
      {props.rules.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-[18px] px-4 py-7 text-center" style={{ background: "var(--lb-card)", boxShadow: "inset 0 0 0 1px var(--g-hair)" }}>
          <ListChecks size={22} className="lb-faint" />
          <div className="max-w-[320px] text-[12px] lb-muted">{t("automations.rules.empty")}</div>
        </div>
      ) : (
        <div className="flex flex-col">
          {props.rules.map((r) => (
            <RuleRow
              key={r.id}
              rule={r}
              last={props.last.get(r.id)}
              onToggle={(on) => props.onToggle(r.id, on)}
              onEdit={() => props.onEdit(r)}
              onDuplicate={() => props.onDuplicate(r)}
              onDelete={() => props.onDelete(r.id)}
            />
          ))}
        </div>
      )}
    </Card>
  );
}
