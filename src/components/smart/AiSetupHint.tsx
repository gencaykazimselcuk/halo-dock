// Inline "AI isn't set up" helper any Halo feature can render where it would otherwise call AI:
// a short purpose-specific line and a button that opens Settings › Halo › AI (`openSettings("ai")`,
// which also navigates an already-open Settings window via `settings:navigate`).

import { ArrowRight, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { aiStatus, type AiPurpose, type AiStatus } from "../../smart/ai";
import { openSettings } from "../ui";
import { useAiT, type AiKey } from "./aiI18n";

const PURPOSE_TEXT: Record<AiPurpose, AiKey> = {
  assistant: "ai.hint.assistant",
  clipboard: "ai.hint.clipboard",
  search: "ai.hint.search",
  briefing: "ai.hint.briefing",
  automation: "ai.hint.automation",
};

/** `true` once AI is configured, `false` when it isn't (or the backend can't tell), `null` while checking. */
export function useAiConfigured(): boolean | null {
  const [status, setStatus] = useState<AiStatus | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    aiStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, []);
  return status === undefined ? null : Boolean(status?.configured);
}

export function AiSetupHint(props: { purpose?: AiPurpose; compact?: boolean; className?: string }) {
  const tt = useAiT();
  const text = tt(props.purpose ? PURPOSE_TEXT[props.purpose] : "ai.hint.generic");
  return (
    <div
      role="note"
      className={`flex items-center gap-3 rounded-[16px] ${props.compact ? "px-2.5 py-2" : "px-3.5 py-3"} ${props.className ?? ""}`}
      style={{
        background: "linear-gradient(135deg, rgb(124 58 237 / 0.16), rgb(37 99 235 / 0.1))",
        boxShadow: "inset 0 0 0 1px rgb(167 139 250 / 0.28), inset 0 1px 0 rgb(255 255 255 / 0.12)",
      }}
    >
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center rounded-full"
        style={{
          width: props.compact ? 26 : 32,
          height: props.compact ? 26 : 32,
          background: "linear-gradient(180deg, #8b5cf6, #6d28d9)",
          boxShadow: "inset 0 1px 1px rgb(255 255 255 / 0.45), 0 4px 12px rgb(124 58 237 / 0.35)",
          color: "#fff",
        }}
      >
        <Sparkles size={props.compact ? 13 : 15} strokeWidth={2.2} />
      </span>
      <div className="min-w-0 flex-1">
        {!props.compact && <div className="text-[12.5px] font-semibold">{tt("ai.hint.title")}</div>}
        <div className={props.compact ? "text-[12px]" : "text-[11.5px] lb-muted"}>{text}</div>
      </div>
      <button
        type="button"
        className="lgs-violet lb-focus flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border-none px-3 py-1.5 text-[12px] font-semibold"
        onClick={() => openSettings("ai")}
      >
        {tt("ai.hint.button")}
        <ArrowRight size={13} strokeWidth={2.4} className="rtl:-scale-x-100" />
      </button>
    </div>
  );
}

export default AiSetupHint;
