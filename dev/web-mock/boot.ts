// Runs before src/main.tsx in the browser preview (injected by vite.web.config.ts): paints the wallpaper,
// installs the glass capture shim, frames modal windows at their real size, and plays the backend's
// periodic events (telemetry at 1 Hz, context changes).

import { fire } from "./bus";
import { context, params, telemetryHistory, telemetryNow } from "./data";
import { installGlassProtocol, installWallpaper } from "./glass";

const kind = params.get("window") ?? "motion";

// Modal windows have a fixed size on Windows (window_manager::modal_spec, TOAST_WIDTH/HEIGHT): show them as a
// window over the desktop instead of stretched over the whole page.
const FRAMES: Record<string, [number, number, string]> = {
  settings: [1000, 680, "center"],
  picker: [920, 640, "center"],
  setup: [760, 640, "center"],
  "mini-player": [330, 60, "center"],
  toast: [440, 380, "top-right"],
};
const embedded = params.has("embed");
// The mini player sizes itself with viewport units (h-[100dvh]): it gets a real 330×60 viewport, an iframe.
const IFRAMED = new Set(["mini-player"]);
const frame = embedded ? undefined : FRAMES[kind];
if (frame && IFRAMED.has(kind) && !params.has("noframe")) {
  const [w, h] = frame;
  const style = document.createElement("style");
  style.textContent = `#root { display: none !important; }
#halo-web-iframe { position: fixed; top: calc(50% - ${h / 2}px); left: calc(50% - ${w / 2}px); width: ${w}px; height: ${h}px; border: 0; color-scheme: normal; background: transparent; }`;
  document.head.appendChild(style);
  const url = new URL(window.location.href);
  url.searchParams.set("embed", "1");
  const iframe = document.createElement("iframe");
  iframe.id = "halo-web-iframe";
  iframe.src = url.toString();
  iframe.setAttribute("allowtransparency", "true");
  document.body.appendChild(iframe);
} else if (frame && !params.has("noframe")) {
  const [w, h, at] = frame;
  const pos =
    at === "top-right"
      ? `top: 16px; right: 16px;`
      : `top: max(0px, calc(50% - ${h / 2}px)); left: max(0px, calc(50% - ${w / 2}px));`;
  const style = document.createElement("style");
  style.id = "halo-web-frame";
  style.textContent = `html, body { width: 100%; height: 100%; margin: 0; }
#root { position: fixed !important; ${pos} width: ${w}px !important; height: ${h}px !important; }`;
  document.head.appendChild(style);
}

// The dock window is 96 % of the screen wide and popover space + bar + margin tall, flush with its edge
// (window_manager::dock_geometry); outside it is "desktop".
if (kind === "dock" && !params.has("noframe")) {
  const edge = params.get("position") ?? "bottom";
  const band = 470 + 48 + 10;
  const box =
    edge === "top" ? `top: 0; left: 2%; width: 96% !important; height: ${band}px !important;`
    : edge === "left" ? `left: 0; top: 2%; height: 96% !important; width: ${470 + 80 + 10}px !important;`
    : edge === "right" ? `right: 0; top: 2%; height: 96% !important; width: ${470 + 80 + 10}px !important;`
    : `bottom: 0; left: 2%; width: 96% !important; height: ${band}px !important;`;
  const style = document.createElement("style");
  style.id = "halo-web-frame";
  style.textContent = `#root { position: fixed !important; ${box} }`;
  document.head.appendChild(style);
}

if (!embedded) installWallpaper();
installGlassProtocol();

// Telemetry: a 40-sample history right away (sparklines are full), then one sample per second.
setTimeout(() => {
  for (const s of telemetryHistory()) fire("telemetry:sample", s);
}, 250);
setInterval(() => fire("telemetry:sample", telemetryNow()), 1000);
setInterval(() => fire("context:changed", context()), 15_000);

document.title = `Halo · ${kind} (web preview)`;
