// Mock of `@tauri-apps/api/core` for the browser preview (vite.web.config.ts aliases it here).
import { dispatch } from "../commands";

export type InvokeArgs = Record<string, unknown> | number[] | ArrayBuffer | Uint8Array;
export interface InvokeOptions {
  headers?: Headers | Record<string, string>;
}

const LATENCY_MS = 4;

export async function invoke<T>(cmd: string, args: InvokeArgs = {}, options?: InvokeOptions): Promise<T> {
  await new Promise((r) => setTimeout(r, LATENCY_MS));
  return (await dispatch(cmd, args, options)) as T;
}

/** `glass` capture and `wgmedia` files are served by the preview itself (see dev/web-mock/glass.ts). */
export function convertFileSrc(filePath: string, protocol = "asset"): string {
  return `/__halo/${protocol}/${encodeURIComponent(filePath)}`;
}

export function isTauri(): boolean {
  return false;
}

let cb = 1;
export function transformCallback<T = unknown>(_callback?: (response: T) => void, _once = false): number {
  return cb++;
}

export class Channel<T = unknown> {
  id = transformCallback();
  onmessage: (response: T) => void = () => undefined;
  constructor(onmessage?: (response: T) => void) {
    if (onmessage) this.onmessage = onmessage;
  }
  toJSON(): string {
    return `__CHANNEL__:${this.id}`;
  }
}

export class PluginListener {
  constructor(public plugin: string, public event: string, public channelId: number) {}
  async unregister(): Promise<void> {}
}

export async function addPluginListener<T>(plugin: string, event: string, _cb: (payload: T) => void): Promise<PluginListener> {
  return new PluginListener(plugin, event, 0);
}

export async function checkPermissions<T>(_plugin: string): Promise<T> {
  return "granted" as T;
}
export async function requestPermissions<T>(_plugin: string): Promise<T> {
  return "granted" as T;
}

export class Resource {
  constructor(readonly rid: number) {}
  async close(): Promise<void> {}
}

export const SERIALIZE_TO_IPC_FN = "__TAURI_TO_IPC_KEY__";
