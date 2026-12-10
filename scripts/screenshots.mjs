#!/usr/bin/env node
// Browser-preview screenshots: starts `vite --config vite.web.config.ts`, opens each window route in headless
// Chromium (Playwright) at 1600×900 and writes PNGs to docs/screenshots/. Exits 1 on page errors / console errors.
//
//   npx playwright install chromium   # once
//   npm run screenshots               # all shots
//   node scripts/screenshots.mjs dock settings-ai   # only shots whose name starts with these
//
// Env: HALO_SHOTS_DIR (output dir), HALO_WEB_PORT (server port, default 1431), HALO_SHOTS_URL (use a running server).

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, process.env.HALO_SHOTS_DIR ?? "docs/screenshots");
const port = Number(process.env.HALO_WEB_PORT) || 1431;
const only = process.argv.slice(2);

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("playwright is not installed: run `npm ci` (it is a devDependency), then `npx playwright install chromium`.");
  process.exit(2);
}

const common = "theme=halo&lang=en&fresh";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** name, query, optional action(page) before the capture, settle ms. */
const SHOTS = [
  { name: "index", path: "/__halo", query: "theme=halo&lang=en" },
  { name: "dock", query: `window=dock&${common}` },
  { name: "dock-liquid-glass", query: `window=dock&theme=liquid-glass&lang=en&fresh` },
  { name: "dock-obsidian", query: `window=dock&theme=obsidian&lang=en&fresh` },
  {
    name: "dock-search",
    query: `window=dock&${common}`,
    action: async (page) => {
      await page.evaluate(() => window.__haloMock.fire("search:summon", "dock"));
      await wait(300);
      await page.keyboard.type("vis", { delay: 60 });
    },
  },
  {
    name: "dock-calendar-popover",
    query: `window=dock&${common}`,
    action: async (page) => {
      await page.locator('[data-widget="calendar"]').first().click();
    },
  },
  {
    name: "dock-media-popover",
    query: `window=dock&${common}`,
    action: async (page) => {
      await page.locator('[data-widget="media"]').first().click();
    },
  },
  {
    name: "dock-start-menu",
    query: `window=dock&${common}`,
    action: async (page) => {
      await page.locator('[data-testid="windows-button"]').first().click();
    },
  },
  {
    name: "dock-assistant",
    query: `window=dock&${common}`,
    action: async (page) => {
      await page.evaluate(() => window.__haloMock.fire("assistant:open", { prompt: "What does my afternoon look like?", autoSend: true }));
      await wait(3000);
    },
  },
  {
    name: "dock-assistant-tool",
    query: `window=dock&${common}`,
    action: async (page) => {
      await page.evaluate(() => window.__haloMock.fire("assistant:open", { prompt: "Turn the volume down to 30", autoSend: true }));
      await wait(3000);
    },
  },
  ...["ai", "haloAutomations", "predict", "haloSearch", "general", "appearance", "widgets", "modules"].map((tab) => ({
    name: `settings-${tab}`,
    query: `window=settings&tab=${tab}&${common}`,
  })),
  ...["de", "ja"].map((lang) => ({
    name: `settings-ai-${lang}`,
    query: `window=settings&tab=ai&theme=halo&lang=${lang}&fresh`,
  })),
  { name: "picker", query: `window=picker&${common}` },
  { name: "setup", query: `window=setup&${common}` },
  { name: "toast", query: `window=toast&${common}` },
  { name: "mini-player", query: `window=mini-player&${common}` },
];

async function waitForServer(url, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await wait(250);
  }
  throw new Error(`preview server did not answer at ${url}`);
}

let server = null;
let base = process.env.HALO_SHOTS_URL;
if (!base) {
  base = `http://127.0.0.1:${port}`;
  const vite = resolve(root, "node_modules/vite/bin/vite.js");
  server = spawn(process.execPath, [vite, "--config", "vite.web.config.ts", "--port", String(port), "--strictPort"], {
    cwd: root,
    env: { ...process.env, HALO_WEB_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  server.on("exit", (code) => {
    if (code) console.error(`vite exited with ${code}\n${log}`);
  });
  await waitForServer(`${base}/__halo`);
}
const stop = () => server?.kill();
process.on("exit", stop);

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const problems = [];
const unknown = new Set();
let taken = 0;

try {
  for (const shot of SHOTS) {
    if (only.length && !only.some((o) => shot.name.startsWith(o))) continue;
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
    });
    page.on("requestfailed", (r) => {
      const u = r.url();
      if (!u.includes("/__halo/wgmedia/")) errors.push(`request failed: ${u} (${r.failure()?.errorText})`);
    });
    await page.goto(`${base}${shot.path ?? "/"}?${shot.query}`, { waitUntil: "networkidle" });
    await wait(1500);
    if (shot.action) {
      try {
        await shot.action(page);
      } catch (e) {
        errors.push(`action failed: ${e.message}`);
      }
      await wait(900);
    }
    // The Vite error overlay means the page did not compile.
    if (await page.locator("vite-error-overlay").count()) errors.push("vite error overlay is showing");
    const empty = !shot.path && await page.evaluate(() => (document.getElementById("root")?.innerText ?? "").trim().length === 0 && !document.querySelector("#root canvas, #root img, #root svg"));
    if (empty) errors.push("#root rendered nothing");
    for (const c of await page.evaluate(() => window.__haloMock?.unknownCommands ?? [])) unknown.add(c);
    const file = resolve(outDir, `${shot.name}.png`);
    await page.screenshot({ path: file });
    taken++;
    console.log(`${errors.length ? "✗" : "✓"} ${shot.name}.png`);
    for (const e of errors) {
      console.log(`    ${e}`);
      problems.push(`${shot.name}: ${e}`);
    }
    await context.close();
  }
} finally {
  await browser.close();
  stop();
}

if (unknown.size) console.log(`\nunmocked commands (returned null): ${[...unknown].join(", ")} — add them to dev/web-mock/commands.ts`);
console.log(`\n${taken} screenshot(s) in ${outDir}`);
if (problems.length) {
  console.error(`${problems.length} page error(s)`);
  process.exit(1);
}
