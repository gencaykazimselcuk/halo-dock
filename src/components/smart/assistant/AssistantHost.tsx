// Ask Halo lives in the dock window as an in-dock popover (like Search and the Start menu), in its own small React
// root: it opens from the "assistant" widget, from `assistant:open` (openAssistant — search, automations, other
// windows) even when no widget is on the bar (then it sits above the dock pill), and keeps its conversation while
// closed. Keyboard: the dock window is created unfocused; a click on the widget focuses it, an event-driven open
// asks for focus (core:window:allow-set-focus) — see store.openPanel.

import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useRef } from "react";
import { createRoot } from "react-dom/client";
import { Popover } from "../../ui";
import { I18nProvider, normalizeLang } from "../../../i18n";
import { useSettings } from "../../../lib/hooks";
import type { OpenAssistantOptions } from "../../../smart/assistantBridge";
import { AssistantPanel, PANEL_SURFACE, PANEL_WIDTH } from "./AssistantPanel";
import { closePanel, getAssistant, loadHistory, openPanel, send, setDraft, useAssistant } from "./store";
import { ensureAssistantCss } from "./styles";

function HostPopover() {
  const { open, anchor } = useAssistant();
  const anchorRef = useRef<HTMLElement | null>(null);
  // The widget that opened it, else the dock pill (event-driven open with no widget on the bar).
  anchorRef.current = anchor?.isConnected ? anchor : document.querySelector<HTMLElement>(".lb-pill");
  return (
    <Popover anchor={anchorRef} open={open && !!anchorRef.current} onClose={closePanel} width={PANEL_WIDTH} surface={PANEL_SURFACE} testId="assistant-panel">
      <AssistantPanel />
    </Popover>
  );
}

function AssistantHost() {
  const settings = useSettings();
  return (
    <I18nProvider lang={normalizeLang(settings?.language)}>
      <HostPopover />
    </I18nProvider>
  );
}

/** Called once per dock window from startSmart(); returns the cleanup. */
export function startAssistant(): () => void {
  ensureAssistantCss();
  const host = document.createElement("div");
  host.id = "halo-assistant-root";
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(<AssistantHost />);
  void loadHistory();

  // `assistant:open` is global: only the main dock answers (extra docks open their own panel from their widget).
  let disposed = false;
  let off: (() => void) | null = null;
  const isMain = getCurrentWindow().label === "dock";
  if (isMain) {
    void listen<OpenAssistantOptions | null>("assistant:open", (e) => {
      const opts = e.payload ?? {};
      openPanel(getAssistant().anchor);
      const prompt = typeof opts.prompt === "string" ? opts.prompt : "";
      if (prompt) {
        if (opts.autoSend && !getAssistant().busy) void send(prompt);
        else setDraft(prompt);
      }
    }).then((fn) => {
      if (disposed) fn();
      else off = fn;
    });
  }
  return () => {
    disposed = true;
    off?.();
    // Unmount after the current render pass (React warns when a root unmounts synchronously during render).
    queueMicrotask(() => {
      root.unmount();
      host.remove();
    });
  };
}
