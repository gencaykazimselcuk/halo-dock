import { useEffect, useState } from "react";
import { KeyRound, LoaderCircle, Sparkles, Wand2 } from "lucide-react";
import { useI18n } from "../../../i18n";
import { ruleFromText } from "../../../smart/automations/fromText";
import type { Rule } from "../../../smart/types";
import { Card } from "./primitives";
import { newRuleId } from "./util";

type Note = { kind: "error" | "setup"; text: string } | null;

/** "Describe it": plain words → AI draft → the editor (the user always confirms before anything is saved). */
export function DescribeBox(props: { onDraft: (rule: Rule) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    import("../../../smart/ai")
      .then((m) => m.aiStatus())
      .then((s) => alive && setConfigured(!!s?.configured))
      .catch(() => alive && setConfigured(null));
    return () => {
      alive = false;
    };
  }, []);

  const run = async () => {
    if (busy) return;
    setNote(null);
    if (!text.trim()) {
      setNote({ kind: "error", text: t("automations.describe.empty") });
      return;
    }
    setBusy(true);
    try {
      const res = await ruleFromText(text, newRuleId());
      if (res.ok) props.onDraft(res.rule);
      else if (res.code === "notConfigured") setNote({ kind: "setup", text: t("automations.describe.notConfigured") });
      else if (res.code === "unparseable") setNote({ kind: "error", text: t("automations.describe.unparseable") });
      else if (res.code === "empty") setNote({ kind: "error", text: t("automations.describe.empty") });
      else setNote({ kind: "error", text: t("automations.describe.failed", { message: res.message ?? "" }) });
    } finally {
      setBusy(false);
    }
  };

  const examples = [t("automations.describe.example1"), t("automations.describe.example2"), t("automations.describe.example3")];
  return (
    <Card title={t("automations.describe.title")} description={t("automations.describe.desc")} icon={Wand2} testId="automation-describe">
      <div
        className="flex flex-col gap-2 rounded-[20px] p-2"
        style={{ background: "linear-gradient(135deg, color-mix(in oklch, #7c3aed 16%, transparent), color-mix(in oklch, #2563eb 10%, transparent))", boxShadow: "inset 0 0 0 1px color-mix(in oklch, #a78bfa 30%, transparent)" }}
      >
        <textarea
          data-testid="describe-input"
          rows={2}
          value={text}
          maxLength={2000}
          placeholder={t("automations.describe.placeholder")}
          aria-label={t("automations.describe.title")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void run();
            }
          }}
          className="lb-focus w-full resize-none rounded-[14px] border-none px-3 py-2 text-[12.5px] outline-none"
          style={{ background: "rgb(0 0 0 / 0.22)", color: "var(--lb-text)" }}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {examples.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setText(ex)}
              className="lb-focus max-w-full truncate rounded-full border-none px-2.5 py-1 text-[11px] transition-colors hover:bg-[var(--lb-card-hover)]"
              style={{ background: "var(--lb-track)", color: "var(--lb-muted)" }}
            >
              {ex}
            </button>
          ))}
          <span className="flex-1" />
          <button
            type="button"
            data-testid="describe-go"
            disabled={busy}
            onClick={() => void run()}
            className="lgs-violet lb-focus flex items-center gap-1.5 rounded-full border-none px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-70"
          >
            {busy ? <LoaderCircle size={13} strokeWidth={2.4} className="animate-spin" /> : <Sparkles size={13} strokeWidth={2.4} />}
            {busy ? t("automations.describe.working") : t("automations.describe.go")}
          </button>
        </div>
      </div>
      {(note || configured === false) && (
        <div
          role="status"
          className="mt-2 flex items-center gap-2 rounded-[14px] px-3 py-2 text-[11.5px]"
          style={
            note?.kind === "error"
              ? { color: "var(--lb-red)", background: "color-mix(in oklch, var(--lb-red) 10%, transparent)" }
              : { color: "var(--lb-text)", background: "color-mix(in oklch, var(--lb-amber) 12%, transparent)", boxShadow: "inset 0 0 0 1px color-mix(in oklch, var(--lb-amber) 30%, transparent)" }
          }
        >
          {note?.kind !== "error" && <KeyRound size={13} className="shrink-0" style={{ color: "var(--lb-amber)" }} />}
          <span style={{ overflowWrap: "anywhere" }}>{note?.text ?? t("automations.describe.notConfigured")}</span>
        </div>
      )}
    </Card>
  );
}
