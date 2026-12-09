// System tools: volume, brightness, Halo settings toggles and live PC stats.

import { ipc } from "../../lib/ipc";
import { patchSettings } from "../../lib/hooks";
import { getHub } from "../../engine/DataHub";
import { bus } from "../../engine/EventBus";
import type { TelemetrySample } from "../../types/halo";
import { THEME_IDS } from "./defs";
import { bool, int, json, oneOf, round1, type ToolRun } from "./util";

const onOff = (on: boolean) => (on ? "on" : "off");

/** A fresh telemetry sample: the hub's latest, or one requested for this call when nobody here reads telemetry. */
async function telemetrySample(): Promise<TelemetrySample | null> {
  const latest = getHub().telemetry.at(-1);
  if (latest && Date.now() - latest.ts < 10_000) return latest;
  // No live reader in this window (its samples would be fresh): ask for samples just long enough to get one.
  await ipc.setTelemetryDemand(true).catch(() => undefined);
  try {
    return await new Promise<TelemetrySample | null>((resolve) => {
      const timer = window.setTimeout(() => {
        off();
        resolve(latest ?? null);
      }, 3000);
      const off = bus.on("telemetry:sample", (s) => {
        window.clearTimeout(timer);
        off();
        resolve(s);
      });
    });
  } finally {
    // Stale samples meant no telemetry reader in this window, so the demand is ours to drop.
    void ipc.setTelemetryDemand(false).catch(() => undefined);
  }
}

export const systemTools = {
  get_volume: async () => {
    const a = await ipc.audioState();
    if (!a.available) return "No audio output device is available.";
    return json({ volume: a.volume, muted: a.muted, device: a.deviceName });
  },

  set_volume: async (args) => {
    const percent = int(args, "percent", { required: true, min: 0, max: 100 }) as number;
    const a = await ipc.audioSetVolume(percent);
    return `Volume set to ${a.volume}%${a.muted ? " (output is still muted)" : ""}.`;
  },

  set_mute: async (args) => {
    const on = bool(args, "on", { required: true }) as boolean;
    const a = await ipc.audioSetMute(on);
    return a.muted ? "Sound muted." : `Sound unmuted (volume ${a.volume}%).`;
  },

  set_brightness: async (args) => {
    const percent = int(args, "percent", { required: true, min: 0, max: 100 }) as number;
    const displays = await ipc.getBrightness();
    if (!displays.length) return "No display supports brightness control on this PC.";
    const results = await Promise.allSettled(displays.map((d) => ipc.setBrightness(d.id, percent)));
    const done = displays.filter((_, i) => results[i].status === "fulfilled").map((d) => d.name);
    if (!done.length) throw new Error(`Could not change the brightness of ${displays.map((d) => d.name).join(", ")}.`);
    return `Brightness set to ${percent}% on ${done.join(", ")}.`;
  },

  set_do_not_disturb: async (args) => {
    const on = bool(args, "on", { required: true }) as boolean;
    await patchSettings((s) => ({ ...s, doNotDisturb: on }));
    return `Do Not Disturb is ${onOff(on)}.`;
  },

  set_theme: async (args) => {
    const theme = oneOf(args, "theme", THEME_IDS, { required: true }) as string;
    await patchSettings((s) => ({ ...s, theme: theme as typeof s.theme }));
    return `Dock theme set to ${theme}.`;
  },

  set_eco_mode: async (args) => {
    const on = bool(args, "on", { required: true }) as boolean;
    await patchSettings((s) => ({ ...s, ecoMode: on }));
    return `Eco mode is ${onOff(on)}.`;
  },

  set_auto_hide: async (args) => {
    const on = bool(args, "on", { required: true }) as boolean;
    // Same rule as Settings › Dock: auto-hide never reserves screen space.
    await patchSettings((s) => ({ ...s, autoHideDock: on, windowOverlap: on ? "float" : s.windowOverlap }));
    return on ? "Dock auto-hide is on." : "Dock auto-hide is off: the dock stays visible.";
  },

  get_system_info: async () => {
    const [sample, details] = await Promise.all([telemetrySample(), ipc.systemDetails().catch(() => null)]);
    if (!sample && !details) return "System information is not available right now.";
    return json({
      cpuPercent: sample ? Math.round(sample.cpuPercent) : undefined,
      cpuTempC: sample?.cpuTempC ?? undefined,
      cores: details?.cores.length || undefined,
      ram: sample ? { usedGb: round1(sample.ramUsedGb), totalGb: round1(sample.ramTotalGb), percent: Math.round(sample.ramPercent) } : undefined,
      battery: sample?.hasBattery ? { percent: sample.batteryPercent, charging: sample.charging } : sample ? "none" : undefined,
      disks: details?.drives.length
        ? details.drives.map((d) => ({ drive: d.root, freeGb: round1(d.freeGb), totalGb: round1(d.totalGb) }))
        : sample
          ? [{ drive: "system", freeGb: round1(sample.diskFreeGb), totalGb: round1(sample.diskTotalGb) }]
          : undefined,
      network: sample ? (sample.networkAdapter ? `${sample.networkType} (${sample.networkAdapter})` : sample.networkType) : undefined,
      gpu: details?.gpuName || sample?.gpuPercent != null ? { name: details?.gpuName ?? undefined, percent: sample?.gpuPercent ?? undefined } : undefined,
      topMemory: details?.topMemory.slice(0, 3).map((p) => ({ name: p.name, gb: round1(p.bytes / 1e9) })),
    });
  },
} satisfies Record<string, ToolRun>;
