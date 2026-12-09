import { Check, LayoutTemplate, Plus } from "lucide-react";
import { useI18n, type TranslationKey } from "../../../i18n";
import { TEMPLATES, type RuleTemplate } from "../../../smart/automations/templates";
import type { Rule } from "../../../smart/types";
import { TEMPLATE_HUES, templateIcon } from "./meta";
import { Card, IconTile } from "./primitives";

export function TemplateGallery(props: { rules: Rule[]; onAdd: (tpl: RuleTemplate) => void }) {
  const { t } = useI18n();
  const used = new Set(props.rules.map((r) => r.templateId).filter(Boolean));
  return (
    <Card title={t("automations.templates.title")} description={t("automations.templates.desc")} icon={LayoutTemplate} testId="automation-templates">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2.5 pt-1">
        {TEMPLATES.map((tpl) => {
          const added = used.has(tpl.id);
          const name = t(tpl.nameKey as TranslationKey);
          return (
            <div
              key={tpl.id}
              data-testid={`template-${tpl.id}`}
              className="group flex flex-col gap-2.5 rounded-[18px] p-3.5 transition-[background,box-shadow] duration-150 hover:bg-[var(--lb-card-hover)]"
              style={{ background: "var(--lb-card)", boxShadow: "inset 0 0 0 1px var(--g-hair), inset 0 1px 0 rgb(255 255 255 / 0.06)" }}
            >
              <div className="flex items-start gap-2.5">
                <IconTile icon={templateIcon(tpl.icon)} hue={TEMPLATE_HUES[tpl.id] ?? 250} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-semibold">{name}</div>
                  <div className="text-[11px] leading-[1.35] lb-muted">{t(tpl.descKey as TranslationKey)}</div>
                </div>
              </div>
              <div className="mt-auto flex items-center justify-between gap-2">
                {added ? (
                  <span className="flex items-center gap-1 text-[11px] font-medium" style={{ color: "var(--lb-green)" }}>
                    <Check size={12} strokeWidth={2.6} /> {t("automations.templates.added")}
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  aria-label={`${added ? t("automations.templates.addAgain") : t("automations.templates.add")} · ${name}`}
                  className="lgs-btn lb-focus flex items-center gap-1 rounded-full border-none px-3 py-1 text-[11.5px] font-semibold"
                  style={{ color: added ? "var(--lb-muted)" : "var(--set-accent, var(--lb-accent))" }}
                  onClick={() => props.onAdd(tpl)}
                >
                  <Plus size={12} strokeWidth={2.6} /> {added ? t("automations.templates.addAgain") : t("automations.templates.add")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
