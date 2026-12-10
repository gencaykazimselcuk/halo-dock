# Halo — agent guide

Halo is an AI-powered smart dock for Windows 10/11 (Tauri v2 + React 19 + TypeScript + Tailwind v4,
Rust backend on the `windows` crate). It is based on Lucent by Ayoub-Yone (MIT, see LICENSE/CREDITS.md).

## Build & verify

- `npm ci` then `npm run build` (tsc + vite) — the fast local gate.
- `node scripts/check-*.mjs` — repo-specific static checks; all must pass.
- **The Rust crate only compiles on Windows.** `cargo test --lib` (in `src-tauri`) is gated by
  `.github/workflows/ci.yml` on `windows-latest` — always wait for CI before declaring Rust work done.
- Releases: `git tag v*` → `.github/workflows/release.yml` (needs `TAURI_SIGNING_PRIVATE_KEY`).

## Conventions

- **i18n**: English keys live in `src/i18n/translations.ts` (`const en`, source of truth — every base
  locale must define every base key). Smart-feature strings live per feature in `src/i18n/smart/<feature>.ts`
  (`<name>Strings satisfies SmartDict`, English required, other locales optional) and merge in
  `src/i18n/smart/index.ts`. `cargo test --lib i18n` parses `translations.ts` + `locales/*.ts` — keep the
  `const en = {` / `const <lang>: Dictionary = {` literal shapes it expects.
- **Settings**: new feature settings go in the namespaced smart store (`smart.<ns>` in the db kv table),
  **not** the `Settings` struct. Frontend: `getSmart`/`setSmart`/`useSmart` from `src/smart/store.ts`.
- **Commands**: register Tauri commands in `src-tauri/src/lib.rs` inside the `// Halo smart features`
  block of `generate_handler!`.
- **Startup**: `startSmart()` in `src/smart/boot.ts` runs once in the dock window (`src/App.tsx`); each
  feature adds a one-line start call there.
- Data lives in `%APPDATA%\halo\halo.db` (Lucent/WinGloss/WinGlass folders migrate on first start;
  `winglass.*` localStorage keys are kept for continuity).

## Smart contracts (do not break — many features branch from these)

| Contract | Frontend | Backend |
|---|---|---|
| Smart store | `src/smart/store.ts`: `getSmart`, `setSmart`, `useSmart` (event `smart:changed`, payload `{ns}`) | `src-tauri/src/smart/store.rs`: `smart_get`, `smart_set` |
| AI client | `src/smart/ai.ts`: `aiComplete`, `aiStream`, `aiStatus`, `aiSetKey`, `aiListModels`, `aiTest`, `isAiError`, `AiPrefs`/`DEFAULT_AI_PREFS` (ns `"ai"`); errors are `"<code>: ..."` strings | `src-tauri/src/smart/ai.rs` (stubs → H-01); events `ai:delta`/`ai:done` keyed by `streamId`, `ai_cancel` |
| Context | `src/smart/context.ts`: `getContext`, `onContext` (`context:changed`), `useHaloContext` | `src-tauri/src/smart/context.rs` (`get_context`, stub → H-06) |
| Rules | `src/smart/types.ts`: `Trigger`, `Action`, `Rule`, `RuleRun`; ns `"rules"` → `{rules: Rule[]}`, ns `"rules.log"` → `{runs: RuleRun[]}` (cap 200) | — |
| Tools | `src/smart/tools.ts`: `HaloTool`, `registerTool`, `listTools`, `getTool`, `runTool`; `src/smart/tools/index.ts` `registerBuiltinTools()` (stub → H-04) | — |
| Settings UI | `src/components/SettingsModal.tsx` group `settings.group.halo`; stub panels in `src/components/smart/settings/` | — |

## Cross-feature seams (stubs on main, owners fill them in)
- `src/smart/assistantBridge.ts` — `openAssistant({prompt, autoSend})` (emits `assistant:open`), `runAssistantPrompt(prompt)`. Owner: H-03.
- `src/smart/search/types.ts` — `SearchIntent`, `ScoredIntent` (fixed contract). `intents.ts` `parseIntents()` and `frecency.ts` `recordPick()/frecencyBoost()` — owner H-10. Rendering/executing intents — H-11.

## UI primitives
- **Tokens** (`src/index.css`, `:root`, theme-independent): radius `--lb-r-xs…2xl/pill`, spacing `--lb-space-1…6` (4 px grid),
  type `--lb-fs-2xs…2xl`, elevation `--lb-elev-1…3`, `--lb-hairline`, motion `--lb-dur-*` / `--lb-ease-*` / `--lb-press-scale`
  (collapse under reduced motion), focus `--lb-focus-color/-width/-offset`, halo ring `--lb-halo-1..3` + `--lb-halo-gradient`
  (set per theme by `applyTheme`; accent-derived when a theme has no `halo`). `.lb-num` = tabular figures for numeric readouts.
- **Components** (`src/components/ui.tsx`): `Button` (`variant` primary/secondary/ghost/danger, `size` sm/md; 0.98 press),
  `HaloBadge` (pill, tones halo/neutral/accent/success/warn/danger — "AI", "Local"), `Shimmer` (skeleton line, `lines`),
  `GlowRing` (halo ring + glow around a child; `animate` drifts it — keep it off the idle dock), `EmptyState`
  (icon + title + hint + action), `ICON` (lucide sizes sm 13 / md 15 / lg 18, stroke 2.1).
- Loops on decorations must be stepped and stop under `html[data-eco="true"]` and `prefers-reduced-motion`.
- Themes: `halo` (default, graphite liquid glass — listed in Rust `uses_glass_capture`) and `halo-light` (solid pearl).
  Active indicators should use `.lb-indicator[data-active="true"]` to get the halo gradient on the Halo themes.

## Browser preview (no Windows needed)
- `npm run preview:web` → http://127.0.0.1:1430/__halo (index of every window route; pick theme / language /
  size / wallpaper there). Routes are `/?window=dock|settings|picker|setup|toast|mini-player|motion`, plus
  `&tab=<settings tab>`, `&theme=<ThemeId>`, `&lang=<code>`, `&size=`, `&position=`, `&wall=bloom|dusk|light`,
  `&fresh` (ignore localStorage), `&reset` (clear it). Config: `vite.web.config.ts` (the Tauri build never loads it).
- Every `@tauri-apps/api/*` / `@tauri-apps/plugin-*` import resolves to `dev/web-mock/api/<name>.ts` /
  `dev/web-mock/plugin/<name>.ts`; an unmocked module fails the preview with the file to add.
- **New Tauri command?** Add one entry to the table in `dev/web-mock/commands.ts`
  (`my_command: (args) => result`, args = the object given to `invoke`; use `fireSoon("event", payload)` to emit).
  Unknown commands log one `console.warn` and resolve to `null`. Fake data lives in `dev/web-mock/data.ts`.
  `npm run preview:web:check` type-checks the mocks and lists invoked commands with no entry.
- Screenshots: `npx playwright install chromium` once, then `npm run screenshots` (or `node scripts/screenshots.mjs
  dock settings-ai` for a subset) → `docs/screenshots/*.png` at 1600×900; exits 1 on page / console errors.
  Neither script is a `check-*.mjs` CI gate.
