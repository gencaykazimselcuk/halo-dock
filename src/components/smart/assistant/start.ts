// Lazy entry for startSmart(): the assistant host (panel, markdown, store) loads in its own chunk, after the dock.

export function startAssistant(): () => void {
  let disposed = false;
  let stop: (() => void) | null = null;
  void import("./AssistantHost").then((m) => {
    if (!disposed) stop = m.startAssistant();
  });
  return () => {
    disposed = true;
    stop?.();
  };
}
