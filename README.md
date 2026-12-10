<p align="center">
  <img src="design/logo/halo-wordmark.svg" alt="Halo" width="420">
</p>

<h3 align="center">The smart dock for Windows.</h3>

<p align="center">
  An AI-powered dock that replaces the Windows 10/11 taskbar (x64): your apps, live widgets and an assistant
  that can act on your desktop, in one floating bar. By <a href="https://github.com/gencaykazimselcuk">Gencay Kazim Selcuk</a>.
</p>

<p align="center">
  <a href="docs/demo/halo-dock-promo.mp4">
    <img src="docs/demo/halo-dock-preview.webp" alt="Halo smart dock animated demo preview — click for full 1080p60 video with audio" width="100%">
  </a>
</p>

<p align="center">
  <sub><a href="docs/demo/halo-dock-promo.mp4">▶ Watch full 52s demo with audio (1080p60)</a> · <a href="https://github.com/gencaykazimselcuk/halo-dock/raw/main/docs/demo/halo-dock-promo.mp4">Direct MP4</a></sub>
</p>

![The Halo dock at the bottom of the screen](docs/screenshots/dock.png)

## Download

### [Download the latest Halo for Windows](https://github.com/gencaykazimselcuk/halo-dock/releases/latest)

1. On that page, under **Assets**, click `Halo_<version>_x64-setup.exe`.
2. Run it. If SmartScreen warns you (the app is not signed), click **More info**, then **Run anyway**.
3. The dock appears at the bottom of the screen. Press **Ctrl + Alt + Shift + R** at any time to get the Windows taskbar back.

The AI features are optional: Halo works as a full dock without any account or key. Add a provider in
**Settings › Halo** when you want them.

## Feature tour

### Ask Halo

![Ask Halo, the assistant](docs/screenshots/dock-assistant-tool.png)

An assistant built into the dock. Bring your own key for **OpenAI**, **Anthropic**, **Gemini**, **OpenRouter** or
**Groq**, or run it fully local with **Ollama**. Ask Halo uses tool calling to act through the dock: open or switch
apps, start a timer, change a setting, run an automation. Answers stream in as they are written.

![AI provider settings](docs/screenshots/settings-ai.png)

### Predictive dock

![Predictive dock settings](docs/screenshots/settings-predict.png)

The dock suggests the apps you are likely to open now, from your own usage patterns (time of day, what you just
opened, the current context), and tells you why each one is suggested. The learning stays on your PC.

### Context automations

![Context automations](docs/screenshots/settings-haloAutomations.png)

Halo notices what you are doing and adapts the dock. Start from a template — **Focus**, **Meeting**, **Gaming**,
**Night** or **Battery** — build your own rules with triggers and actions, or **describe a rule** in plain words
and let the AI draft it for you to review.

### Smart search

![Smart search](docs/screenshots/dock-search.png)

The built-in search does more than find apps and files: calculations, unit conversions, timers,
reminders, shortcuts straight to Windows settings, and inline AI answers when a provider is configured.

### Clipboard AI actions

The clipboard widget keeps your history and offers AI actions on a copied item, such as summarising or translating
it. Copies from password managers are ignored.

### Daily briefing

A widget that sums up your day at a glance, written for you by the AI provider you configured.

### The Halo theme

A deep graphite surface with a soft violet-to-cyan glow, designed to go with the Halo mark. Every other theme is
still there.

### Everything from the dock it builds on

- Pinned and running apps with window previews, in a single floating bar.
- Widgets: search, music, calendar, AI usage, system stats, clipboard, USB eject, volume, clock and more.
- Live **liquid glass** (Windows 10 2004+), plus matte, frosted and colour themes.
- **14 languages**, including Arabic and Persian right to left.
- **Ctrl + Alt + Shift + R** restores the Windows taskbar at any time.

## Privacy

- **AI requests go only to the provider you configured**, and only when you use an AI feature. Nothing else is
  sent anywhere.
- With **Ollama** running on your PC, the AI stays fully local: no AI request leaves your machine.
- API keys are encrypted with Windows **DPAPI** for your user account before they are stored.
- No telemetry. Your data stays in `%APPDATA%\halo`.

## Supported systems (x64)

- **Windows 11** and **Windows 10**: every feature. Live liquid glass needs Windows 10 version 2004 or later; on older builds the dock keeps a frosted surface.
- **Windows 8.1**: experimental, not yet tested on a real PC. The dock starts with the frosted surface. It needs the WebView2 runtime (version 109, the last one for Windows 8.1) and the Universal C Runtime update (KB2999226).

## Verify the download

Each release's notes give the SHA-256 hash of the installers. To compare:

```powershell
Get-FileHash .\Halo_*_x64-setup.exe -Algorithm SHA256
```

## Good to know

- **Ctrl + Alt + Shift + R** restores the Windows taskbar at any time (also: right-click the dock › "Restore and quit").
- **Hide the dock automatically** (Settings › Dock): the bar hides when the cursor moves away and comes back at the bottom edge of any screen.
- Automatic updates: the app checks GitHub Releases for new versions (no other data is sent).
- **Coming from Lucent, WinGloss or WinGlass**: the first start copies your settings, layout, pinned apps and images from the old `%APPDATA%` folder. The old folder stays as a backup.
- **Windows key**: opens the Halo menu, and a second press closes it. Shortcuts like Win+E, Win+D or Win+Shift+S still work. If the dock stops answering, Ctrl+Alt+Shift+R restores the Windows taskbar.
- **Start button**: right-click it to use your own image or GIF, as a square icon or a wide banner.
- The app's interface is in English, French and 12 other languages, Arabic and Persian right to left (Settings › General).

## Build from source

Requirements: Windows 10/11 x64, Node 20+, Rust stable (MSVC), WebView2.

```bash
git clone https://github.com/gencaykazimselcuk/halo-dock.git
cd halo-dock
npm ci
npm run build                       # TypeScript check + bundle
cd src-tauri && cargo test --lib    # backend tests
cd .. && npm run tauri build        # NSIS + MSI installers (Halo_<version>_x64-setup.exe) in <target>/release/bundle/
npm run tauri dev                   # run in development
```

Standard release profile (`opt-level = "z"`, thin LTO, stripped symbols), no packer and no unusual linker options. The executable embeds a Windows manifest: `asInvoker` (never admin rights) and the supported Windows versions.

Stack: Tauri v2 (Rust, `windows` crate), React 19, TypeScript, Tailwind CSS v4, WebGL2.

The logo sources are in [`design/logo`](design/logo) (`halo-icon.svg`, `halo-wordmark.svg`); the app icons are
generated with `npx tauri icon design/logo/halo-icon-1024.png`.

## Antivirus transparency

An unsigned NSIS installer is sometimes flagged by one or two antivirus heuristics (false positive). These are the sensitive system APIs Halo uses, and why:

| API | Why | When |
|---|---|---|
| DXGI desktop duplication + `WDA_EXCLUDEFROMCAPTURE` | The liquid glass shows what is behind the dock. Frames stay in memory, never saved or sent. | Liquid glass theme or Settings open, Windows 10 2004+ |
| `SetWinEventHook` (out of process) | Know which window comes to the foreground, to hide the dock in front of a fullscreen game. | Always |
| `SetWindowsHookEx(WH_MOUSE_LL)`, read-only | Spot a click on a window's Minimize button for the window animation. | Only when window animations are on |
| `SendInput` | Ctrl+V to paste a clipboard item back, media keys, Windows key. | On a user click |
| `AddClipboardFormatListener` | Clipboard history. Copies from password managers are ignored. | Only with the Clipboard widget |
| Registry `NotifyIconSettings` / `TrayNotify\IconStreams` | List the hidden notification-area icons. | When the ^ chevron opens |
| SetupAPI, `DeviceIoControl` (disk number), `CM_Request_Device_EjectW` | List USB sticks and drives, "Safely remove hardware". Nothing is forced: a drive in use is refused. | Only with the Eject USB widget |

Halo never reads or writes another process's memory, injects no code and creates no remote threads. Network: GitHub Releases (updates), the services you configure (Open-Meteo weather by default), and outbound HTTPS to the AI provider you configure, only when you use an AI feature (none with Ollama, which runs on your PC). No telemetry.

## Code signing policy

Installers are normally built by GitHub Actions from this public repository (`.github/workflows/release.yml`). When an installer is rebuilt outside that workflow, the release notes give the source commit and the SHA-256 hash of each file.
Automatic updates are signed with a dedicated key. Only the maintainer approves published versions.
Halo collects no personal data.

## Credits

Halo builds on [Lucent](https://github.com/Ayoub-Yone/Lucent) by Ayoub-Yone (MIT). See [CREDITS.md](CREDITS.md) and [LICENSE](LICENSE).
