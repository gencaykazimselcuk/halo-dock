// Namespaced smart settings, persisted in the backend kv table under `smart.<ns>` (see
// src-tauri/src/smart/store.rs). Feature preferences live here, not in the Settings struct.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export async function getSmart<T>(ns: string, fallback: T): Promise<T> {
  const stored = await invoke<unknown>("smart_get", { ns });
  if (stored === null || stored === undefined) return fallback;
  if (isPlainObject(stored) && isPlainObject(fallback)) return { ...fallback, ...stored } as T;
  return stored as T;
}

export async function setSmart<T>(ns: string, value: T): Promise<void> {
  await invoke("smart_set", { ns, value });
}

export function useSmart<T>(ns: string, fallback: T): [T, (next: T) => Promise<void>] {
  const [value, setValue] = useState<T>(fallback);
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  useEffect(() => {
    let alive = true;
    const reload = () =>
      getSmart<T>(ns, fallbackRef.current).then((v) => {
        if (alive) setValue(v);
      });
    void reload();
    const unlisten = listen<{ ns: string }>("smart:changed", (e) => {
      if (e.payload?.ns === ns) void reload();
    });
    return () => {
      alive = false;
      void unlisten.then((off) => off());
    };
  }, [ns]);
  return [value, (next: T) => setSmart(ns, next)];
}
