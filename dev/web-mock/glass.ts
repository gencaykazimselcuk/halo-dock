// Synthetic "desktop": a wallpaper painted on a canvas (also the page background), and the liquid-glass capture
// protocol (`glass://capture`, see src-tauri/src/graphics) answered from it by wrapping window.fetch, so the
// dock's WebGL glass and the Settings backdrop refract a real picture.

import { fire } from "./bus";
import { params } from "./data";

const dpr = () => window.devicePixelRatio || 1;
let wall: HTMLCanvasElement | null = null;
let wallCtx: CanvasRenderingContext2D | null = null;

/** Wallpaper presets (`?wall=`): bloom (default, Windows 11-like), dusk, light. */
function paint(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const kind = params.get("wall") ?? "bloom";
  const radial = (x: number, y: number, r: number, c: string) => {
    const g = ctx.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * Math.max(w, h));
    g.addColorStop(0, c);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  };
  const base = ctx.createLinearGradient(0, 0, w, h);
  if (kind === "light") {
    base.addColorStop(0, "#dfe9f7");
    base.addColorStop(1, "#f6e7dc");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    radial(0.2, 0.25, 0.5, "rgba(120,170,255,0.55)");
    radial(0.85, 0.7, 0.55, "rgba(255,170,140,0.5)");
    radial(0.55, 0.95, 0.4, "rgba(170,140,255,0.45)");
  } else if (kind === "dusk") {
    base.addColorStop(0, "#1d2b64");
    base.addColorStop(1, "#f8cdda");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    radial(0.8, 0.2, 0.45, "rgba(255,200,120,0.6)");
    radial(0.15, 0.85, 0.5, "rgba(90,60,200,0.55)");
  } else {
    base.addColorStop(0, "#0b1a3a");
    base.addColorStop(0.55, "#14306e");
    base.addColorStop(1, "#0a1230");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    radial(0.5, 0.62, 0.42, "rgba(64,140,255,0.85)");
    radial(0.38, 0.5, 0.3, "rgba(120,200,255,0.4)");
    radial(0.66, 0.48, 0.3, "rgba(150,90,255,0.6)");
    radial(0.82, 0.88, 0.35, "rgba(255,110,180,0.45)");
    radial(0.12, 0.15, 0.3, "rgba(40,220,200,0.35)");
    // Soft "petals" for some structure the glass can bend.
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.6);
      ctx.rotate(a);
      const g = ctx.createLinearGradient(0, 0, 0, -h * 0.45);
      g.addColorStop(0, "rgba(140,190,255,0.09)");
      g.addColorStop(1, "rgba(140,190,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, -h * 0.27, w * 0.045, h * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
  }
}

export function installWallpaper(): void {
  const w = Math.round(window.innerWidth * dpr());
  const h = Math.round(window.innerHeight * dpr());
  wall = document.createElement("canvas");
  wall.width = w;
  wall.height = h;
  wallCtx = wall.getContext("2d", { willReadFrequently: true });
  if (!wallCtx) return;
  paint(wallCtx, w, h);
  const url = wall.toDataURL("image/png");
  const style = document.createElement("style");
  style.id = "halo-web-wallpaper";
  style.textContent = `html:root { background: #0b1a3a url(${url}) center / 100% 100% no-repeat fixed !important; }`;
  document.head.appendChild(style);
}

// ---------------------------------------------------------------- glass://capture

let rect: [number, number, number, number] | null = null;
let seq = 0;
const PAD = 48;

/** `set_glass_rect`: the pill's device-px rect; announce a frame like the capture thread would. */
export function glassRect(next: [number, number, number, number]): null {
  rect = next;
  setTimeout(() => fire("glass:frame", ++seq), 16);
  return null;
}

function region(x: number, y: number, w: number, h: number): Uint8ClampedArray | null {
  if (!wallCtx || !wall) return null;
  x = Math.max(0, Math.min(wall.width - 1, Math.round(x)));
  y = Math.max(0, Math.min(wall.height - 1, Math.round(y)));
  w = Math.max(1, Math.min(wall.width - x, Math.round(w)));
  h = Math.max(1, Math.min(wall.height - y, Math.round(h)));
  return wallCtx.getImageData(x, y, w, h).data;
}

function dockFrame(): Response {
  if (!rect || !wall) return new Response(null, { status: 204 });
  const [px, py, pw, ph] = rect;
  const x0 = Math.max(0, Math.floor(px - PAD));
  const y0 = Math.max(0, Math.floor(py - PAD));
  const x1 = Math.min(wall.width, Math.ceil(px + pw + PAD));
  const y1 = Math.min(wall.height, Math.ceil(py + ph + PAD));
  const w = x1 - x0;
  const h = y1 - y0;
  const rgba = region(x0, y0, w, h);
  if (!rgba || rgba.length !== w * h * 4) return new Response(null, { status: 204 });
  // The real capture hands over BGRA rows (the shader swizzles).
  const bgra = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    bgra[i] = rgba[i + 2];
    bgra[i + 1] = rgba[i + 1];
    bgra[i + 2] = rgba[i];
    bgra[i + 3] = 255;
  }
  const inner = [Math.round(px - x0), Math.round(py - y0), Math.round(pw), Math.round(ph)];
  return new Response(bgra, {
    status: 200,
    headers: { "X-Width": String(w), "X-Height": String(h), "X-Inner": inner.join(","), "X-Seq": String(seq) },
  });
}

/** Settings backdrop: the desktop behind #root, half resolution, RGBA, with its mean luminance. */
function panelFrame(): Response {
  const root = document.getElementById("root");
  if (!root || !wall || !wallCtx) return new Response(null, { status: 204 });
  const r = root.getBoundingClientRect();
  const s = dpr();
  const w = Math.max(1, Math.round((r.width * s) / 2));
  const h = Math.max(1, Math.round((r.height * s) / 2));
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(wall, r.left * s, r.top * s, r.width * s, r.height * s, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  let lum = 0;
  for (let i = 0; i < data.length; i += 64) lum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
  lum /= data.length / 64;
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: { "X-Width": String(w), "X-Height": String(h), "X-Inner": "0,0", "X-Lum": lum.toFixed(4), "X-Seq": String(seq) },
  });
}

export function installGlassProtocol(): void {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/__halo/glass/")) return url.includes("panel=1") ? panelFrame() : dockFrame();
    if (url.includes("/__halo/wgmedia/")) return new Response(null, { status: 404 });
    return realFetch(input, init);
  };
  if (params.get("window") === "settings") {
    // The capture thread announces panel frames while Settings is open.
    let n = 0;
    const tick = () => fire("glass:panel", ++n);
    setTimeout(tick, 300);
    setInterval(tick, 2000);
  }
}
