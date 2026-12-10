// Smart-feature startup, called once from the dock window (src/App.tsx). Returns a cleanup; each
// feature adds its own one-line start call here.

import { registerBuiltinTools } from "./tools/index";
import { startRuleEngine } from "./automations/engine";
import { startReminders } from "./reminders";
import { startPredict } from "./predict/engine";
import { startAssistant } from "../components/smart/assistant/start";

export function startSmart(): () => void {
  registerBuiltinTools();
  startRuleEngine(); // H-08 context automations (idempotent; lives as long as the dock window)
  startReminders();
  const stopPredict = startPredict();
  const stopAssistant = startAssistant();
  return () => {
    stopAssistant();
    stopPredict();
  };
}
