// THE command table of the browser preview: one entry per Tauri command the frontend invokes.
// Adding a backend command? Add `my_command: (args) => result` below (args = the object passed to invoke()).
// A missing command logs one console.warn and resolves to null. `node scripts/web-mock-coverage.mjs`
// lists the invoke() names in src/ that have no entry here.

import { fire, fireSoon } from "./bus";
import {
  DEFAULT_WEB_LAYOUT,
  FAKE_APPS,
  appIcon,
  audio,
  clipboard,
  context,
  defaultSettings,
  listApps,
  media,
  params,
  providers,
  sampleToasts,
  trayIcons,
} from "./data";
import { glassRect } from "./glass";
import type { AppAudio, LayoutItem, Settings, Todo } from "../../src/types/halo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
type Handler = (args: Args, options?: unknown) => unknown;

// ---------------------------------------------------------------- persistent bits (localStorage, `?reset` clears)

const LS = "halo.web.";
if (params.has("reset")) for (const k of Object.keys(localStorage)) if (k.startsWith(LS)) localStorage.removeItem(k);
const persisted = params.has("fresh") ? null : localStorage;
function load<T>(key: string, fallback: T): T {
  try {
    const raw = persisted?.getItem(LS + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown): void {
  try {
    persisted?.setItem(LS + key, JSON.stringify(value));
  } catch {
    /* quota / private mode */
  }
}

// URL params (theme, lang, size, position) always win over stored settings.
let settings: Settings = { ...load<Partial<Settings>>("settings", {}), ...defaultSettings() } as Settings;
let layout: LayoutItem[] | null = load<LayoutItem[] | null>("layout", null) ?? DEFAULT_WEB_LAYOUT;
const smart = new Map<string, unknown>(Object.entries(load<Record<string, unknown>>("smart", {})));
const notes = new Map<string, string>([["notes-default", "Ship the web preview\n- screenshots\n- AGENTS.md"]]);
const todos = new Map<string, Todo[]>();
const secrets = new Set<string>(["openai"]);
let appAudio: AppAudio[] = [
  { pid: 0, pids: [0], exe: "", name: "", iconKey: "system", isSystem: true, active: false, volume: 100, muted: false },
  { pid: 4120, pids: [4120], exe: FAKE_APPS[4].exe, name: "Spotify", iconKey: FAKE_APPS[4].exe, isSystem: false, active: true, volume: 80, muted: false },
  { pid: 5532, pids: [5532, 5540], exe: FAKE_APPS[1].exe, name: "Google Chrome", iconKey: FAKE_APPS[1].exe, isSystem: false, active: false, volume: 100, muted: false },
];
let desktops = { names: ["", "Focus"], current: 0 };
let shelf = [{ path: "C:\\Users\\Alex\\Downloads\\halo-v3.1.zip", name: "halo-v3.1.zip", isDir: false }];
let mic = { available: true, name: "Microphone (Realtek(R) Audio)", muted: false, volume: 72, level: 0, inUse: [] as string[] };

function setAudio(patch: Partial<typeof audio>) {
  Object.assign(audio, patch);
  fireSoon("audio:state", { ...audio });
  return { ...audio };
}

function listTodos(list: string): Todo[] {
  if (!todos.has(list)) {
    const now = Date.now();
    todos.set(list, [
      { id: 1, listId: list, text: "Review H-14 screenshots", done: false, position: 0, createdAt: now },
      { id: 2, listId: list, text: "Merge glass tweaks", done: true, position: 1, createdAt: now },
      { id: 3, listId: list, text: "Book flights", done: false, position: 2, createdAt: now },
    ]);
  }
  return todos.get(list)!;
}

// ---------------------------------------------------------------- AI (canned answers)

const CANNED_ANSWER = `Here's your **afternoon at a glance**:

- **Next up:** *Halo design review* in 12 minutes (Zoom)
- **Weather:** 4 °C, clear — a light jacket is enough
- **System:** CPU is calm at ~22 %, battery 81 %

> Tip: say "focus for 30 minutes" and I'll mute notifications and start a Pomodoro.

\`\`\`
npm run preview:web
\`\`\``;

interface AiReq {
  messages?: { role: string; content: string }[];
  tools?: { name: string }[];
}

function lastUser(req: AiReq): string {
  const msgs = req.messages ?? [];
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "user") return msgs[i].content ?? "";
  return "";
}
function aiAnswer(req: AiReq) {
  const prompt = lastUser(req);
  const lastRole = req.messages?.[req.messages.length - 1]?.role;
  const wantsVolume = !!req.tools?.some((t) => t.name === "set_volume") && /volume|louder|quieter|\bson\b/i.test(prompt) && lastRole !== "tool";
  if (wantsVolume) {
    return {
      content: "",
      toolCalls: [{ id: "call_web_1", name: "set_volume", arguments: JSON.stringify({ percent: 30 }) }],
      model: "gpt-4o-mini",
      usage: { inputTokens: 212, outputTokens: 18 },
    };
  }
  const content = lastRole === "tool" ? "Done — volume is now **30 %**." : CANNED_ANSWER;
  return { content, toolCalls: [], model: "gpt-4o-mini", usage: { inputTokens: 240, outputTokens: Math.round(content.length / 4) } };
}

const cancelled = new Set<string>();
function aiStream({ request, streamId }: Args) {
  const response = aiAnswer(request ?? {});
  const chunks = response.content.match(/[\s\S]{1,6}/g) ?? [];
  let i = 0;
  const step = () => {
    if (cancelled.has(streamId)) return void fire("ai:done", { streamId, error: "ai.aborted: cancelled" });
    if (i < chunks.length) {
      fire("ai:delta", { streamId, delta: chunks[i++] });
      setTimeout(step, 30);
    } else fire("ai:done", { streamId, response });
  };
  setTimeout(step, 120);
  return null;
}

// ---------------------------------------------------------------- the table

const ok = () => null;

export const COMMANDS: Record<string, Handler> = {
  // settings / layout / windows
  get_settings: () => settings,
  update_settings: ({ settings: next }) => {
    settings = next;
    save("settings", settings);
    fireSoon("settings:changed", settings);
    return settings;
  },
  get_dock_layout: () => ({
    position: settings.position,
    dockHeight: { xs: 34, compact: 40, medium: 48, large: 58 }[settings.size] ?? 48,
    popoverSpace: 470,
    edgeMargin: settings.dockOffset,
    scaleFactor: window.devicePixelRatio || 1,
    monitorName: "\\\\.\\DISPLAY1",
  }),
  get_layout: () => layout,
  save_layout: ({ layout: next }) => {
    layout = next;
    save("layout", next);
    fireSoon("layout:changed", { source: "web-mock", layout: next });
    return null;
  },
  open_window: ({ label, tab }) => {
    const url = new URL(window.location.href);
    url.searchParams.set("window", label);
    if (tab) url.searchParams.set("tab", tab);
    else url.searchParams.delete("tab");
    console.info(`[web-mock] open_window ${label} → ${url.pathname}${url.search}`);
    if (params.get("popups") === "1") window.open(url.toString(), `halo-${label}`, "width=1000,height=680");
    return null;
  },
  close_window: ok,
  snap_dock_to_cursor: () => settings.position,
  set_dock_position: ({ position }) => {
    settings = { ...settings, position };
    fireSoon("dock:position-changed", position);
    return null;
  },
  set_taskbar_mode: ok,
  restore_taskbar_and_quit: ok,
  set_hit_regions: ok,
  set_glass_rect: ({ rect }) => glassRect(rect),
  overlay_ready: ok,
  get_glass_status: () => "live (web preview: synthetic wallpaper capture)",
  user_display_name: () => "Alex Morgan",
  set_menu_backdrop: ok,
  set_telemetry_demand: ok,
  check_for_update: () => null,
  search_hotkey_status: () => "off",
  set_win_key_search: ok,
  winkey_ack: ok,
  preview_window_animation: ok,

  // toasts
  push_toast: ({ spec }) => fireSoon("toast:push", spec),
  toast_take_pending: () => (params.get("window") === "toast" ? sampleToasts() : []),
  toast_idle: ok,
  notify_native: ok,

  // apps & windows
  list_apps: () => listApps(),
  get_app_icon: ({ key }) => appIcon(String(key)),
  activate_window: ok,
  genie_prepare: ok,
  set_dock_icon_rects: ok,
  get_app_window_previews: ({ appId }) =>
    listApps()
      .find((a) => a.id === appId)
      ?.windows.map((w) => ({ ...w, thumbnail: null })) ?? [],
  focus_app_window: ok,
  close_app_window: ok,
  end_app_task: ok,
  launch_app: ok,
  launch_new_window: ok,
  launch_app_admin: ok,
  uninstall_app: () => "settings",
  open_files_with: ok,
  pin_app: ok,
  unpin_app: ok,
  pin_paths: ({ paths }) => (paths as string[]).length,
  pick_program: () => null,
  open_target: ok,
  open_path: ok,
  search_installed_apps: ({ query }) => {
    const q = String(query).toLowerCase();
    const all = [
      ...FAKE_APPS.map((a) => ({ name: a.name, path: a.exe, kind: "shortcut" as const, folder: null })),
      { name: "Notepad", path: "C:\\Windows\\notepad.exe", kind: "app" as const, folder: null },
      { name: "Calculator", path: "shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", kind: "packaged" as const, folder: null },
      { name: "Settings", path: "shell:AppsFolder\\windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel", kind: "packaged" as const, folder: null },
      { name: "Outlook", path: "C:\\Program Files\\Microsoft Office\\root\\Office16\\OUTLOOK.EXE", kind: "shortcut" as const, folder: "Microsoft Office" },
    ];
    return q ? all.filter((a) => a.name.toLowerCase().includes(q)) : all.slice(0, 6);
  },
  complete_path: ({ query }) => {
    const q = String(query);
    if (!/^[a-z]:\\/i.test(q)) return [];
    return ["Users", "Program Files", "Windows"].map((n) => ({ path: `C:\\${n}`, name: n, isDir: true, exact: false }));
  },
  app_window_command: ok,
  set_live_thumbnails: ok,
  hung_apps: () => [],
  end_hung_app: ok,
  app_recent_files: () => recentFiles().slice(0, 3),
  browser_profiles: () => [
    { dir: "Default", name: "Alex" },
    { dir: "Profile 1", name: "Work" },
  ],
  launch_browser_profile: ok,

  // tray
  primary_button_down: () => false,
  get_tray_icons: () => trayIcons,
  tray_icon_action: () => "invoked",

  // audio
  audio_state: () => ({ ...audio }),
  audio_set_volume: ({ volume }) => setAudio({ volume, muted: false }),
  audio_step: ({ delta }) => setAudio({ volume: Math.max(0, Math.min(100, audio.volume + Number(delta))) }),
  audio_set_mute: ({ muted }) => setAudio({ muted: muted === null ? !audio.muted : muted }),
  audio_set_device: ({ id }) =>
    setAudio({ deviceId: id, deviceName: audio.devices.find((d) => d.id === id)?.name ?? audio.deviceName, devices: audio.devices.map((d) => ({ ...d, isDefault: d.id === id })) }),
  get_audio_sessions: () => appAudio,
  set_app_volume: ({ pid, volume }) => (appAudio = appAudio.map((a) => (a.pid === pid ? { ...a, volume } : a))),
  set_app_mute: ({ pid, muted }) => (appAudio = appAudio.map((a) => (a.pid === pid ? { ...a, muted } : a))),
  mic_state: () => mic,
  mic_set_mute: ({ muted }) => (mic = { ...mic, muted }),

  // display
  get_brightness: () => [{ id: "panel", name: "Built-in display", internal: true, percent: 70 }],
  set_brightness: ({ id, percent }) => ({ id, name: "Built-in display", internal: true, percent }),

  // media
  media_state: () => ({ ...media, positionAt: Date.now() }),
  media_command: ({ action }) => {
    if (action === "toggle" || action === "play" || action === "pause") {
      media.status = action === "pause" || (action === "toggle" && media.status === "Playing") ? "Paused" : "Playing";
      media.positionAt = Date.now();
      fireSoon("media:state", { ...media });
    }
    return null;
  },
  media_pause: ok,
  media_open_source: () => "spotify",
  media_seek: ({ positionMs }) => {
    Object.assign(media, { positionMs, positionAt: Date.now() });
    fireSoon("media:state", { ...media });
    return null;
  },
  media_frame_save: () => "frame-web.png",
  media_frame_delete: ok,

  // clipboard
  clipboard_list: () => clipboard,
  clipboard_paste: () => "pasted",
  clipboard_full_text: ({ id }) => clipboard.find((c) => c.id === id)?.text ?? null,
  clipboard_pin: ({ id, pinned }) => clipboard.map((c) => (c.id === id ? Object.assign(c, { pinned }) : c)),
  clipboard_delete: ({ id }) => clipboard.splice(0, clipboard.length, ...clipboard.filter((c) => c.id !== id)) && clipboard,
  clipboard_clear: () => (clipboard.splice(0), clipboard),

  // system
  system_details: () => ({
    cores: [34, 12, 51, 8, 22, 17, 40, 9, 28, 14, 33, 6],
    topMemory: [
      { name: "Google Chrome", bytes: 2.4e9, processes: 23 },
      { name: "Visual Studio Code", bytes: 1.3e9, processes: 11 },
      { name: "Discord", bytes: 6.1e8, processes: 6 },
    ],
    drives: [
      { root: "C:\\", freeGb: 281, totalGb: 953 },
      { root: "D:\\", freeGb: 1000, totalGb: 1863 },
    ],
    gpuName: "NVIDIA GeForce RTX 4070",
  }),
  clear_ram: () => 812_000_000,
  top_processes: () => ({
    cpu: [
      { name: "Google Chrome", percent: 9.4, processes: 23 },
      { name: "Visual Studio Code", percent: 6.1, processes: 11 },
      { name: "Halo", percent: 1.2, processes: 3 },
    ],
    memory: [
      { name: "Google Chrome", bytes: 2.4e9, processes: 23 },
      { name: "Visual Studio Code", bytes: 1.3e9, processes: 11 },
      { name: "Discord", bytes: 6.1e8, processes: 6 },
    ],
  }),
  recent_files: () => recentFiles(),
  open_recent: ok,
  sun_times: () => {
    const at = (h: number, m: number, plusDays = 0) => {
      const d = new Date();
      d.setDate(d.getDate() + plusDays);
      d.setHours(h, m, 0, 0);
      return d.getTime();
    };
    return {
      today: { sunrise: at(7, 9), sunset: at(16, 29), solarNoon: at(11, 49), polar: "" },
      tomorrow: { sunrise: at(7, 10, 1), sunset: at(16, 29, 1), solarNoon: at(11, 50, 1), polar: "" },
    };
  },
  get_screen_time: ({ day }) => ({
    day: day ?? new Date().toISOString().slice(0, 10),
    totalSeconds: 5 * 3600 + 23 * 60,
    hourly: Array.from({ length: 24 }, (_, h) => (h >= 9 && h <= new Date().getHours() ? 1200 + ((h * 977) % 2200) : 0)),
    topApps: [
      { app: "Visual Studio Code", domain: null, seconds: 2 * 3600 + 10 * 60 },
      { app: "Google Chrome", domain: "github.com", seconds: 3600 + 5 * 60 },
      { app: "Figma", domain: null, seconds: 47 * 60 },
    ],
  }),
  set_radio: ok,
  set_hotspot: ok,
  keyboard_layouts: () => [
    { hkl: 0x04090409, code: "ENG", name: "English (United States)", active: true },
    { hkl: 0x040c040c, code: "FRA", name: "Français (France)", active: false },
  ],
  set_keyboard_layout: ok,
  open_winx_item: ok,
  power_action: ok,
  usb_drives: () => [{ id: "USBSTOR\\Disk&Ven_SanDisk", letter: "E:", label: "SanDisk", freeBytes: 21e9, totalBytes: 64e9 }],
  usb_eject: ok,
  wifi_networks: () => [
    { ssid: "Halo-5G", signal: 92, secured: true, connected: true, saved: true },
    { ssid: "Cafe Lumen", signal: 61, secured: false, connected: false, saved: false },
    { ssid: "Neighbour-2.4", signal: 34, secured: true, connected: false, saved: false },
  ],
  wifi_connect: ok,
  wifi_disconnect: ok,
  bluetooth_devices: () => [
    { id: "bt-1", name: "WH-1000XM5", kind: "audio", connected: true, paired: true },
    { id: "bt-2", name: "MX Master 3S", kind: "mouse", connected: true, paired: true },
  ],
  bluetooth_nearby: () => [{ id: "bt-3", name: "Pixel 9", kind: "phone", connected: false, paired: false }],
  bluetooth_pair: ok,
  virtual_desktops: () => desktops,
  switch_desktop: ({ index, step }) => {
    if (index === null && step === null) desktops = { names: [...desktops.names, ""], current: desktops.names.length };
    else desktops = { ...desktops, current: index ?? Math.max(0, Math.min(desktops.names.length - 1, desktops.current + step)) };
    return desktops;
  },

  // providers / accounts / secrets
  get_providers: () => providers(),
  refresh_provider: ({ id }) => providers().find((p) => p.id === id) ?? { id, status: "unconfigured", data: null, error: null, fetchedAt: Date.now() },
  set_secret: ({ name, value }) => {
    if (value) secrets.add(name);
    else secrets.delete(name);
    return [...secrets];
  },
  get_secret_names: () => [...secrets],
  account_status: ({ provider }) => ({ provider, connected: provider === "claude", source: provider === "claude" ? "cli" : "none", cliInstalled: provider !== "gemini", detail: provider === "claude" ? "alex@example.com · Max" : null }),
  account_login: ok,
  geocode_city: ({ query }) => [
    { name: String(query) || "New York", country: "United States", admin: "New York", latitude: 40.7128, longitude: -74.006 },
    { name: "Paris", country: "France", admin: "Île-de-France", latitude: 48.8566, longitude: 2.3522 },
  ],
  search_mawaqit_mosques: () => [{ slug: "grande-mosquee-de-paris", name: "Grande Mosquée de Paris", location: "Paris" }],
  add_local_event: ok,
  delete_local_event: ok,

  // notes / todos / shelf
  get_note: ({ id }) => notes.get(id) ?? "",
  save_note: ({ id, content }) => {
    notes.set(id, content);
    return null;
  },
  list_todos: ({ list }) => listTodos(list),
  add_todo: ({ list, text }) => {
    const items = listTodos(list);
    items.push({ id: Date.now(), listId: list, text, done: false, position: items.length, createdAt: Date.now() });
    return items;
  },
  set_todo_done: ({ list, id, done }) => listTodos(list).map((t) => (t.id === id ? Object.assign(t, { done }) : t)),
  delete_todo: ({ list, id }) => (todos.set(list, listTodos(list).filter((t) => t.id !== id)), todos.get(list)),
  clear_done_todos: ({ list }) => (todos.set(list, listTodos(list).filter((t) => !t.done)), todos.get(list)),
  shelf_list: () => shelf,
  shelf_add: ({ paths }) => (shelf = [...shelf, ...(paths as string[]).map((p) => ({ path: p, name: p.split("\\").pop() ?? p, isDir: false }))]),
  shelf_remove: ({ path }) => (shelf = path === null ? [] : shelf.filter((s) => s.path !== path)),
  shelf_open: ok,
  shelf_copy: ok,
  shelf_drag: ok,
  export_recipe: ({ name }) => `C:\\Users\\Alex\\AppData\\Roaming\\halo\\recipes\\${name}.json`,

  // diagnostics
  open_bug_report: ok,
  bug_report_snapshot: () => ({ app: "Halo 3.0.0 (web preview)", os: "Windows 11 23H2 (mock)", settings: { theme: settings.theme, language: settings.language }, errors: [] }),
  save_bug_report: () => "C:\\Users\\Alex\\Downloads\\halo-report.txt",
  report_client_error: ok,
  report_action: ok,

  // ---------------------------------------------------------------- Halo smart features
  smart_get: ({ ns }) => smart.get(ns) ?? null,
  smart_set: ({ ns, value }) => {
    smart.set(ns, value);
    save("smart", Object.fromEntries(smart));
    fireSoon("smart:changed", { ns });
    return null;
  },
  ai_status: () => ({ configured: true, provider: "openai", model: "gpt-4o-mini" }),
  ai_set_key: ({ provider, key }) => {
    if (key) secrets.add(provider);
    else secrets.delete(provider);
    return null;
  },
  ai_list_models: ({ provider }) =>
    ({
      openai: ["gpt-4o-mini", "gpt-4o", "o4-mini"],
      anthropic: ["claude-3-5-haiku-latest", "claude-sonnet-4-5"],
      gemini: ["gemini-2.0-flash", "gemini-2.5-pro"],
      ollama: ["llama3.2", "qwen2.5:7b"],
    })[provider as string] ?? ["default"],
  ai_test: () => "ok: gpt-4o-mini answered in 412 ms",
  ai_complete: ({ request }) => aiAnswer(request ?? {}),
  ai_stream: aiStream,
  ai_cancel: ({ streamId }) => {
    cancelled.add(streamId);
    return null;
  },
  get_context: () => context(),
};

function recentFiles() {
  const now = Date.now();
  return [
    { path: "C:\\Users\\Alex\\Documents\\Halo roadmap.docx", name: "Halo roadmap.docx", isDir: false, openedAt: now - 300_000 },
    { path: "C:\\Users\\Alex\\Pictures\\Screenshots", name: "Screenshots", isDir: true, openedAt: now - 1_800_000 },
    { path: "C:\\Users\\Alex\\Downloads\\invoice-0412.pdf", name: "invoice-0412.pdf", isDir: false, openedAt: now - 7_200_000 },
    { path: "C:\\dev\\halo\\README.md", name: "README.md", isDir: false, openedAt: now - 86_400_000 },
  ];
}

// ---------------------------------------------------------------- dispatch

const warned = new Set<string>();
/** Names the page called with no table entry (read by scripts/screenshots.mjs). */
export const unknownCommands: string[] = [];
/** Test hook (scripts/screenshots.mjs): `__haloMock.fire("search:summon", "dock")` plays a backend event. */
(window as unknown as { __haloMock: unknown }).__haloMock = { unknownCommands, commands: Object.keys(COMMANDS), fire };

export async function dispatch(cmd: string, args: unknown, options?: unknown): Promise<unknown> {
  const handler = COMMANDS[cmd];
  if (!handler) {
    if (!warned.has(cmd)) {
      warned.add(cmd);
      unknownCommands.push(cmd);
      console.warn(`[web-mock] no mock for command "${cmd}" — returning null. Add it to dev/web-mock/commands.ts.`);
    }
    return null;
  }
  const result = await handler((args && typeof args === "object" && !ArrayBuffer.isView(args) && !Array.isArray(args) ? args : {}) as Args, options);
  // Structured clone, like a real IPC round trip (callers must not share our state objects).
  return result === undefined ? null : JSON.parse(JSON.stringify(result));
}
