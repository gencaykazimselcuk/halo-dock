// Mock of `@tauri-apps/api/event`: an in-memory bus (dev/web-mock/bus.ts), same-page only.
import { fire, on, type MockEvent } from "../bus";

export type Event<T> = MockEvent<T>;
export type EventCallback<T> = (event: Event<T>) => void;
export type UnlistenFn = () => void;
export type EventName = string;
export type EventTarget = string | { kind: string; label?: string };
export interface Options {
  target?: EventTarget;
}

export enum TauriEvent {
  WINDOW_RESIZED = "tauri://resize",
  WINDOW_MOVED = "tauri://move",
  WINDOW_CLOSE_REQUESTED = "tauri://close-requested",
  WINDOW_DESTROYED = "tauri://destroyed",
  WINDOW_FOCUS = "tauri://focus",
  WINDOW_BLUR = "tauri://blur",
  WINDOW_SCALE_FACTOR_CHANGED = "tauri://scale-change",
  WINDOW_THEME_CHANGED = "tauri://theme-changed",
  WINDOW_CREATED = "tauri://window-created",
  WEBVIEW_CREATED = "tauri://webview-created",
  DRAG_ENTER = "tauri://drag-enter",
  DRAG_OVER = "tauri://drag-over",
  DRAG_DROP = "tauri://drag-drop",
  DRAG_LEAVE = "tauri://drag-leave",
}

export async function listen<T>(event: EventName, handler: EventCallback<T>, _options?: Options): Promise<UnlistenFn> {
  return on(event, handler as EventCallback<unknown>);
}

export async function once<T>(event: EventName, handler: EventCallback<T>, _options?: Options): Promise<UnlistenFn> {
  const off = on(event, (e) => {
    off();
    (handler as EventCallback<unknown>)(e);
  });
  return off;
}

export async function emit<T>(event: string, payload?: T): Promise<void> {
  fire(event, payload);
}

export async function emitTo<T>(_target: EventTarget, event: string, payload?: T): Promise<void> {
  fire(event, payload);
}
