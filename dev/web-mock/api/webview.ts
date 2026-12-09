// Mock of `@tauri-apps/api/webview`.
import { currentLabel, getCurrentWindow, type Window } from "./window";
import type { UnlistenFn } from "./event";

const noopAsync = async () => undefined;

export class Webview {
  label: string;
  window: Window;
  constructor(_window?: Window, label?: string, _options?: unknown) {
    this.label = label ?? currentLabel();
    this.window = getCurrentWindow();
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (prop in target || typeof prop === "symbol") return Reflect.get(target, prop, receiver);
        if (prop === "then") return undefined;
        return String(prop).startsWith("on") ? async (): Promise<UnlistenFn> => () => undefined : noopAsync;
      },
    });
  }
  async onDragDropEvent(_handler: unknown): Promise<UnlistenFn> {
    return () => undefined;
  }
  async listen(): Promise<UnlistenFn> {
    return () => undefined;
  }
}

let current: Webview | null = null;
export function getCurrentWebview(): Webview {
  return (current ??= new Webview());
}
export async function getAllWebviews(): Promise<Webview[]> {
  return [getCurrentWebview()];
}
