// "Ask Halo" dock widget: a glass capsule that opens the assistant panel above it (1x1: just the orb).

import { useRef } from "react";
import { WidgetCard } from "../../ui";
import type { WidgetProps } from "../../../types/halo";
import { HaloOrb } from "./AssistantPanel";
import { useAssistantT } from "./i18n";
import { togglePanel, useAssistant } from "./store";
import { ensureAssistantCss } from "./styles";

export function AssistantWidget({ span, preview }: WidgetProps) {
  ensureAssistantCss();
  const t = useAssistantT();
  const card = useRef<HTMLDivElement | null>(null);
  const { busy, open } = useAssistant();
  const compact = span === "1x1";
  const label = t("assistant.title");
  return (
    <WidgetCard span={span} cardRef={card} title={label} fit={compact ? "icon" : undefined} onClick={() => !preview && togglePanel(card.current)}>
      <div
        data-testid="assistant-open"
        role="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`flex w-full min-w-0 items-center gap-2 ${compact ? "justify-center" : ""}`}
      >
        <HaloOrb size={compact ? 22 : 20} busy={busy} />
        {!compact && (
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate font-semibold">{label}</span>
            {span === "3x1" && (
              <span className="truncate lb-faint" style={{ fontSize: "var(--lb-small)" }}>
                {t("assistant.placeholder")}
              </span>
            )}
          </span>
        )}
      </div>
    </WidgetCard>
  );
}
