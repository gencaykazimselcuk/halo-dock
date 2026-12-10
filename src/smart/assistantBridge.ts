// Cross-feature entry points into the Ask Halo assistant (H-03). Search (H-11) and automations (H-08) call these;
// they never import the assistant UI directly.

import { emit } from "@tauri-apps/api/event";
import { runToolLoop } from "../components/smart/assistant/engine";

export interface OpenAssistantOptions {
  prompt?: string;
  autoSend?: boolean;
}

/** Open the assistant panel (any window), optionally pre-filled / auto-sent. The main dock shows it. */
export async function openAssistant(opts: OpenAssistantOptions = {}): Promise<void> {
  await emit("assistant:open", opts);
}

/**
 * Run a prompt headlessly (no UI) through the same tool-calling loop as the panel and return the final text.
 * Risky tools never run here: the model is told they were skipped. Rejects with the AI error string
 * ("ai.notConfigured: …") like aiComplete.
 */
export async function runAssistantPrompt(prompt: string): Promise<string> {
  const result = await runToolLoop([{ role: "user", content: prompt }], { purpose: "automation", stream: false });
  return result.text;
}
