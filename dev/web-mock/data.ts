// Fake but plausible state for the browser preview. Shapes follow src/types/halo.ts; provider payloads reuse
// the picker's samples (src/widgets/samples.ts), which mirror the backend simulation in api_poller.rs.

import { SAMPLE_MEDIA, SAMPLE_PROVIDER_DATA, sampleTelemetry } from "../../src/widgets/samples";
import type {
  AppEntry,
  AudioState,
  CalendarData,
  ClipItem,
  LayoutItem,
  MediaState,
  ProviderId,
  ProviderResult,
  Settings,
  TelemetrySample,
  ThemeId,
  ToastSpec,
  TrayIcon,
} from "../../src/types/halo";
import type { ContextState } from "../../src/smart/types";

export const params = new URLSearchParams(window.location.search);

// ---------------------------------------------------------------- icons (generated SVG data URLs)

const svg = (body: string, size = 64) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">${body}</svg>`)}`;

function tile(id: string, a: string, b: string, glyph: string): string {
  return svg(
    `<defs><linearGradient id="g${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>` +
      `<rect x="4" y="4" width="56" height="56" rx="14" fill="url(#g${id})"/>` +
      `<rect x="4.5" y="4.5" width="55" height="55" rx="13.5" fill="none" stroke="rgba(255,255,255,.25)"/>` +
      glyph,
  );
}
const letter = (ch: string, color = "#fff") =>
  `<text x="32" y="43" font-family="Segoe UI,Arial,sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="${color}">${ch}</text>`;

interface FakeApp {
  id: string;
  name: string;
  exe: string;
  icon: string;
  pinned: boolean;
  windows: string[];
}

const PF = "C:\\Program Files";
export const FAKE_APPS: FakeApp[] = [
  { id: "explorer", name: "File Explorer", exe: "C:\\Windows\\explorer.exe", pinned: true, windows: ["Downloads"],
    icon: tile("ex", "#ffd86b", "#f2a33a", `<path d="M14 22h14l4 5h18v19a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3z" fill="#fff8e1"/><path d="M14 27h36v19a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3z" fill="#fff" opacity=".9"/>`) },
  { id: "chrome", name: "Google Chrome", exe: `${PF}\\Google\\Chrome\\Application\\chrome.exe`, pinned: true, windows: ["Halo — GitHub", "Linear"],
    icon: tile("ch", "#ffffff", "#e8eaed", `<circle cx="32" cy="32" r="17" fill="#db4437"/><path d="M32 32 L17.3 40.5 A17 17 0 0 0 40.5 46.7Z" fill="#0f9d58"/><path d="M32 32 L40.5 46.7 A17 17 0 0 0 49 32Z" fill="#f4b400"/><path d="M32 15A17 17 0 0 0 17.3 40.5L32 32Z" fill="#db4437"/><path d="M32 32 L49 32 A17 17 0 0 0 32 15Z" fill="#db4437"/><circle cx="32" cy="32" r="8" fill="#fff"/><circle cx="32" cy="32" r="6" fill="#4285f4"/>`) },
  { id: "code", name: "Visual Studio Code", exe: "C:\\Users\\Alex\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", pinned: true, windows: ["dock.tsx — halo"],
    icon: tile("vs", "#3aa0f3", "#0065a9", `<path d="M42 14 24 31l-8-6-4 2v10l4 2 8-6 18 17 8-4V18z" fill="#fff" opacity=".95"/><path d="M42 22v20L29 32z" fill="#0b6cbf"/>`) },
  { id: "terminal", name: "Terminal", exe: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal\\wt.exe", pinned: true, windows: [],
    icon: tile("wt", "#3b3f4a", "#16181d", `<path d="M18 24l9 8-9 8" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M31 42h15" stroke="#7fd1ff" stroke-width="4" stroke-linecap="round"/>`) },
  { id: "spotify", name: "Spotify", exe: "C:\\Users\\Alex\\AppData\\Roaming\\Spotify\\Spotify.exe", pinned: true, windows: ["Spotify Premium"],
    icon: tile("sp", "#2bd66b", "#14a64a", `<path d="M19 26c9-3 19-2 27 3M21 33c7-2 15-1 21 2M23 40c5-1 11-1 15 2" stroke="#0b2b16" stroke-width="3.6" fill="none" stroke-linecap="round"/>`) },
  { id: "discord", name: "Discord", exe: "C:\\Users\\Alex\\AppData\\Local\\Discord\\app-1.0\\Discord.exe", pinned: true, windows: [],
    icon: tile("dc", "#7983f5", "#5865f2", `<path d="M20 22c4-2 8-3 12-3s8 1 12 3c3 5 5 11 4 18-3 3-7 4-9 4l-2-3c2-1 3-1 4-2-6 3-12 3-18 0 1 1 2 1 4 2l-2 3c-2 0-6-1-9-4-1-7 1-13 4-18z" fill="#fff"/><circle cx="26" cy="33" r="3" fill="#5865f2"/><circle cx="38" cy="33" r="3" fill="#5865f2"/>`) },
  { id: "figma", name: "Figma", exe: "C:\\Users\\Alex\\AppData\\Local\\Figma\\Figma.exe", pinned: false, windows: [],
    icon: tile("fg", "#2c2c2c", "#111", `<circle cx="38" cy="32" r="6" fill="#1abcfe"/><path d="M26 14h6v12h-6a6 6 0 0 1 0-12z" fill="#f24e1e"/><path d="M32 14h6a6 6 0 0 1 0 12h-6z" fill="#ff7262"/><path d="M26 26h6v12h-6a6 6 0 0 1 0-12z" fill="#a259ff"/><path d="M26 38h6v6a6 6 0 1 1-6-6z" fill="#0acf83"/>`) },
  { id: "slack", name: "Slack", exe: "C:\\Users\\Alex\\AppData\\Local\\slack\\slack.exe", pinned: false, windows: [],
    icon: tile("sl", "#4a154b", "#2c0a2d", letter("#", "#ecb22e")) },
];

const WIDGET_ICONS: Record<string, string> = {
  notepad: tile("np", "#7fc8f8", "#3b8fd8", letter("N")),
  outlook: tile("ol", "#2d8ff0", "#0a5bc4", letter("O")),
  halo: tile("ha", "#f4e9d8", "#d9c3a0", `<circle cx="32" cy="32" r="13" fill="none" stroke="#7a5b33" stroke-width="5"/>`),
};

export function appIcon(key: string): string | null {
  const k = key.toLowerCase();
  const app = FAKE_APPS.find((a) => k === a.exe.toLowerCase() || k.includes(a.id) || k.includes(a.name.toLowerCase()));
  if (app) return app.icon;
  for (const [id, icon] of Object.entries(WIDGET_ICONS)) if (k.includes(id)) return icon;
  // Deterministic tile for anything else (search hits, recent files, tray icons…).
  let h = 0;
  for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const base = k.split(/[\\/:]/).pop() ?? "?";
  return tile(`x${h}`, `hsl(${hue} 70% 62%)`, `hsl(${(hue + 30) % 360} 65% 42%)`, letter((base[0] ?? "?").toUpperCase()));
}

let hwnd = 0x10010;
export function listApps(): AppEntry[] {
  return FAKE_APPS.filter((a) => a.pinned || a.windows.length).map((a, i) => ({
    id: a.exe.toLowerCase(),
    name: a.name,
    exePath: a.exe,
    iconKey: a.exe,
    pinnedPath: a.pinned ? `C:\\Users\\Alex\\AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\${a.name}.lnk` : null,
    launchPath: a.exe,
    windows: a.windows.map((title, j) => ({ hwnd: hwndFor(i, j), title, isMinimized: false, isActive: i === 2 && j === 0 })),
    isActive: i === 2,
  }));
}
function hwndFor(i: number, j: number): number {
  return hwnd + i * 16 + j;
}

export function coverArt(): string {
  return svg(
    `<defs><linearGradient id="c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5f8f"/><stop offset=".55" stop-color="#7b3fe4"/><stop offset="1" stop-color="#1b1f5e"/></linearGradient>` +
      `<radialGradient id="s" cx=".7" cy=".3" r=".5"><stop offset="0" stop-color="#ffe7a8"/><stop offset="1" stop-color="#ffe7a8" stop-opacity="0"/></radialGradient></defs>` +
      `<rect width="64" height="64" fill="url(#c)"/><rect width="64" height="64" fill="url(#s)"/>` +
      `<path d="M0 50 Q16 38 32 46 T64 42 V64 H0z" fill="#0d0b2a" opacity=".75"/>`,
    256,
  );
}

// ---------------------------------------------------------------- settings & layout

const THEME_ALIASES: Record<string, ThemeId> = { halo: "beige", glass: "liquid-glass", dark: "obsidian", light: "white" };

export function defaultSettings(): Settings {
  const themeParam = params.get("theme");
  const theme = (themeParam ? THEME_ALIASES[themeParam] ?? themeParam : "beige") as ThemeId;
  return {
    theme,
    size: (params.get("size") as Settings["size"]) ?? "medium",
    position: (params.get("position") as Settings["position"]) ?? "bottom",
    monitor: null,
    monitorPinned: false,
    taskbarMode: "completely_hidden",
    hideOnFullscreen: true,
    desktopOnly: false,
    fullscreenDwellReveal: false,
    dockAllMonitors: true,
    glassAllMonitors: false,
    autoHideDock: false,
    macosWindowAnimation: true,
    windowAnimationStyle: "genie",
    windowAnimationSpeed: "normal",
    glassTint: "clear",
    hasCompletedSetup: params.get("window") !== "setup",
    simulation: true,
    doNotDisturb: false,
    launchAtLogin: true,
    ecoMode: false,
    accent: "#0A84FF",
    language: (params.get("lang") as Settings["language"]) ?? "en",
    glassFrostLevel: 0.2,
    clearMode: false,
    musicAmbiance: true,
    glassBulge: true,
    captureVisible: false,
    disabledModules: [],
    appsScope: "all",
    appOrder: [],
    appsMax: 0,
    appVolumeStep: 5,
    winKeySearch: false,
    winKeyMenu: true,
    searchHotkey: false,
    trayPinned: [],
    windowOverlap: "float",
    dockOffset: 10,
    fullWidth: false,
    barOutline: true,
    timeFormat: "auto",
    startButtonImagePath: null,
    startButtonWidth: 1,
    customCss: "",
    startButtonFit: "cover",
    dockRadius: 22,
    glassRefraction: 1,
    pomodoroFocusMinutes: 25,
    pomodoroBreakMinutes: 5,
    worldClocks: [
      { label: "NYC", timeZone: "America/New_York" },
      { label: "LDN", timeZone: "Europe/London" },
      { label: "TYO", timeZone: "Asia/Tokyo" },
    ],
    automations: {
      preMeetingPause: { enabled: true, minutes: 2 },
      aiLimitWarning: { enabled: true, thresholdPercent: 85, criticalPercent: 95, horizonHours: 24 },
      revenueMilestone: { enabled: true, milestones: [1000, 3000, 5000, 10000] },
      renewalReminder: { enabled: true, hours: 24, keywords: ["renewal", "subscription"] },
    },
    providers: {
      leetcodeUsername: "halo",
      githubUsername: "octocat",
      xUsername: "halo",
      youtubeChannelId: "",
      instagramUserId: "",
      tiktokUsername: "",
      gmailAddress: "alex@example.com",
      apiCounterUrl: "",
      apiCounterJsonPath: "",
      apiCounterLabel: "API calls",
      weatherLatitude: 40.7128,
      weatherLongitude: -74.006,
      weatherCity: "New York",
      weatherFahrenheit: false,
      revenueGoal: 15000,
      deepseekBudget: 50,
      grokBudget: 50,
      useLocalCliCredentials: true,
      pollMinutes: 5,
    },
    prayer: {
      source: "city",
      mosqueSlug: "",
      mosqueName: "",
      city: "",
      latitude: 0,
      longitude: 0,
      method: 3,
      reminderMinutes: 10,
      alerts: ["fajr", "dhuhr", "asr", "maghrib", "isha"],
      chime: true,
      nativeToasts: true,
    },
  };
}

/** The preview's dock: search, pinned apps, media, calendar, weather, CPU, volume, AI usage, clock. */
export const DEFAULT_WEB_LAYOUT: LayoutItem[] = [
  { instanceId: "apps-web", widgetId: "apps", span: "auto" },
  { instanceId: "search-web", widgetId: "search", span: "2x1" },
  { instanceId: "media-web", widgetId: "media", span: "2x1" },
  { instanceId: "calendar-web", widgetId: "calendar", span: "2x1" },
  { instanceId: "weather-web", widgetId: "weather", span: "1x1" },
  { instanceId: "claude-web", widgetId: "claude", span: "1x1" },
  { instanceId: "cpu-web", widgetId: "cpu", span: "1x1" },
  { instanceId: "volume-web", widgetId: "volume", span: "1x1" },
  { instanceId: "hidden-tray-web", widgetId: "hidden-tray", span: "auto" },
  { instanceId: "clock-web", widgetId: "clock", span: "1x1" },
];

// ---------------------------------------------------------------- providers

const minutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

function calendar(): CalendarData {
  const day = (h: number, m = 0) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  return {
    events: [
      { uid: "web-1", title: "Halo design review", start: minutes(12), end: minutes(42), allDay: false, location: "Zoom", url: "https://zoom.us/j/123", calendar: "Work" },
      { uid: "web-2", title: "1:1 with Sam", start: minutes(95), end: minutes(125), allDay: false, location: null, url: null, calendar: "Work", recurring: true },
      { uid: "web-3", title: "Gym", start: minutes(240), end: minutes(300), allDay: false, location: "Downtown", url: null, calendar: "Personal" },
      { uid: "web-0", title: "Standup", start: day(9, 30), end: day(9, 45), allDay: false, location: null, url: null, calendar: "Work", recurring: true },
      { uid: "web-4", title: "Ship v3.1", start: day(0), end: day(23, 59), allDay: true, location: null, url: null, calendar: "Releases" },
    ],
  };
}

export function providers(): ProviderResult[] {
  const data: Partial<Record<ProviderId, unknown>> = {
    ...SAMPLE_PROVIDER_DATA,
    calendar: calendar(),
    weather: { ...(SAMPLE_PROVIDER_DATA.weather as object), unit: "C", current: 4, high: 6, low: -1 },
  };
  return (Object.keys(data) as ProviderId[]).map((id) => ({ id, status: "ok", data: data[id] ?? null, error: null, fetchedAt: Date.now() }));
}

// ---------------------------------------------------------------- live-ish state

export const media: MediaState = { ...SAMPLE_MEDIA, sourceApp: "Spotify.exe", isLiner: false, thumbnail: coverArt(), positionAt: Date.now() };

export const audio: AudioState = {
  available: true,
  volume: 62,
  muted: false,
  deviceId: "{0.0.0.00000000}.{speakers}",
  deviceName: "Speakers (Realtek(R) Audio)",
  devices: [
    { id: "{0.0.0.00000000}.{speakers}", name: "Speakers (Realtek(R) Audio)", isDefault: true },
    { id: "{0.0.0.00000000}.{headset}", name: "Headphones (WH-1000XM5)", isDefault: false },
  ],
};

export function telemetryHistory(): TelemetrySample[] {
  return sampleTelemetry();
}
let tick = 0;
export function telemetryNow(): TelemetrySample {
  const history = sampleTelemetry();
  const s = history[tick++ % history.length];
  return { ...s, ts: Date.now() };
}

export const clipboard: ClipItem[] = [
  { id: 3, kind: "text", text: "npm run preview:web", chars: 19, thumb: null, width: 0, height: 0, pinned: false, at: Date.now() - 60_000 },
  { id: 2, kind: "text", text: "https://github.com/gencaykazimselcuk/halo-dock/pulls", chars: 52, thumb: null, width: 0, height: 0, pinned: true, at: Date.now() - 600_000 },
  { id: 1, kind: "image", text: "", chars: 0, thumb: coverArt(), width: 256, height: 256, pinned: false, at: Date.now() - 3_600_000 },
];

export const trayIcons: TrayIcon[] = [
  { id: "halo", name: "Halo", exe: "c:\\program files\\halo\\halo.exe", iconPng: WIDGET_ICONS.halo, isHiddenOverflow: true, isSelf: true, hasMenu: true },
  { id: "discord", name: "Discord", exe: "discord", iconPng: FAKE_APPS[5].icon, isHiddenOverflow: true, isSelf: false, hasMenu: true },
  { id: "onedrive", name: "OneDrive", exe: "onedrive", iconPng: appIcon("onedrive"), isHiddenOverflow: true, isSelf: false, hasMenu: true },
  { id: "steam", name: "Steam", exe: "steam", iconPng: appIcon("steam"), isHiddenOverflow: true, isSelf: false, hasMenu: true },
];

export function sampleToasts(): ToastSpec[] {
  return [
    {
      id: "web-toast-1",
      title: "Halo design review in 12 min",
      subtitle: "Zoom · Work",
      kind: "calendar",
      actionLabel: "Join",
      action: { kind: "open", target: "https://zoom.us/j/123" },
      secondaryLabel: "Dismiss",
      secondaryAction: { kind: "dismiss" },
      durationMs: 600_000,
    },
  ];
}

export function context(): ContextState {
  return {
    foregroundExe: "code.exe",
    foregroundTitle: "dock.tsx — halo — Visual Studio Code",
    isFullscreen: false,
    idleSeconds: 4,
    onBattery: true,
    batteryPercent: 81,
    networkName: "Halo-5G",
    micInUse: false,
    updatedAt: Date.now(),
  };
}
