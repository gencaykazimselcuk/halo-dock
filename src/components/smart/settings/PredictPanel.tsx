// Settings › Halo › Predict (H-07): suggestion toggles, what Halo would suggest right now, hidden apps and a
// reset. Stats are read from smart ns "predict.stats" (the dock writes them at most once a minute).

import { Check, EyeOff, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LiquidGlassToggle } from "../../LiquidGlassToggle";
import { ipc } from "../../../lib/ipc";
import type { AppEntry } from "../../../types/halo";
import { dockKeys, nameOf, predictPrefs, predictStats, resetPredictLearning, setPredictPrefs, suggest, targetOf } from "../../../smart/predict/engine";
import { reasonText, usePredictT } from "../../../smart/predict/i18n";
import { evidenceOf, MIN_APP_EVIDENCE } from "../../../smart/predict/model";
import { useMinuteClock, usePredictPrefs, usePredictVersion } from "../../../smart/predict/useSuggestions";

function Section(props: { title: string; description?: string; children: ReactNode; span?: 1 | 2 }) {
  return (
    <section className="lgs-glass flex min-w-0 flex-col rounded-[24px] p-5" style={{ gridColumn: props.span === 1 ? "span 1" : "1 / -1" }}>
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

function AppIcon({ iconKey }: { iconKey: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setSrc(null);
    if (iconKey) void ipc.getAppIcon(iconKey).then((u) => alive && setSrc(u)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [iconKey]);
  return src ? (
    <img src={src} alt="" className="h-6 w-6 shrink-0" draggable={false} />
  ) : (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md" style={{ background: "var(--lb-track)" }}>
      <Wand2 size={12} className="lb-muted" />
    </span>
  );
}

export default function PredictPanel() {
  const { tp, lang } = usePredictT();
  const prefs = usePredictPrefs();
  usePredictVersion();
  const now = useMinuteClock();
  const [apps, setApps] = useState<AppEntry[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => void ipc.listApps().then((l) => alive && setApps(l)).catch(() => undefined);
    load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const save = (patch: Partial<typeof prefs>) => void setPredictPrefs({ ...predictPrefs(), ...patch });

  // Everything Halo would rank right now, also the ones already in the dock (marked), blocked ones excluded.
  const ranked = suggest([], Date.now(), { limit: 6 });
  const inDock = dockKeys(apps);
  const stats = predictStats();
  const tracked = Object.values(stats.apps).filter((s) => evidenceOf(s, now) >= MIN_APP_EVIDENCE).length;

  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(false);
  const confirmTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(confirmTimer.current), []);
  const reset = () => {
    window.clearTimeout(confirmTimer.current);
    if (!confirm) {
      setConfirm(true);
      confirmTimer.current = window.setTimeout(() => setConfirm(false), 4000);
      return;
    }
    setConfirm(false);
    void resetPredictLearning().then(() => {
      setDone(true);
      confirmTimer.current = window.setTimeout(() => setDone(false), 2500);
    });
  };

  return (
    <div className="grid grid-cols-2 gap-3">
      <Section title={tp("predict.section.dock")} description={tp("predict.intro")}>
        <Row label={tp("predict.enabled")} hint={tp("predict.enabledHint")}>
          <LiquidGlassToggle variant="gel" label={tp("predict.enabled")} checked={prefs.enabled} onChange={(v) => save({ enabled: v })} />
        </Row>
        <Row label={tp("predict.max")} hint={tp("predict.maxHint")}>
          <div className="lgs-seg flex rounded-full p-[3px]" role="radiogroup" aria-label={tp("predict.max")}>
            {[1, 2, 3, 4].map((n) => {
              const on = prefs.maxSuggestions === n;
              return (
                <button
                  key={n}
                  role="radio"
                  aria-checked={on}
                  disabled={!prefs.enabled}
                  className="lb-focus min-w-[30px] rounded-full border-none px-2.5 py-1 text-[12px] tabular-nums"
                  style={{ fontWeight: on ? 600 : 450, color: on ? "var(--lb-text)" : "var(--lb-muted)", opacity: prefs.enabled ? 1 : 0.5 }}
                  onClick={() => save({ maxSuggestions: n })}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </Row>
        <Row label={tp("predict.showReason")} hint={tp("predict.showReasonHint")}>
          <LiquidGlassToggle variant="gel" label={tp("predict.showReason")} checked={prefs.showReason} onChange={(v) => save({ showReason: v })} />
        </Row>
      </Section>

      <Section title={tp("predict.section.now")} description={tp("predict.nowHint")}>
        {!prefs.enabled ? (
          <p className="m-0 py-2 text-[12px] lb-muted">{tp("predict.off")}</p>
        ) : ranked.length === 0 ? (
          <p className="m-0 flex items-center gap-2 py-2 text-[12px] lb-muted">
            <Sparkles size={13} /> {tp("predict.none")}
          </p>
        ) : (
          ranked.map((s, i) => {
            const docked = inDock.has(s.appKey);
            return (
              <div key={s.appKey} className="flex items-center gap-3 border-0 border-t border-solid py-2 first:border-t-0" style={{ borderColor: "var(--g-hair)", opacity: docked ? 0.6 : 1 }}>
                <span className="w-4 text-end text-[11px] tabular-nums lb-muted">{i + 1}</span>
                <AppIcon iconKey={s.target.icon} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px]">{s.target.name}</div>
                  <div className="truncate text-[11px] lb-muted">{reasonText(tp, lang, s.target.name, s.reason, nameOf)}</div>
                </div>
                {docked && <span className="rounded-full px-2 py-0.5 text-[10.5px] lb-muted" style={{ background: "var(--lb-track)" }}>{tp("predict.inDock")}</span>}
                <button
                  className="lb-icon-btn lb-focus flex h-7 w-7 items-center justify-center rounded-lg border-none"
                  title={tp("predict.dontSuggest")}
                  aria-label={`${tp("predict.dontSuggest")}: ${s.target.name}`}
                  onClick={() => save({ blocked: [...prefs.blocked, s.appKey] })}
                >
                  <EyeOff size={13} />
                </button>
              </div>
            );
          })
        )}
      </Section>

      <Section span={1} title={tp("predict.section.blocked")} description={tp("predict.blockedHint")}>
        {prefs.blocked.length === 0 ? (
          <p className="m-0 py-2 text-[12px] lb-muted">{tp("predict.blockedNone")}</p>
        ) : (
          prefs.blocked.map((key) => (
            <div key={key} className="flex items-center gap-3 border-0 border-t border-solid py-2 first:border-t-0" style={{ borderColor: "var(--g-hair)" }}>
              <AppIcon iconKey={targetOf(key)?.icon ?? null} />
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{nameOf(key)}</span>
              <button className="lgs-btn lb-focus rounded-lg border-none px-2.5 py-1 text-[12px]" onClick={() => save({ blocked: prefs.blocked.filter((k) => k !== key) })}>
                {tp("predict.unblock")}
              </button>
            </div>
          ))
        )}
      </Section>

      <Section span={1} title={tp("predict.section.learning")} description={tp("predict.tracked", { n: tracked })}>
        <Row label={tp("predict.reset")} hint={tp("predict.resetHint")}>
          <button
            className={`${confirm ? "lgs-danger font-semibold" : "lgs-btn"} lb-focus flex items-center gap-1 rounded-lg border-none px-2.5 py-1 text-[12px]`}
            onClick={reset}
          >
            {done ? <Check size={12} /> : <RotateCcw size={12} />} {done ? tp("predict.resetDone") : confirm ? tp("predict.resetConfirm") : tp("predict.reset")}
          </button>
        </Row>
      </Section>
    </div>
  );
}
