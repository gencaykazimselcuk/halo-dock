// The AI client contract. Providers are implemented backend-side (H-01); these functions are the stable
// surface every Halo feature calls. Errors are strings like "ai.notConfigured: ..." — use isAiError.

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type AiRole = "system" | "user" | "assistant" | "tool";
export interface AiToolCall {
  id: string;
  name: string;
  arguments: string;
}
export interface AiMessage {
  role: AiRole;
  content: string;
  toolCallId?: string;
  toolCalls?: AiToolCall[];
}
export interface AiToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export type AiPurpose = "assistant" | "clipboard" | "search" | "briefing" | "automation";
export interface AiRequest {
  messages: AiMessage[];
  tools?: AiToolDef[];
  temperature?: number;
  maxTokens?: number;
  purpose?: AiPurpose;
}
export interface AiResponse {
  content: string;
  toolCalls: AiToolCall[];
  model: string;
  usage?: { inputTokens: number; outputTokens: number };
}
export type AiProviderKind = "openai" | "anthropic" | "gemini" | "ollama" | "openrouter" | "groq" | "custom";
export interface AiStatus {
  configured: boolean;
  provider: AiProviderKind | null;
  model: string | null;
}
/** Stored via the smart store under ns "ai". */
export interface AiPrefs {
  provider: AiProviderKind;
  model: string;
  baseUrl: string;
  enabled: Record<AiPurpose, boolean>;
}
export const DEFAULT_AI_PREFS: AiPrefs = {
  provider: "openai",
  model: "gpt-4o-mini",
  baseUrl: "",
  enabled: { assistant: true, clipboard: true, search: true, briefing: true, automation: true },
};

export function aiComplete(req: AiRequest): Promise<AiResponse> {
  return invoke<AiResponse>("ai_complete", { request: req });
}

interface AiDelta {
  streamId: string;
  delta: string;
}
interface AiDone {
  streamId: string;
  response?: AiResponse;
  error?: string;
}

export async function aiStream(req: AiRequest, onDelta: (text: string) => void, signal?: AbortSignal): Promise<AiResponse> {
  const streamId = crypto.randomUUID();
  let settled = false;
  const unlisteners: UnlistenFn[] = [];
  const unlistenAll = () => {
    for (const off of unlisteners.splice(0)) off();
  };
  const done = deferred<AiDone>();
  try {
    unlisteners.push(
      await listen<AiDelta>("ai:delta", (e) => {
        if (e.payload?.streamId === streamId) onDelta(e.payload.delta);
      }),
      await listen<AiDone>("ai:done", (e) => {
        if (e.payload?.streamId !== streamId) return;
        settled = true;
        done.resolve(e.payload);
      }),
    );
    const onAbort = () => {
      void invoke("ai_cancel", { streamId }).catch(() => undefined);
      if (!settled) {
        settled = true;
        done.resolve({ streamId, error: "ai.aborted: stream aborted" });
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      void invoke("ai_stream", { request: req, streamId }).catch((e) => {
        if (!settled) {
          settled = true;
          done.resolve({ streamId, error: String(e) });
        }
      });
      const result = await done.promise;
      if (result.error) throw result.error;
      if (!result.response) throw "ai.empty: stream ended without a response";
      return result.response;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  } finally {
    unlistenAll();
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

export function aiStatus(): Promise<AiStatus> {
  return invoke<AiStatus>("ai_status");
}

export function aiSetKey(provider: AiProviderKind, key: string | null): Promise<void> {
  return invoke("ai_set_key", { provider, key });
}

export function aiListModels(provider: AiProviderKind): Promise<string[]> {
  return invoke<string[]>("ai_list_models", { provider });
}

export function aiTest(): Promise<string> {
  return invoke<string>("ai_test");
}

/** Backend errors are strings like "ai.notConfigured: ..."; match on the prefix. */
export function isAiError(e: unknown, code: string): boolean {
  return typeof e === "string" && e.startsWith(code);
}
