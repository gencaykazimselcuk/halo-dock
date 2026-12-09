// Built-in assistant tool definitions as plain data (no imports): the runtime files in this folder
// implement them by name, and scripts/check-tools.mjs validates them under plain Node.
// `risky: true` = the assistant must ask the user before running the tool.

export interface ToolDefData {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  risky: boolean;
}

/** Kept in sync with THEME_ORDER (src/engine/ThemeEngine.ts) by scripts/check-tools.mjs. */
export const THEME_IDS = [
  "halo", "halo-light", "liquid-glass", "matte-glass", "white", "beige",
  "obsidian", "cobalt", "purple", "teal", "frost", "rose", "orange", "cerulean", "black", "transparent",
];

/** Folders the backend opens by name (commands.rs `open_target`). */
export const KNOWN_FOLDERS = ["downloads", "documents", "desktop", "screenshots", "recent", "recycle-bin"];

const none = { type: "object", properties: {}, required: [] };
const onOff = (what: string) => ({
  type: "object",
  properties: { on: { type: "boolean", description: `true to turn ${what} on, false to turn it off.` } },
  required: ["on"],
});
const percent = (what: string) => ({
  type: "object",
  properties: { percent: { type: "integer", minimum: 0, maximum: 100, description: `${what}, 0 to 100.` } },
  required: ["percent"],
});

export const TOOL_DEFS = [
  // ---------------------------------------------------------------- apps & windows
  {
    name: "search_apps",
    description: "Search the installed apps (Start menu, desktop shortcuts, Store apps) by name. Returns up to `limit` matches with an `id` usable by open_app.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "App name or part of it, e.g. \"spotify\"." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Maximum results (default 8)." },
      },
      required: ["query"],
    },
    risky: false,
  },
  {
    name: "open_app",
    description: "Launch an installed app. Pass `query` (app name: the best match from the app index is launched) or `id` (from search_apps). Refuses apps that are not in the app index.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "App name, e.g. \"notepad\"." },
        id: { type: "string", description: "An `id` returned by search_apps." },
      },
      required: [],
    },
    risky: false,
  },
  {
    name: "list_windows",
    description: "List the open app windows (id, app name, title, active, minimized). Use the id with focus_window.",
    parameters: none,
    risky: false,
  },
  {
    name: "focus_window",
    description: "Bring an open window to the front. Pass `id` (from list_windows) or `title` (case-insensitive match on the window title or app name).",
    parameters: {
      type: "object",
      properties: {
        id: { type: "integer", description: "Window id from list_windows." },
        title: { type: "string", description: "Part of the window title or the app name." },
      },
      required: [],
    },
    risky: false,
  },
  // ---------------------------------------------------------------- media
  {
    name: "media_control",
    description: "Control the music / video currently playing on this PC (Spotify, browser, etc.): play, pause, toggle play/pause, next or previous track.",
    parameters: {
      type: "object",
      properties: { action: { type: "string", enum: ["play", "pause", "toggle", "next", "previous"], description: "What to do." } },
      required: ["action"],
    },
    risky: false,
  },
  {
    name: "get_now_playing",
    description: "Get the track currently playing on this PC: title, artist, album, playback status and source app.",
    parameters: none,
    risky: false,
  },
  // ---------------------------------------------------------------- system
  {
    name: "get_volume",
    description: "Get the system output volume (0-100), whether it is muted, and the output device name.",
    parameters: none,
    risky: false,
  },
  {
    name: "set_volume",
    description: "Set the system output volume to an absolute percentage (0-100).",
    parameters: percent("Volume"),
    risky: false,
  },
  {
    name: "set_mute",
    description: "Mute (on=true) or unmute (on=false) the system output volume.",
    parameters: onOff("mute"),
    risky: false,
  },
  {
    name: "set_brightness",
    description: "Set the screen brightness to a percentage (0-100) on every display that supports it (laptop panel, DDC/CI monitors).",
    parameters: percent("Brightness"),
    risky: false,
  },
  {
    name: "set_do_not_disturb",
    description: "Turn Halo's Do Not Disturb on or off (silences Halo's own toasts and alerts).",
    parameters: onOff("Do Not Disturb"),
    risky: false,
  },
  {
    name: "set_theme",
    description: "Change the Halo dock theme (look of the bar).",
    parameters: {
      type: "object",
      properties: { theme: { type: "string", enum: THEME_IDS, description: "Theme id." } },
      required: ["theme"],
    },
    risky: false,
  },
  {
    name: "set_eco_mode",
    description: "Turn Halo's eco mode on or off (lighter glass effects and slower sampling for low-end PCs).",
    parameters: onOff("eco mode"),
    risky: false,
  },
  {
    name: "set_auto_hide",
    description: "Turn dock auto-hide on (the dock slides away until the cursor reaches the screen edge) or off (always visible).",
    parameters: onOff("auto-hide"),
    risky: false,
  },
  {
    name: "get_system_info",
    description: "Get live PC stats: CPU %, RAM used/total, battery % and charging, disk free/total, network type, GPU.",
    parameters: none,
    risky: false,
  },
  // ---------------------------------------------------------------- productivity
  {
    name: "add_todo",
    description: "Add a task to the user's Halo todo list (the Todos widget).",
    parameters: {
      type: "object",
      properties: { text: { type: "string", minLength: 1, maxLength: 500, description: "The task." } },
      required: ["text"],
    },
    risky: false,
  },
  {
    name: "list_todos",
    description: "List the tasks in the user's Halo todo list (id, text, done). Open tasks only unless include_done is true.",
    parameters: {
      type: "object",
      properties: { include_done: { type: "boolean", description: "Also list completed tasks (default false)." } },
      required: [],
    },
    risky: false,
  },
  {
    name: "complete_todo",
    description: "Mark a task of the Halo todo list as done (or not done with done=false). Get the id from list_todos.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "integer", description: "Task id from list_todos." },
        done: { type: "boolean", description: "false to reopen the task (default true)." },
      },
      required: ["id"],
    },
    risky: false,
  },
  {
    name: "add_note",
    description: "Append a line of text to the Halo assistant notes (a notepad kept by Halo). Read them back with get_notes.",
    parameters: {
      type: "object",
      properties: { text: { type: "string", minLength: 1, maxLength: 2000, description: "Text to append." } },
      required: ["text"],
    },
    risky: false,
  },
  {
    name: "get_notes",
    description: "Read the Halo assistant notes written with add_note (most recent at the end).",
    parameters: none,
    risky: false,
  },
  // ---------------------------------------------------------------- info
  {
    name: "get_calendar",
    description: "Get the user's calendar events (title, start, end, all-day, location) for today, tomorrow or the next 7 days.",
    parameters: {
      type: "object",
      properties: { range: { type: "string", enum: ["today", "tomorrow", "week"], description: "Which period (default today)." } },
      required: [],
    },
    risky: false,
  },
  {
    name: "get_weather",
    description: "Get the current weather for the user's configured city: temperature, condition, today's high/low, next hours and next days.",
    parameters: none,
    risky: false,
  },
  {
    name: "get_datetime",
    description: "Get the current local date, time, weekday and time zone of this PC.",
    parameters: none,
    risky: false,
  },
  // ---------------------------------------------------------------- web & files
  {
    name: "open_url",
    description: "Open a web page in the default browser. Only http:// and https:// URLs are allowed.",
    parameters: {
      type: "object",
      properties: { url: { type: "string", description: "Full URL, e.g. https://example.com." } },
      required: ["url"],
    },
    risky: false,
  },
  {
    name: "web_search",
    description: "Search the web: opens the default browser on a search results page for the query.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", minLength: 1, description: "What to search for." } },
      required: ["query"],
    },
    risky: false,
  },
  {
    name: "open_folder",
    description: "Open a well-known folder in File Explorer: downloads, documents, desktop, screenshots, recent files or the recycle bin.",
    parameters: {
      type: "object",
      properties: { folder: { type: "string", enum: KNOWN_FOLDERS, description: "Which folder." } },
      required: ["folder"],
    },
    risky: false,
  },
  {
    name: "open_path",
    description: "Show an arbitrary local file or folder in File Explorer (a folder is opened, a file is selected, never run). Use open_folder for well-known folders.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Absolute local path, e.g. C:\\Users\\me\\Projects. %VARS% and ~ are expanded." } },
      required: ["path"],
    },
    risky: true,
  },
] as const satisfies readonly ToolDefData[];

export type ToolName = (typeof TOOL_DEFS)[number]["name"];

/** Every tool name, for cross-checks. */
export const TOOL_NAMES: string[] = TOOL_DEFS.map((d) => d.name);
