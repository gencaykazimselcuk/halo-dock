// Mock of `@tauri-apps/api/window`: the browser tab is the window. Unknown methods resolve to undefined.
import { LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize } from "./dpi";
import { on } from "../bus";
import type { UnlistenFn } from "./event";

export { LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize };

export interface Monitor {
  name: string | null;
  size: PhysicalSize;
  position: PhysicalPosition;
  workArea: { position: PhysicalPosition; size: PhysicalSize };
  scaleFactor: number;
}

export enum UserAttentionType {
  Critical = 1,
  Informational = 2,
}
export enum ProgressBarStatus {
  None = "none",
  Normal = "normal",
  Indeterminate = "indeterminate",
  Paused = "paused",
  Error = "error",
}
export enum Effect {
  Mica = "mica",
  Acrylic = "acrylic",
  Blur = "blur",
  Tabbed = "tabbed",
}
export enum EffectState {
  Active = "active",
  Inactive = "inactive",
}

const dpr = () => window.devicePixelRatio || 1;

function monitor(name: string, x: number): Monitor {
  const w = Math.round(window.screen.width * dpr());
  const h = Math.round(window.screen.height * dpr());
  return {
    name,
    size: new PhysicalSize(w, h),
    position: new PhysicalPosition(x, 0),
    workArea: { position: new PhysicalPosition(x, 0), size: new PhysicalSize(w, h) },
    scaleFactor: dpr(),
  };
}

/** The page's `?window=` is the window label (the backend's dock label is "dock"). */
export function currentLabel(): string {
  return new URLSearchParams(window.location.search).get("window") ?? "dock";
}

const noopAsync = async () => undefined;
const unlistenAsync = async (): Promise<UnlistenFn> => () => undefined;

export class Window {
  label: string;
  constructor(label: string, _options?: unknown) {
    this.label = label;
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (prop in target || typeof prop === "symbol") return Reflect.get(target, prop, receiver);
        if (prop === "then") return undefined;
        return String(prop).startsWith("on") ? unlistenAsync : noopAsync;
      },
    });
  }
  static getCurrent(): Window {
    return getCurrentWindow();
  }
  static async getAll(): Promise<Window[]> {
    return [getCurrentWindow()];
  }
  static async getByLabel(label: string): Promise<Window | null> {
    return label === currentLabel() ? getCurrentWindow() : null;
  }
  async listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<UnlistenFn> {
    return on(event, handler as (e: { payload: unknown }) => void);
  }
  async once<T>(event: string, handler: (e: { payload: T }) => void): Promise<UnlistenFn> {
    const off = on(event, (e) => {
      off();
      (handler as (e: { payload: unknown }) => void)(e);
    });
    return off;
  }
  async emit(): Promise<void> {}
  async scaleFactor(): Promise<number> {
    return dpr();
  }
  async innerSize(): Promise<PhysicalSize> {
    return new PhysicalSize(Math.round(window.innerWidth * dpr()), Math.round(window.innerHeight * dpr()));
  }
  async outerSize(): Promise<PhysicalSize> {
    return this.innerSize();
  }
  async innerPosition(): Promise<PhysicalPosition> {
    return new PhysicalPosition(0, 0);
  }
  async outerPosition(): Promise<PhysicalPosition> {
    return new PhysicalPosition(0, 0);
  }
  async isVisible(): Promise<boolean> {
    return true;
  }
  async isFocused(): Promise<boolean> {
    return document.hasFocus();
  }
  async isMinimized(): Promise<boolean> {
    return false;
  }
  async isMaximized(): Promise<boolean> {
    return false;
  }
  async isFullscreen(): Promise<boolean> {
    return false;
  }
  async title(): Promise<string> {
    return document.title;
  }
  async theme(): Promise<"light" | "dark"> {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  async currentMonitor(): Promise<Monitor> {
    return monitor("\\\\.\\DISPLAY1", 0);
  }
  async close(): Promise<void> {
    console.info(`[web-mock] window "${this.label}" close()`);
  }
  async destroy(): Promise<void> {}
  async onMoved(): Promise<UnlistenFn> {
    return () => undefined;
  }
  async onResized(): Promise<UnlistenFn> {
    return () => undefined;
  }
  async onFocusChanged(handler: (e: { payload: boolean }) => void): Promise<UnlistenFn> {
    const f = () => handler({ payload: true });
    const b = () => handler({ payload: false });
    window.addEventListener("focus", f);
    window.addEventListener("blur", b);
    return () => {
      window.removeEventListener("focus", f);
      window.removeEventListener("blur", b);
    };
  }
}

let current: Window | null = null;
export function getCurrentWindow(): Window {
  return (current ??= new Window(currentLabel()));
}
export async function getAllWindows(): Promise<Window[]> {
  return [getCurrentWindow()];
}
export async function currentMonitor(): Promise<Monitor> {
  return monitor("\\\\.\\DISPLAY1", 0);
}
export async function primaryMonitor(): Promise<Monitor> {
  return monitor("\\\\.\\DISPLAY1", 0);
}
export async function availableMonitors(): Promise<Monitor[]> {
  return [monitor("\\\\.\\DISPLAY1", 0), monitor("\\\\.\\DISPLAY2", Math.round(window.screen.width * dpr()))];
}
export async function monitorFromPoint(_x: number, _y: number): Promise<Monitor> {
  return monitor("\\\\.\\DISPLAY1", 0);
}
export async function cursorPosition(): Promise<PhysicalPosition> {
  return new PhysicalPosition(0, 0);
}
