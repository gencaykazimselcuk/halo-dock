// Registry of the tools the assistant can call. Built-ins register via
// `registerBuiltinTools()` in ./tools/index.ts (H-04); features may also register their own.

import type { AiToolDef } from "./ai";

export interface HaloTool {
  def: AiToolDef;
  risky?: boolean;
  run(args: Record<string, unknown>): Promise<string>;
}

const tools = new Map<string, HaloTool>();

export function registerTool(tool: HaloTool): void {
  tools.set(tool.def.name, tool);
}

export function listTools(): HaloTool[] {
  return [...tools.values()];
}

export function getTool(name: string): HaloTool | undefined {
  return tools.get(name);
}

export async function runTool(name: string, argsJson: string): Promise<string> {
  const tool = tools.get(name);
  if (!tool) throw new Error(`tool.unknown: ${name}`);
  let args: unknown;
  try {
    args = argsJson.trim() === "" ? {} : JSON.parse(argsJson);
  } catch (e) {
    throw new Error(`tool.badArgs: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    throw new Error("tool.badArgs: arguments must be a JSON object");
  }
  return tool.run(args as Record<string, unknown>);
}
