// App & window tools: the launcher index (search_installed_apps) and the dock's window list.

import { ipc } from "../../lib/ipc";
import type { AppHit } from "../../types/halo";
import { badArgs, int, json, reqStr, str, type ToolRun } from "./util";

/** Paths the launcher index returned to the assistant: `open_app {id}` accepts only these. */
const seen = new Set<string>();

function remember(hits: AppHit[]): AppHit[] {
  for (const h of hits) seen.add(h.path.toLowerCase());
  return hits;
}

async function search(query: string): Promise<AppHit[]> {
  return remember(await ipc.searchInstalledApps(query));
}

async function allWindows() {
  const apps = await ipc.listApps();
  return apps.flatMap((app) =>
    app.windows.map((w) => ({ id: w.hwnd, app: app.name, title: w.title, active: w.isActive, minimized: w.isMinimized })),
  );
}

export const appsTools = {
  search_apps: async (args) => {
    const query = reqStr(args, "query", 200);
    const limit = int(args, "limit", { min: 1, max: 20 }) ?? 8;
    const hits = (await search(query)).slice(0, limit);
    if (!hits.length) return `No installed app matches "${query}".`;
    return json(hits.map((h) => ({ id: h.path, name: h.name, kind: h.kind })));
  },

  open_app: async (args) => {
    const id = str(args, "id", { max: 1000 });
    const query = str(args, "query", { max: 200 });
    if (!id && !query) badArgs('pass "query" (app name) or "id" (from search_apps)');
    let hit: AppHit | undefined;
    if (id) {
      if (!seen.has(id.toLowerCase())) {
        // Not returned by search_apps in this session: look it up again by name before trusting it.
        const name = query ?? id.split(/[\\/]/).pop()?.replace(/\.(lnk|exe|url)$/i, "") ?? "";
        hit = name ? (await search(name)).find((h) => h.path.toLowerCase() === id.toLowerCase()) : undefined;
        if (!hit) return `Refused: "${id}" is not in the app index. Use search_apps to find the app first.`;
      } else hit = { name: query ?? id, path: id, kind: "app", folder: null };
    } else {
      hit = (await search(query as string))[0];
      if (!hit) return `No installed app matches "${query}"; nothing was launched.`;
    }
    await ipc.launchApp(hit.path);
    return `Launched ${hit.name}.`;
  },

  list_windows: async () => {
    const windows = await allWindows();
    if (!windows.length) return "No app windows are open.";
    return json(windows);
  },

  focus_window: async (args) => {
    const id = int(args, "id");
    const title = str(args, "title", { max: 300 })?.toLowerCase();
    if (id === undefined && !title) badArgs('pass "id" (from list_windows) or "title"');
    const windows = await allWindows();
    const target =
      id !== undefined
        ? windows.find((w) => w.id === id)
        : (windows.find((w) => w.title.toLowerCase() === title) ??
          windows.find((w) => w.title.toLowerCase().includes(title as string)) ??
          windows.find((w) => w.app.toLowerCase().includes(title as string)));
    if (!target) return `No open window matches ${id !== undefined ? `id ${id}` : `"${title}"`}.`;
    await ipc.focusAppWindow(target.id);
    return `Focused "${target.title || target.app}" (${target.app}).`;
  },
} satisfies Record<string, ToolRun>;
