// React side of the predictive dock: live suggestions for the dock strip and the Settings panel.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { AppEntry } from "../../types/halo";
import { ensurePredictLoaded, predictPrefs, predictVersion, subscribePredict, suggest, type Suggestion } from "./engine";
import type { PredictPrefs } from "./prefs";

/** Re-render on any predict change (stats, prefs, a resolved target). */
export function usePredictVersion(): number {
  useEffect(() => void ensurePredictLoaded(), []);
  return useSyncExternalStore(subscribePredict, predictVersion);
}

export function usePredictPrefs(): PredictPrefs {
  usePredictVersion();
  return predictPrefs();
}

/** A clock that ticks once a minute (suggestions follow the hour without a re-render per second). */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** Suggestions after the dock's pinned / running group. `apps` is the dock's list (excluded). */
export function useDockSuggestions(apps: AppEntry[], active: boolean): Suggestion[] {
  const version = usePredictVersion();
  const now = useMinuteClock();
  // Only what affects the exclusion and the follows bonus: not every title / focus change.
  const appsKey = apps.map((a) => `${a.id}|${a.exePath ?? ""}|${a.launchPath ?? ""}|${a.isActive ? 1 : 0}`).join("\n");
  const list = useMemo(
    () => (active ? suggest(apps, Date.now()) : []),
    [active, appsKey, version, now],
  );
  // Same suggestions as before: keep the array identity (no re-mount animation on every tick).
  const sig = list.map((s) => `${s.appKey}:${s.reason.kind}:${"hour" in s.reason ? s.reason.hour : "after" in s.reason ? s.reason.after : ""}:${s.target.path}`).join(",");
  return useMemo(() => list, [sig]);
}
