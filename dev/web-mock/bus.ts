// In-memory event bus behind the mocked `@tauri-apps/api/event` (one page = one "window"; no cross-window).

export interface MockEvent<T> {
  event: string;
  id: number;
  payload: T;
}
type Handler = (e: MockEvent<unknown>) => void;

const handlers = new Map<string, Set<Handler>>();
let nextId = 1;

export function on(event: string, handler: Handler): () => void {
  let set = handlers.get(event);
  if (!set) handlers.set(event, (set = new Set()));
  set.add(handler);
  return () => void set.delete(handler);
}

export function fire(event: string, payload?: unknown): void {
  const set = handlers.get(event);
  if (!set) return;
  const e: MockEvent<unknown> = { event, id: nextId++, payload };
  for (const h of [...set]) {
    try {
      h(e);
    } catch (err) {
      console.error(`[web-mock] listener for "${event}" threw`, err);
    }
  }
}

/** Fire on the next macrotask, like a backend event would arrive. */
export function fireSoon(event: string, payload?: unknown, delayMs = 0): void {
  setTimeout(() => fire(event, payload), delayMs);
}
