// Cross-feature entry points into the Ask Halo assistant (H-03 implements the panel side).
// Search (H-11) and automations (H-08) call these; they never import the assistant UI directly.

import { emit } from "@tauri-apps/api/event";
import { aiComplete } from "./ai";

export interface OpenAssistantOptions {
  prompt?: string;
  autoSend?: boolean;
}

/** Open the assistant panel (any window), optionally pre-filled / auto-sent. */
export async function openAssistant(opts: OpenAssistantOptions = {}): Promise<void> {
  await emit("assistant:open", opts);
}

/** Run a prompt headlessly (no UI) and return the final text. H-03 upgrades this to the tool-calling loop. */
export async function runAssistantPrompt(prompt: string): Promise<string> {
  const res = await aiComplete({ messages: [{ role: "user", content: prompt }], purpose: "automation" });
  return res.content;
}
