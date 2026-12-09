// Smart-feature startup, called once from the dock window (src/App.tsx). Returns a cleanup; each
// feature adds its own one-line start call here.

import { registerBuiltinTools } from "./tools/index";
import { startPredict } from "./predict/engine";

export function startSmart(): () => void {
  registerBuiltinTools();
  const stopPredict = startPredict();
  return () => {
    stopPredict();
  };
}
