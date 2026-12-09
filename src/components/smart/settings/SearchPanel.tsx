// Settings › Halo › Search (H-11): smart-search toggles (smart ns "search"), search history (frecency
// localStorage) and the upcoming reminders / timers created from Search (smart ns "reminders").

import { BellRing, Timer, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../../../i18n";
import { formatDayTime, formatDuration } from "../../../lib/format";
import { useNow } from "../../../lib/hooks";
import { LiquidGlassToggle } from "../../LiquidGlassToggle";
import { REMINDERS_NS, removeReminder, type Reminder, type RemindersState } from "../../../smart/reminders";
import { DEFAULT_SEARCH_PREFS, FRECENCY_KEY, SEARCH_NS, type SearchPrefs } from "../../../smart/search/execute";
import { useSmart } from "../../../smart/store";

function Section(props: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="lgs-glass flex min-w-0 flex-col rounded-[24px] p-5" style={{ gridColumn: "1 / -1" }}>
      <div className="mb-1 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-[13px] font-semibold">{props.title}</h3>
          {props.description && <p className="m-0 mt-0.5 text-[11.5px] lb-muted">{props.description}</p>}
        </div>
        <span className="lgs-orb" aria-hidden="true" />
      </div>
      <div className="flex flex-col gap-1.5">{props.children}</div>
    </section>
  );
}

function Row(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div data-setting={props.label} className="flex items-center gap-4 border-0 border-t border-solid py-2.5 first:border-t-0" style={{ borderColor: "var(--g-hair)" }}>
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px]" style={{ overflowWrap: "anywhere" }}>{props.label}</div>
        {props.hint && <div className="text-[11px] lb-muted">{props.hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{props.children}</div>
    </div>
  );
}

const pill = "lb-focus inline-flex items-center gap-1.5 rounded-full border-none px-3 py-1 text-[12px] font-semibold";

export default function SearchPanel() {
  const { t } = useI18n();
  const [prefs, setPrefs] = useSmart<SearchPrefs>(SEARCH_NS, DEFAULT_SEARCH_PREFS);
  const [store] = useSmart<RemindersState>(REMINDERS_NS, { items: [] });
  const [cleared, setCleared] = useState(false);
  const now = useNow(30_000);
  const upcoming = (Array.isArray(store.items) ? store.items : []).filter((r) => r.at > now - 60_000).sort((a, b) => a.at - b.at);

  useEffect(() => {
    if (!cleared) return;
    const id = window.setTimeout(() => setCleared(false), 1800);
    return () => window.clearTimeout(id);
  }, [cleared]);

  const toggle = (key: keyof SearchPrefs) => (v: boolean) => void setPrefs({ ...prefs, [key]: v });
  const clearHistory = () => {
    try {
      window.localStorage.removeItem(FRECENCY_KEY);
    } catch {
      /* storage unavailable: nothing to clear */
    }
    setCleared(true);
  };
  // Re-reads the store: never overwrite an item the dock fired or added meanwhile.
  const remove = (r: Reminder) => void removeReminder(r.id).catch(() => undefined);

  return (
    <div className="grid grid-cols-2 gap-3">
      <Section title={t("haloSearch.settings.features")} description={t("haloSearch.settings.intro")}>
        <Row label={t("haloSearch.settings.intents")} hint={t("haloSearch.settings.intentsHint")}>
          <LiquidGlassToggle variant="gel" label={t("haloSearch.settings.intents")} checked={prefs.intents} onChange={toggle("intents")} />
        </Row>
        <Row label={t("haloSearch.settings.askHalo")} hint={t("haloSearch.settings.askHaloHint")}>
          <LiquidGlassToggle variant="gel" label={t("haloSearch.settings.askHalo")} checked={prefs.askHalo} onChange={toggle("askHalo")} />
        </Row>
        <Row label={t("haloSearch.settings.frecency")} hint={t("haloSearch.settings.frecencyHint")}>
          <LiquidGlassToggle variant="gel" label={t("haloSearch.settings.frecency")} checked={prefs.frecency} onChange={toggle("frecency")} />
        </Row>
      </Section>
      <Section title={t("haloSearch.settings.history")}>
        <Row label={t("haloSearch.settings.clearHistory")} hint={t("haloSearch.settings.clearHint")}>
          <button className={pill} style={{ background: "var(--lb-track)", color: cleared ? "var(--lb-green)" : "var(--lb-text)" }} onClick={clearHistory} data-testid="search-clear-history">
            {cleared ? t("haloSearch.settings.cleared") : t("haloSearch.settings.clearHistory")}
          </button>
        </Row>
      </Section>
      <Section title={t("haloSearch.settings.reminders")} description={t("haloSearch.settings.remindersHint")}>
        {upcoming.length === 0 ? (
          <p className="m-0 py-2 text-[12px] lb-muted">{t("haloSearch.settings.noReminders")}</p>
        ) : (
          upcoming.map((r) => {
            const Icon = r.kind === "timer" ? Timer : BellRing;
            const label = r.kind === "timer" ? (r.text ? `${t("haloSearch.settings.timer")} · ${r.text}` : `${t("haloSearch.settings.timer")} · ${formatDuration(r.seconds ?? 0)}`) : r.text || t("haloSearch.toast.reminder");
            return (
              <div key={r.id} data-testid="search-reminder" className="flex items-center gap-3 border-0 border-t border-solid py-2 first:border-t-0" style={{ borderColor: "var(--g-hair)" }}>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px]" style={{ background: "color-mix(in srgb, var(--lb-accent) 17%, transparent)", color: "var(--lb-accent)" }}>
                  <Icon size={14} strokeWidth={2.3} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px]">{label}</div>
                  <div className="text-[11px] lb-muted first-letter:uppercase">{formatDayTime(new Date(r.at), new Date(now))}</div>
                </div>
                <button className="lb-icon-btn h-7 w-7 shrink-0" aria-label={t("haloSearch.settings.delete")} title={t("haloSearch.settings.delete")} onClick={() => remove(r)}>
                  <Trash2 size={14} className="lb-muted" />
                </button>
              </div>
            );
          })
        )}
      </Section>
    </div>
  );
}
