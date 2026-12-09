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
