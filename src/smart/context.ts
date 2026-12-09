// Ambient context contract (see src-tauri/src/smart/context.rs). H-06 fills in real values.

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import type { ContextState } from "./types";

export function getContext(): Promise<ContextState> {
  return invoke<ContextState>("get_context");
}

export function onContext(cb: (ctx: ContextState) => void): Promise<UnlistenFn> {
  return listen<ContextState>("context:changed", (e) => cb(e.payload));
}

export function useHaloContext(): ContextState | null {
  const [ctx, setCtx] = useState<ContextState | null>(null);
  useEffect(() => {
    let alive = true;
    void getContext().then((c) => {
      if (alive) setCtx(c);
    });
    const unlisten = onContext(setCtx);
    return () => {
      alive = false;
      void unlisten.then((off) => off());
    };
  }, []);
  return ctx;
}
