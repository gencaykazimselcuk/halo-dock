// Media session tools (Windows' global media controls).

import { ipc } from "../../lib/ipc";
import { json, oneOf, type ToolRun } from "./util";

const ACTIONS = ["play", "pause", "toggle", "next", "previous"] as const;

export const mediaTools = {
  media_control: async (args) => {
    const action = oneOf(args, "action", ACTIONS, { required: true }) as (typeof ACTIONS)[number];
    const state = await ipc.mediaState();
    if (!state.available) return "Nothing is playing: no media session is open.";
    if (action === "next" && !state.canNext) return `${state.sourceApp || "The player"} cannot skip to the next track.`;
    if (action === "previous" && !state.canPrevious) return `${state.sourceApp || "The player"} cannot go to the previous track.`;
    await ipc.mediaCommand(action);
    const what = state.title ? ` (${state.title}${state.artist ? ` — ${state.artist}` : ""})` : "";
    return `Sent "${action}" to ${state.sourceApp || "the media player"}${what}.`;
  },

  get_now_playing: async () => {
    const s = await ipc.mediaState();
    if (!s.available) return "Nothing is playing: no media session is open.";
    return json({
      title: s.title,
      artist: s.artist || undefined,
      album: s.album || undefined,
      status: s.status || "Unknown",
      app: s.sourceApp || undefined,
      durationSec: s.durationMs ? Math.round(s.durationMs / 1000) : undefined,
    });
  },
} satisfies Record<string, ToolRun>;
