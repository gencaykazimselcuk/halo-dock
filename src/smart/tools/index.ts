// Built-in Halo tools, registered by startSmart(). Definitions are plain data in ./defs.ts; each domain
// file implements its tools by name, and every definition must have exactly one implementation.

import { registerTool } from "../tools";
import { errorMessage } from "../../lib/ipc";
import { TOOL_DEFS, type ToolName } from "./defs";
import type { ToolRun } from "./util";
import { appsTools } from "./apps";
import { mediaTools } from "./media";
import { systemTools } from "./system";
import { productivityTools } from "./productivity";
import { infoTools } from "./info";
import { webTools } from "./web";

const IMPLEMENTATIONS = {
  ...appsTools,
  ...mediaTools,
  ...systemTools,
  ...productivityTools,
  ...infoTools,
  ...webTools,
} satisfies Record<ToolName, ToolRun>;

export function registerBuiltinTools(): void {
  for (const def of TOOL_DEFS) {
    const impl: ToolRun = IMPLEMENTATIONS[def.name];
    // Tauri rejects with plain strings: callers always get an Error.
    const run: ToolRun = (args) => impl(args).catch((e: unknown) => Promise.reject(e instanceof Error ? e : new Error(errorMessage(e))));
    registerTool({
      def: { name: def.name, description: def.description, parameters: def.parameters as Record<string, unknown> },
      risky: def.risky,
      run,
    });
  }
}
