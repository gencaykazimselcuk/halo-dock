// Browser preview of every Halo window, without Tauri (`npm run preview:web`, then open /__halo).
// Every `@tauri-apps/*` import resolves to a mock in dev/web-mock/; the Tauri build (vite.config.ts) is untouched.

import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const root = dirname(fileURLToPath(import.meta.url));
const mockDir = resolve(root, "dev/web-mock");

/** `@tauri-apps/api[/x]` → dev/web-mock/api/<x>.ts, `@tauri-apps/plugin-<x>` → dev/web-mock/plugin/<x>.ts. */
function tauriMocks(): Plugin {
  return {
    name: "halo-tauri-mocks",
    enforce: "pre",
    resolveId(id) {
      if (!id.startsWith("@tauri-apps/")) return null;
      let file: string | null = null;
      const api = /^@tauri-apps\/api(?:\/(.+))?$/.exec(id);
      const plugin = /^@tauri-apps\/plugin-([^/]+)$/.exec(id);
      if (api) file = resolve(mockDir, "api", `${api[1] ?? "index"}.ts`);
      else if (plugin) file = resolve(mockDir, "plugin", `${plugin[1]}.ts`);
      if (file && existsSync(file)) return file;
      this.error(`[web-mock] no browser mock for "${id}". Add ${file ?? "a mock"} (see AGENTS.md › Browser preview).`);
    },
  };
}

/** Boot script before the app, and the /__halo index page. */
function haloPreview(): Plugin {
  return {
    name: "halo-web-preview",
    transformIndexHtml() {
      // Module scripts run in document order: the boot script (head) runs before /src/main.tsx (body).
      return [{ tag: "script", attrs: { type: "module", src: "/dev/web-mock/boot.ts" }, injectTo: "head" }];
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [path, query = ""] = (req.url ?? "").split("?");
        // A bare `/` has no window to show (the app would open the motion studio): go to the index.
        if (path === "/" && !new URLSearchParams(query).has("window")) {
          res.statusCode = 302;
          res.setHeader("Location", "/__halo");
          return res.end();
        }
        if (path !== "/__halo" && path !== "/__halo/") return next();
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(readFileSync(resolve(mockDir, "index.html"), "utf8"));
      });
    },
  };
}

export default defineConfig({
  plugins: [tauriMocks(), haloPreview(), react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: Number(process.env.HALO_WEB_PORT) || 1430,
    strictPort: false,
    host: process.env.HALO_WEB_HOST || "127.0.0.1",
    open: process.env.HALO_WEB_OPEN ? "/__halo" : false,
    watch: { ignored: ["**/src-tauri/**", "**/docs/screenshots/**"] },
  },
  optimizeDeps: {
    // Keep esbuild's dep pre-bundling from inlining the real Tauri API.
    exclude: ["@tauri-apps/api", "@tauri-apps/plugin-opener"],
  },
  build: { target: "es2022", outDir: "dist/web-preview", chunkSizeWarningLimit: 1100 },
});
