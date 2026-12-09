// Localized labels for tool calls shown in the UI (assistant transcript, confirmation of risky tools).

import { getLang, translateDynamic } from "../../i18n";

/** "Change the volume" for `set_volume`; the raw name for tools registered without a label. */
export function toolLabel(name: string): string {
  return translateDynamic(getLang(), `tools.${name}`, name);
}

/** "Allow Halo to show a file or folder?" — asked before a `risky` tool runs. */
export function toolConfirmText(name: string): string {
  const action = toolLabel(name);
  return translateDynamic(getLang(), "tools.confirm", `Allow Halo to ${action}?`, { action: action.charAt(0).toLowerCase() + action.slice(1) });
}
