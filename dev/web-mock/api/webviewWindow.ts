// Mock of `@tauri-apps/api/webviewWindow`.
import { Window, currentLabel } from "./window";

export class WebviewWindow extends Window {
  static override getCurrent(): WebviewWindow {
    return getCurrentWebviewWindow();
  }
  async onDragDropEvent(): Promise<() => void> {
    return () => undefined;
  }
}

let current: WebviewWindow | null = null;
export function getCurrentWebviewWindow(): WebviewWindow {
  return (current ??= new WebviewWindow(currentLabel()));
}
export async function getAllWebviewWindows(): Promise<WebviewWindow[]> {
  return [getCurrentWebviewWindow()];
}
