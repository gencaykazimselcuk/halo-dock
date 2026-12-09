// The Ask Halo tool-calling loop, shared by the panel (streaming, risky tools confirmed inline) and the headless
// `runAssistantPrompt` (no UI: risky tools are skipped). No React here.

import { aiComplete, aiStream, type AiMessage, type AiPurpose, type AiRequest, type AiToolCall } from "../../../smart/ai";
import { getContext } from "../../../smart/context";
import { getTool, listTools, runTool, type HaloTool } from "../../../smart/tools";
import { LANGUAGES, getLang, getLocale } from "../../../i18n";

/** Model calls per turn; the last one is sent without tools so the model has to answer. */
export const MAX_ROUNDS = 6;
/** A tool result longer than this is cut before it goes back to the model. */
const MAX_TOOL_RESULT = 6000;

export type ToolStatus = "waiting" | "running" | "ok" | "error" | "denied" | "skipped";

export interface LoopHooks {
  purpose: AiPurpose;
  stream: boolean;
  signal?: AbortSignal;
  /** Streaming text of the current round. */
  onDelta?: (delta: string) => void;
  /** A round finished: the assistant message (with any tool calls) as it goes into the history. */
  onAssistant?: (msg: AiMessage) => void;
  /** Every tool call ends with a final status (ok / error / denied / skipped), even on abort. */
  onTool?: (call: AiToolCall, status: ToolStatus, result?: string) => void;
  /** Risky tools: resolve true to run. Without it (headless) risky tools are skipped. */
  confirm?: (call: AiToolCall, tool: HaloTool) => Promise<boolean>;
}

export interface LoopResult {
  text: string;
  /** Everything the turn added after the given history (assistant + tool messages). */
  messages: AiMessage[];
  hitLimit: boolean;
}

export const ABORTED = "ai.aborted: stopped by the user";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => window.setTimeout(() => r(null), ms))]);
}

export async function buildSystemPrompt(headless = false): Promise<string> {
  const lang = getLang();
  const language = LANGUAGES.find((l) => l.id === lang)?.label ?? "English";
  const now = new Date();
  let when: string;
  try {
    when = now.toLocaleString(getLocale(), { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    when = now.toString();
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ctx = await withTimeout(getContext(), 400);
  const tools = listTools();
  const lines = [
    "You are Halo, a helpful assistant built into the user's Windows dock (the Halo app).",
    "Be concise and friendly: short paragraphs, a list when it helps. You may use light Markdown (bold, inline code, code blocks, lists, links).",
    `Reply in ${language} (language code "${lang}") unless the user explicitly asks for another language.`,
    `Current local date and time: ${when} (ISO ${now.toISOString()}, time zone ${zone}).`,
  ];
  if (ctx?.foregroundExe) {
    lines.push(`The app in the foreground is ${ctx.foregroundExe}${ctx.foregroundTitle ? ` (window title: "${ctx.foregroundTitle.slice(0, 160)}")` : ""}.`);
  }
  if (tools.length) {
    lines.push(
      "You can act on this PC with the provided tools. Call a tool only when it helps, with valid JSON arguments.",
      "Never invent tool results: report exactly what a tool returned. If a tool fails, is denied or is skipped, say so plainly.",
      "If no tool can do what the user asks, say you can't do that yet instead of pretending.",
    );
    if (headless) lines.push("You run in the background: tools that change things on the PC need the user's confirmation and will be skipped.");
  } else {
    lines.push("No tools are available right now: you can answer questions but cannot act on the PC. If asked to do something, say so honestly; never pretend you did it.");
  }
  return lines.join("\n");
}

function abortError(signal?: AbortSignal): void {
  if (signal?.aborted) throw ABORTED;
}

function clip(text: string): string {
  return text.length > MAX_TOOL_RESULT ? `${text.slice(0, MAX_TOOL_RESULT)}\n…(truncated)` : text;
}

async function execute(call: AiToolCall, hooks: LoopHooks): Promise<string> {
  const tool = getTool(call.name);
  if (hooks.signal?.aborted) {
    const r = "Cancelled: the user stopped the assistant.";
    hooks.onTool?.(call, "skipped", r);
    return r;
  }
  if (tool?.risky) {
    if (!hooks.confirm) {
      const r = `Skipped: "${call.name}" changes things on the PC and needs the user's confirmation in the Ask Halo panel; it cannot run in the background.`;
      hooks.onTool?.(call, "skipped", r);
      return r;
    }
    hooks.onTool?.(call, "waiting");
    const ok = await hooks.confirm(call, tool);
    if (!ok || hooks.signal?.aborted) {
      const r = hooks.signal?.aborted ? "Cancelled: the user stopped the assistant." : "The user denied this action. Do not retry it unless they ask.";
      hooks.onTool?.(call, hooks.signal?.aborted ? "skipped" : "denied", r);
      return r;
    }
  }
  hooks.onTool?.(call, "running");
  try {
    const result = clip(String(await runTool(call.name, call.arguments ?? "")));
    hooks.onTool?.(call, "ok", result);
    return result || "(done, no output)";
  } catch (e) {
    const r = `Error: ${e instanceof Error ? e.message : String(e)}`;
    hooks.onTool?.(call, "error", r);
    return r;
  }
}

/** One user turn: model, tools, model … until it answers without tool calls (at most MAX_ROUNDS model calls). */
export async function runToolLoop(history: AiMessage[], hooks: LoopHooks): Promise<LoopResult> {
  const system: AiMessage = { role: "system", content: await buildSystemPrompt(!hooks.confirm) };
  const defs = listTools().map((t) => t.def);
  const added: AiMessage[] = [];
  let text = "";
  for (let round = 0; round < MAX_ROUNDS; round++) {
    abortError(hooks.signal);
    const last = round === MAX_ROUNDS - 1;
    const req: AiRequest = { messages: [system, ...history, ...added], purpose: hooks.purpose };
    if (defs.length && !last) req.tools = defs;
    const res = hooks.stream ? await aiStream(req, (d) => hooks.onDelta?.(d), hooks.signal) : await aiComplete(req);
    text = res.content ?? "";
    const calls = last ? [] : (res.toolCalls ?? []);
    const msg: AiMessage = calls.length ? { role: "assistant", content: text, toolCalls: calls } : { role: "assistant", content: text };
    added.push(msg);
    hooks.onAssistant?.(msg);
    if (!calls.length) return { text, messages: added, hitLimit: last && (res.toolCalls ?? []).length > 0 };
    for (const call of calls) {
      added.push({ role: "tool", content: await execute(call, hooks), toolCallId: call.id });
    }
  }
  return { text, messages: added, hitLimit: true };
}
