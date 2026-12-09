import { History, LogIn, RotateCcw } from "lucide-react";
import { useI18n } from "../../../i18n";
import type { Rule, RuleRun } from "../../../smart/types";
import { Card } from "./primitives";
import { relativeTime } from "./util";

const MAX_SHOWN = 50;

export function RunLog(props: { runs: RuleRun[]; rules: Rule[]; onClear?: () => void }) {
  const { t, locale } = useI18n();
  const names = new Map(props.rules.map((r) => [r.id, r.name]));
  const shown = [...props.runs].sort((a, b) => b.at - a.at).slice(0, MAX_SHOWN);
  return (
    <Card
      title={t("automations.log.title")}
      description={t("automations.log.desc")}
      icon={History}
      testId="automation-log"
      aside={
        props.onClear && shown.length > 0 ? (
          <button type="button" className="lgs-btn lb-focus shrink-0 rounded-full border-none px-3 py-1 text-[12px] font-semibold" onClick={props.onClear}>
            {t("automations.log.clear")}
          </button>
        ) : undefined
      }
    >
      {shown.length === 0 ? (
        <div className="py-3 text-[12px] lb-muted">{t("automations.log.empty")}</div>
      ) : (
        <ol className="m-0 flex max-h-[340px] list-none flex-col overflow-y-auto p-0 lb-thin-scroll">
          {shown.map((run, i) => {
            const PhaseIcon = run.phase === "exit" ? RotateCcw : LogIn;
            return (
              <li key={`${run.ruleId}-${run.at}-${run.phase}-${i}`} className="flex items-center gap-2.5 border-0 border-t border-solid py-2 first:border-t-0" style={{ borderColor: "var(--g-hair)" }}>
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                  style={{ color: run.ok ? "var(--lb-green)" : "var(--lb-red)", background: `color-mix(in oklch, ${run.ok ? "var(--lb-green)" : "var(--lb-red)"} 14%, transparent)` }}
                >
                  <PhaseIcon size={12} strokeWidth={2.4} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-[12px] font-medium">{names.get(run.ruleId) ?? t("automations.log.deleted")}</span>
                    <span className="shrink-0 text-[10.5px] lb-faint">{t(run.phase === "exit" ? "automations.log.exit" : "automations.log.enter")}</span>
                  </div>
                  {run.message && (
                    <div className="truncate text-[11px]" style={{ color: run.ok ? "var(--lb-muted)" : "var(--lb-red)" }} title={run.message}>
                      {run.message}
                    </div>
                  )}
                </div>
                <span
                  className="shrink-0 rounded-full px-1.5 text-[10px] font-semibold leading-[16px]"
                  style={{ color: run.ok ? "var(--lb-green)" : "var(--lb-red)", background: `color-mix(in oklch, ${run.ok ? "var(--lb-green)" : "var(--lb-red)"} 12%, transparent)` }}
                >
                  {t(run.ok ? "automations.log.ok" : "automations.log.error")}
                </span>
                <time className="w-[72px] shrink-0 text-end text-[10.5px] tabular-nums lb-faint" dateTime={new Date(run.at).toISOString()} title={new Date(run.at).toLocaleString(locale)}>
                  {relativeTime(run.at, locale)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
