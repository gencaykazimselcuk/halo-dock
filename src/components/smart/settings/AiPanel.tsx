// Settings › Halo › AI: provider cards, API key (write-only), model combobox, base URL, connection test,
// per-feature switches and a privacy note. Prefs live in the smart store (ns "ai", `AiPrefs`); keys go
// straight to the backend via `aiSetKey` and can never be read back. Until the backend lands (H-01) every
// ai_* call fails with "ai.notConfigured: …" — each one is caught and shown as friendly text.

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Newspaper,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Waypoints,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { LiquidGlassToggle } from "../../LiquidGlassToggle";
import { BrandGlyph } from "../../ui";
import { ipc } from "../../../lib/ipc";
import { useSmart } from "../../../smart/store";
import {
  DEFAULT_AI_PREFS,
  aiListModels,
  aiSetKey,
  aiStatus,
  aiTest,
  type AiPrefs,
  type AiProviderKind,
  type AiPurpose,
  type AiStatus,
} from "../../../smart/ai";
import { friendlyAiError, useAiT, type AiKey } from "../aiI18n";

// ---------------------------------------------------------------- provider catalogue

interface ProviderMeta {
  id: AiProviderKind;
  /** Brand name (not translated), or a key for "Custom". */
  name: string | { key: AiKey };
  desc: AiKey;
  glyph: ReactNode;
  key: "required" | "optional" | "none";
  defaultUrl: string;
  /** Where to get a key (or the app, for Ollama). */
  link?: { url: string; label: AiKey };
  badge?: { label: AiKey; tone: "green" | "slate" };
  /** Shown when the live model list can't be fetched. First entry is the default model. */
  models: string[];
}

function Glyph(props: { bg: string; icon: LucideIcon; color?: string; size?: number }) {
  const size = props.size ?? 30;
  const Icon = props.icon;
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-[9px]"
      style={{ width: size, height: size, background: props.bg, boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.25), 0 3px 10px -3px rgb(0 0 0 / 0.5)" }}
    >
      <Icon size={Math.round(size * 0.55)} strokeWidth={2.2} color={props.color ?? "#fff"} />
    </div>
  );
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: "openai",
    name: "OpenAI",
    desc: "ai.provider.openai.desc",
    glyph: <BrandGlyph id="chatgpt" size={30} />,
    key: "required",
    defaultUrl: "https://api.openai.com/v1",
    link: { url: "https://platform.openai.com/api-keys", label: "ai.key.get" },
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1", "o4-mini"],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    desc: "ai.provider.anthropic.desc",
    glyph: <BrandGlyph id="claude" size={30} />,
    key: "required",
    defaultUrl: "https://api.anthropic.com",
    link: { url: "https://console.anthropic.com/settings/keys", label: "ai.key.get" },
    models: ["claude-sonnet-4-0", "claude-opus-4-0", "claude-3-5-haiku-latest"],
  },
  {
    id: "gemini",
    name: "Google Gemini",
    desc: "ai.provider.gemini.desc",
    glyph: <BrandGlyph id="gemini" size={30} />,
    key: "required",
    defaultUrl: "https://generativelanguage.googleapis.com/v1beta",
    link: { url: "https://aistudio.google.com/apikey", label: "ai.key.get" },
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash", "gemini-2.5-flash-lite"],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    desc: "ai.provider.openrouter.desc",
    glyph: <Glyph bg="linear-gradient(135deg,#6366f1,#8b5cf6)" icon={Waypoints} />,
    key: "required",
    defaultUrl: "https://openrouter.ai/api/v1",
    link: { url: "https://openrouter.ai/keys", label: "ai.key.get" },
    models: ["openai/gpt-4o-mini", "anthropic/claude-sonnet-4", "google/gemini-2.5-flash", "meta-llama/llama-3.3-70b-instruct"],
  },
  {
    id: "groq",
    name: "Groq",
    desc: "ai.provider.groq.desc",
    glyph: <Glyph bg="linear-gradient(135deg,#f97316,#e8412c)" icon={Zap} />,
    key: "required",
    defaultUrl: "https://api.groq.com/openai/v1",
    link: { url: "https://console.groq.com/keys", label: "ai.key.get" },
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "gemma2-9b-it"],
  },
  {
    id: "ollama",
    name: "Ollama",
    desc: "ai.provider.ollama.desc",
    glyph: <Glyph bg="linear-gradient(180deg,#f8fafc,#cbd5e1)" icon={HardDrive} color="#0f172a" />,
    key: "none",
    defaultUrl: "http://localhost:11434",
    link: { url: "https://ollama.com/download", label: "ai.ollama.get" },
    badge: { label: "ai.badge.local", tone: "green" },
    models: ["llama3.2", "llama3.1", "qwen2.5", "mistral", "gemma3", "phi4"],
  },
  {
    id: "custom",
    name: { key: "ai.provider.custom.name" },
    desc: "ai.provider.custom.desc",
    glyph: <Glyph bg="linear-gradient(135deg,#64748b,#1e293b)" icon={Server} />,
    key: "optional",
    defaultUrl: "http://localhost:1234/v1",
    badge: { label: "ai.badge.compatible", tone: "slate" },
    models: [],
  },
];

const providerMeta = (id: AiProviderKind) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

const FEATURES: Array<{ id: AiPurpose; label: AiKey; hint: AiKey; icon: LucideIcon; tint: string }> = [
  { id: "assistant", label: "ai.feature.assistant", hint: "ai.feature.assistantHint", icon: MessageSquare, tint: "#8b5cf6" },
  { id: "clipboard", label: "ai.feature.clipboard", hint: "ai.feature.clipboardHint", icon: ClipboardList, tint: "#0ea5e9" },
  { id: "search", label: "ai.feature.search", hint: "ai.feature.searchHint", icon: Search, tint: "#22c55e" },
  { id: "briefing", label: "ai.feature.briefing", hint: "ai.feature.briefingHint", icon: Newspaper, tint: "#f59e0b" },
  { id: "automation", label: "ai.feature.automation", hint: "ai.feature.automationHint", icon: Workflow, tint: "#ec4899" },
];

/** Stored prefs may predate a field (or be hand-edited): fill every gap from the defaults. */
function normalize(p: AiPrefs): AiPrefs {
  const provider = PROVIDERS.some((x) => x.id === p?.provider) ? p.provider : DEFAULT_AI_PREFS.provider;
  return {
    provider,
    model: typeof p?.model === "string" ? p.model : DEFAULT_AI_PREFS.model,
    baseUrl: typeof p?.baseUrl === "string" ? p.baseUrl : "",
    enabled: { ...DEFAULT_AI_PREFS.enabled, ...(p?.enabled ?? {}) },
  };
}

// ---------------------------------------------------------------- primitives (match SettingsModal's bento look)

function Section(props: { title: string; description?: string; children: ReactNode; span?: 1 | 2; icon?: LucideIcon; aside?: ReactNode }) {
  const Icon = props.icon;
  return (
    <section className="lgs-glass flex min-w-0 flex-col rounded-[24px] p-5" style={{ gridColumn: props.span === 1 ? "span 1" : "1 / -1" }}>
      <div className="mb-3 flex items-start gap-2.5">
        {Icon && (
          <span className="mt-px flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ background: "rgb(255 255 255 / 0.07)", boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.14)" }}>
            <Icon size={14} strokeWidth={2.2} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-[13px] font-semibold">{props.title}</h3>
          {props.description && <p className="m-0 mt-0.5 text-[11.5px] lb-muted">{props.description}</p>}
        </div>
        {props.aside ?? <span className="lgs-orb" aria-hidden="true" />}
      </div>
      <div className="flex flex-col gap-1.5">{props.children}</div>
    </section>
  );
}

/** A stacked form field: label + hint (and an optional status on the right), the control underneath. */
function Field(props: { label: string; hint?: ReactNode; aside?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div data-setting={props.label} className="flex flex-col gap-2 border-0 border-t border-solid py-3 first:border-t-0 first:pt-0" style={{ borderColor: "var(--g-hair)" }}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor={props.htmlFor} className="block text-[12.5px] font-medium">
            {props.label}
          </label>
          {props.hint && <div className="text-[11px] lb-muted">{props.hint}</div>}
        </div>
        {props.aside && <div className="flex shrink-0 items-center gap-2">{props.aside}</div>}
      </div>
      {props.children}
    </div>
  );
}

function Pill(props: { tone: "green" | "slate" | "amber" | "violet"; children: ReactNode; dot?: boolean }) {
  const tones: Record<string, { bg: string; ring: string; fg: string }> = {
    green: { bg: "rgb(74 222 128 / 0.14)", ring: "rgb(74 222 128 / 0.4)", fg: "var(--lb-green)" },
    slate: { bg: "rgb(255 255 255 / 0.07)", ring: "rgb(255 255 255 / 0.18)", fg: "var(--lb-muted)" },
    amber: { bg: "rgb(251 191 36 / 0.12)", ring: "rgb(251 191 36 / 0.38)", fg: "var(--lb-amber)" },
    violet: { bg: "rgb(139 92 246 / 0.18)", ring: "rgb(167 139 250 / 0.45)", fg: "#ddd6fe" },
  };
  const c = tones[props.tone];
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-[3px] text-[10.5px] font-semibold leading-none"
      style={{ background: c.bg, boxShadow: `inset 0 0 0 1px ${c.ring}`, color: c.fg }}
    >
      {props.dot && <span className="h-1.5 w-1.5 rounded-full" style={{ background: "currentColor", boxShadow: "0 0 6px currentColor" }} />}
      {props.children}
    </span>
  );
}

const inputStyle: CSSProperties = { color: "var(--lb-text)" };
const inputClass = "lb-focus min-w-0 flex-1 rounded-full border-none px-3.5 py-2 text-[12.5px] outline-none";

function InlineError({ text }: { text: string }) {
  return (
    <div role="alert" className="flex items-start gap-1.5 text-[11.5px]" style={{ color: "var(--lb-amber)" }}>
      <AlertTriangle size={13} className="mt-px shrink-0" />
      <span>{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------- hero status

function StatusHero(props: { status: AiStatus | null | undefined; prefs: AiPrefs; providerName: (p: ProviderMeta) => string }) {
  const tt = useAiT();
  const { status, prefs } = props;
  const ready = status?.configured === true;
  const meta = providerMeta((status?.provider as AiProviderKind | null) ?? prefs.provider);
  const model = status?.model || prefs.model;
  return (
    <div
      className="relative flex items-center gap-4 overflow-hidden rounded-[24px] p-5"
      style={{
        gridColumn: "1 / -1",
        background: ready
          ? "linear-gradient(120deg, rgb(34 197 94 / 0.2), rgb(14 165 233 / 0.12) 60%, rgb(28 32 42 / 0.92))"
          : "linear-gradient(120deg, rgb(124 58 237 / 0.26), rgb(37 99 235 / 0.14) 60%, rgb(28 32 42 / 0.92))",
        boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.14), inset 0 1px 0 rgb(255 255 255 / 0.22), 0 16px 40px -8px rgb(0 0 0 / 0.45)",
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -end-10 -top-16 h-44 w-44 rounded-full"
        style={{ background: ready ? "radial-gradient(circle, rgb(74 222 128 / 0.28), transparent 70%)" : "radial-gradient(circle, rgb(167 139 250 / 0.35), transparent 70%)" }}
      />
      <span
        aria-hidden="true"
        className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px]"
        style={{
          background: ready ? "linear-gradient(180deg,#22c55e,#15803d)" : "linear-gradient(180deg,#8b5cf6,#6d28d9)",
          boxShadow: "inset 0 2px 3px rgb(255 255 255 / 0.45), 0 10px 24px -6px rgb(0 0 0 / 0.55)",
          color: "#fff",
        }}
      >
        {ready ? <Check size={22} strokeWidth={2.6} /> : <Sparkles size={22} strokeWidth={2.2} />}
      </span>
      <div className="relative min-w-0 flex-1">
        <div className="text-[15px] font-semibold tracking-tight">
          {status === undefined ? tt("ai.status.checking") : ready ? tt("ai.status.ready") : tt("ai.status.setup")}
        </div>
        <div className="mt-0.5 truncate text-[12px] lb-muted">
          {ready ? tt("ai.status.readyHint", { provider: props.providerName(meta), model: model || "—" }) : tt("ai.status.setupHint")}
        </div>
      </div>
      {ready && <div className="relative hidden shrink-0 sm:block">{meta.glyph}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- provider cards

function ProviderCards(props: { value: AiProviderKind; onPick: (id: AiProviderKind) => void; providerName: (p: ProviderMeta) => string }) {
  const tt = useAiT();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = PROVIDERS.findIndex((p) => p.id === props.value);
  const move = (to: number) => {
    const next = (to + PROVIDERS.length) % PROVIDERS.length;
    props.onPick(PROVIDERS[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={tt("ai.provider.title")} className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(178px, 1fr))" }}>
      {PROVIDERS.map((p, i) => {
        const active = p.id === props.value;
        return (
          <button
            key={p.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (index < 0 && i === 0) ? 0 : -1}
            className="lgw-choice lb-focus relative flex min-w-0 flex-col items-start gap-2 rounded-[18px] p-3 text-start"
            style={{ transition: "border-color 160ms ease, background 160ms ease, scale 140ms ease" }}
            onClick={() => props.onPick(p.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") move(i + 1);
              else if (e.key === "ArrowLeft" || e.key === "ArrowUp") move(i - 1);
              else return;
              e.preventDefault();
            }}
          >
            <div className="flex w-full items-center gap-2.5">
              {p.glyph}
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{props.providerName(p)}</span>
              <span
                aria-hidden="true"
                className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
                style={{
                  background: active ? "linear-gradient(180deg,#4ade80,#16a34a)" : "transparent",
                  boxShadow: active ? "0 0 10px rgb(74 222 128 / 0.5)" : "inset 0 0 0 1.5px rgb(255 255 255 / 0.28)",
                  transition: "background 160ms ease, box-shadow 160ms ease",
                }}
              >
                {active && <Check size={11} strokeWidth={3.2} color="#052e16" />}
              </span>
            </div>
            <span className="text-[11.5px] leading-snug lb-muted">{tt(p.desc)}</span>
            {p.badge && (
              <Pill tone={p.badge.tone} dot={p.badge.tone === "green"}>
                {p.badge.tone === "green" && <Lock size={9} strokeWidth={2.8} />}
                {tt(p.badge.label)}
              </Pill>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- API key

function KeyField(props: { meta: ProviderMeta; providerName: string; hasKey: boolean | null; onChanged: (saved: boolean) => void }) {
  const tt = useAiT();
  const id = useId();
  const { meta } = props;
  const [draft, setDraft] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    setDraft("");
    setError(null);
    setReveal(false);
  }, [meta.id]);

  const run = async (key: string | null) => {
    setBusy(key === null ? "remove" : "save");
    setError(null);
    try {
      await aiSetKey(meta.id, key);
      setDraft("");
      setReveal(false);
      props.onChanged(key !== null);
      if (key !== null) {
        setFlash(true);
        window.setTimeout(() => setFlash(false), 1600);
      }
    } catch (e) {
      setError(friendlyAiError(e, tt));
    } finally {
      setBusy(null);
    }
  };
  const save = () => {
    const key = draft.trim();
    if (key && !busy) void run(key);
  };

  if (meta.key === "none") {
    return (
      <Field label={tt("ai.key.label")} aside={<Pill tone="green" dot>{tt("ai.badge.local")}</Pill>}>
        <div className="flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-[12px]" style={{ background: "rgb(74 222 128 / 0.1)", boxShadow: "inset 0 0 0 1px rgb(74 222 128 / 0.22)" }}>
          <ShieldCheck size={15} className="shrink-0" style={{ color: "var(--lb-green)" }} />
          <span className="flex-1">{tt("ai.key.notNeeded")}</span>
          {meta.link && <LinkButton url={meta.link.url} label={tt(meta.link.label)} />}
        </div>
      </Field>
    );
  }

  const statusPill =
    props.hasKey === null ? (
      <Pill tone="slate">{tt("ai.key.unknown")}</Pill>
    ) : props.hasKey ? (
      <Pill tone="green" dot>{tt("ai.key.saved")}</Pill>
    ) : (
      <Pill tone={meta.key === "required" ? "amber" : "slate"}>{tt("ai.key.none")}</Pill>
    );

  return (
    <Field
      label={tt("ai.key.label")}
      htmlFor={id}
      hint={meta.key === "optional" ? tt("ai.key.hintOptional") : tt("ai.key.hint")}
      aside={
        <>
          {meta.link && <LinkButton url={meta.link.url} label={tt(meta.link.label)} />}
          {statusPill}
        </>
      }
    >
      <div className="flex items-center gap-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <KeyRound size={14} className="pointer-events-none absolute start-3 lb-faint" aria-hidden="true" />
          <input
            id={id}
            type={reveal ? "text" : "password"}
            value={draft}
            autoComplete="off"
            spellCheck={false}
            placeholder={props.hasKey ? tt("ai.key.placeholderReplace") : tt("ai.key.placeholder", { provider: props.providerName })}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            className={`${inputClass} ps-9 pe-9 font-mono`}
            style={inputStyle}
          />
          {draft && (
            <button
              type="button"
              className="lb-focus absolute end-1.5 flex h-7 w-7 items-center justify-center rounded-full border-none bg-transparent lb-muted"
              aria-label={reveal ? tt("ai.key.hide") : tt("ai.key.show")}
              aria-pressed={reveal}
              onClick={() => setReveal((v) => !v)}
            >
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          )}
        </div>
        <button
          type="button"
          className="lgs-primary lb-focus flex shrink-0 items-center gap-1.5 rounded-full border-none px-3.5 py-2 text-[12px] font-semibold"
          disabled={!draft.trim() || busy !== null}
          style={{ opacity: !draft.trim() && !flash ? 0.55 : 1 }}
          onClick={save}
        >
          {busy === "save" ? <Loader2 size={13} className="animate-spin" /> : flash ? <Check size={13} strokeWidth={3} /> : null}
          {busy === "save" ? tt("ai.key.saving") : flash ? tt("ai.key.saved") : tt("ai.key.save")}
        </button>
        {props.hasKey && (
          <button
            type="button"
            className="lgs-btn lb-focus flex shrink-0 items-center gap-1.5 rounded-full border-none px-3 py-2 text-[12px]"
            disabled={busy !== null}
            onClick={() => void run(null)}
          >
            {busy === "remove" ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
            {tt("ai.key.remove")}
          </button>
        )}
      </div>
      {error && <InlineError text={error} />}
    </Field>
  );
}

function LinkButton(props: { url: string; label: string }) {
  return (
    <button
      type="button"
      className="lb-focus flex items-center gap-1 whitespace-nowrap rounded-full border-none bg-transparent px-1.5 py-0.5 text-[11.5px] font-medium"
      style={{ color: "#93c5fd" }}
      onClick={() => void ipc.openTarget(props.url).catch(() => undefined)}
    >
      {props.label}
      <ExternalLink size={11} strokeWidth={2.4} />
    </button>
  );
}

// ---------------------------------------------------------------- model combobox

function ModelPicker(props: { meta: ProviderMeta; providerName: string; value: string; onCommit: (model: string) => void }) {
  const tt = useAiT();
  const id = useId();
  const listId = `${id}-list`;
  const { meta } = props;
  const [draft, setDraft] = useState(props.value);
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(0);
  const [live, setLive] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setDraft(props.value), [props.value]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const models = await aiListModels(meta.id);
      if (mine !== seq.current) return;
      const clean = Array.from(new Set((Array.isArray(models) ? models : []).filter((m) => typeof m === "string" && m.trim()))).sort((a, b) => a.localeCompare(b));
      setLive(clean.length ? clean : null);
    } catch (e) {
      if (mine !== seq.current) return;
      setLive(null);
      setError(friendlyAiError(e, tt));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload per provider only
  }, [meta.id]);

  useEffect(() => {
    setLive(null);
    void load();
  }, [load]);

  const source = live ?? meta.models;
  const q = draft.trim().toLowerCase();
  const filtered = useMemo(() => (typing && q ? source.filter((m) => m.toLowerCase().includes(q)) : source).slice(0, 200), [source, typing, q]);
  const showTyped = typing && q !== "" && !source.some((m) => m.toLowerCase() === q);
  const options = showTyped ? [draft.trim(), ...filtered] : filtered;

  useEffect(() => setActive(0), [q, open]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const commit = (model: string) => {
    const next = model.trim();
    setOpen(false);
    setTyping(false);
    if (!next) {
      setDraft(props.value);
      return;
    }
    setDraft(next);
    if (next !== props.value) props.onCommit(next);
  };

  return (
    <Field
      label={tt("ai.model.label")}
      htmlFor={id}
      hint={tt("ai.model.hint")}
      aside={
        <button
          type="button"
          className="lgs-btn lb-focus flex h-7 w-7 items-center justify-center rounded-full border-none"
          aria-label={tt("ai.model.refresh")}
          title={tt("ai.model.refresh")}
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={13} strokeWidth={2.4} className={loading ? "animate-spin" : undefined} />
        </button>
      }
    >
      <div className="relative">
        <div className="relative flex items-center">
          <Sparkles size={14} className="pointer-events-none absolute start-3 lb-faint" aria-hidden="true" />
          <input
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && options.length ? `${id}-opt-${active}` : undefined}
            value={draft}
            spellCheck={false}
            autoComplete="off"
            placeholder={meta.models[0] ?? tt("ai.model.placeholder")}
            onChange={(e) => {
              setDraft(e.target.value);
              setTyping(true);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={() => commit(draft)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (!open) setOpen(true);
                else setActive((a) => Math.min(a + 1, Math.max(options.length - 1, 0)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                commit(open && options[active] ? options[active] : draft);
              } else if (e.key === "Escape") {
                if (open) {
                  e.preventDefault();
                  e.stopPropagation();
                }
                setOpen(false);
                setTyping(false);
                setDraft(props.value);
              }
            }}
            className={`${inputClass} w-full ps-9 pe-9 font-mono`}
            style={inputStyle}
          />
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="absolute end-1.5 flex h-7 w-7 items-center justify-center rounded-full border-none bg-transparent lb-muted"
            onMouseDown={(e) => {
              e.preventDefault();
              setOpen((v) => !v);
              setTyping(false);
            }}
          >
            <ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 160ms ease" }} />
          </button>
        </div>
        {open && (
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={tt("ai.model.label")}
            className="lb-thin-scroll absolute inset-x-0 top-full z-20 mt-1.5 max-h-[232px] overflow-y-auto rounded-[16px] p-1.5"
            style={{ background: "rgb(20 23 31 / 0.98)", boxShadow: "0 0 0 1px rgb(255 255 255 / 0.14), 0 18px 40px -10px rgb(0 0 0 / 0.7)", backdropFilter: "blur(20px)" }}
          >
            <div className="px-2.5 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-wider lb-faint">
              {live ? tt("ai.model.available") : tt("ai.model.suggested")}
            </div>
            {options.length === 0 && <div className="px-2.5 py-2 text-[12px] lb-muted">{tt("ai.model.empty")}</div>}
            {options.map((m, i) => {
              const isTyped = showTyped && i === 0;
              const selected = m === props.value;
              return (
                <div
                  key={`${isTyped ? "typed:" : ""}${m}`}
                  id={`${id}-opt-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  className="flex cursor-pointer items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-[12px]"
                  style={{ background: i === active ? "rgb(255 255 255 / 0.09)" : undefined }}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commit(m);
                  }}
                >
                  <span className={`min-w-0 flex-1 truncate ${isTyped ? "" : "font-mono"}`}>{isTyped ? tt("ai.model.useTyped", { model: m }) : m}</span>
                  {selected && !isTyped && <Check size={13} strokeWidth={2.8} style={{ color: "var(--lb-green)" }} />}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex min-h-[16px] items-center gap-1.5 text-[11px]" aria-live="polite">
        {loading ? (
          <span className="flex items-center gap-1.5 lb-muted">
            <Loader2 size={12} className="animate-spin" />
            {tt("ai.model.loading")}
          </span>
        ) : live ? (
          <span className="flex items-center gap-1.5 lb-muted">
            <CheckCircle2 size={12} style={{ color: "var(--lb-green)" }} />
            {tt("ai.model.fromProvider", { count: live.length, provider: props.providerName })}
          </span>
        ) : error ? (
          <span className="flex min-w-0 items-start gap-1.5" style={{ color: "var(--lb-amber)" }}>
            <AlertTriangle size={12} className="mt-px shrink-0" />
            <span className="min-w-0">
              {meta.models.length ? tt("ai.model.listFailed") : null} <span className="lb-faint">{error}</span>
            </span>
          </span>
        ) : null}
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------- base URL

function BaseUrlField(props: { meta: ProviderMeta; value: string; onCommit: (url: string) => void }) {
  const tt = useAiT();
  const id = useId();
  const { meta } = props;
  const prominent = meta.id === "custom" || meta.id === "ollama";
  const [expanded, setExpanded] = useState(prominent || props.value !== "");
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  useEffect(() => setExpanded(prominent || props.value !== ""), [meta.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const next = draft.trim();
    if (next !== props.value) props.onCommit(next);
  };
  const input = (
    <div className="relative flex items-center">
      <Server size={14} className="pointer-events-none absolute start-3 lb-faint" aria-hidden="true" />
      <input
        id={id}
        type="url"
        value={draft}
        spellCheck={false}
        autoComplete="off"
        placeholder={meta.defaultUrl}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className={`${inputClass} w-full ps-9 font-mono`}
        style={inputStyle}
      />
    </div>
  );
  const hint = meta.id === "custom" ? tt("ai.baseUrl.hintCustom") : meta.id === "ollama" ? tt("ai.baseUrl.hintOllama") : tt("ai.baseUrl.hint");
  if (prominent) {
    return (
      <Field label={tt("ai.baseUrl.label")} htmlFor={id} hint={hint}>
        {input}
      </Field>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-0 border-t border-solid py-3" style={{ borderColor: "var(--g-hair)" }}>
      <button
        type="button"
        aria-expanded={expanded}
        className="lb-focus flex items-center gap-1.5 self-start rounded-full border-none bg-transparent px-0 py-0.5 text-[12px] font-medium lb-muted"
        onClick={() => setExpanded((v) => !v)}
      >
        <ChevronDown size={14} style={{ transform: expanded ? undefined : "rotate(-90deg)", transition: "transform 160ms ease" }} />
        {tt("ai.advanced")}
      </button>
      {expanded && (
        <div className="flex flex-col gap-2 ps-5">
          <div>
            <label htmlFor={id} className="block text-[12.5px] font-medium">
              {tt("ai.baseUrl.label")}
            </label>
            <div className="text-[11px] lb-muted">{hint}</div>
          </div>
          {input}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- connection test

type TestState = { kind: "idle" } | { kind: "running" } | { kind: "ok"; detail: string } | { kind: "error"; detail: string };

function TestRow(props: { state: TestState; onTest: () => void }) {
  const tt = useAiT();
  const { state } = props;
  return (
    <div className="flex flex-col gap-2 border-0 border-t border-solid pt-3" style={{ borderColor: "var(--g-hair)" }}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-medium">{tt("ai.test.label")}</div>
          <div className="text-[11px] lb-muted">{tt("ai.test.hint")}</div>
        </div>
        <button
          type="button"
          className="lgs-violet lb-focus flex shrink-0 items-center gap-1.5 rounded-full border-none px-4 py-2 text-[12px] font-semibold"
          disabled={state.kind === "running"}
          onClick={props.onTest}
        >
          {state.kind === "running" ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} strokeWidth={2.4} />}
          {state.kind === "running" ? tt("ai.test.running") : tt("ai.test.button")}
        </button>
      </div>
      {(state.kind === "ok" || state.kind === "error") && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-[14px] px-3 py-2.5 text-[12px]"
          style={
            state.kind === "ok"
              ? { background: "rgb(74 222 128 / 0.1)", boxShadow: "inset 0 0 0 1px rgb(74 222 128 / 0.3)" }
              : { background: "rgb(248 113 113 / 0.1)", boxShadow: "inset 0 0 0 1px rgb(248 113 113 / 0.3)" }
          }
        >
          {state.kind === "ok" ? (
            <CheckCircle2 size={15} className="mt-px shrink-0" style={{ color: "var(--lb-green)" }} />
          ) : (
            <AlertTriangle size={15} className="mt-px shrink-0" style={{ color: "var(--lb-red)" }} />
          )}
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{state.kind === "ok" ? tt("ai.test.ok") : tt("ai.test.failed")}</div>
            {state.detail && (
              <div className="text-[11.5px] lb-muted" style={{ overflowWrap: "anywhere" }}>
                {state.detail}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- features & privacy

function FeatureRow(props: { feature: (typeof FEATURES)[number]; checked: boolean; onChange: (v: boolean) => void }) {
  const tt = useAiT();
  const { feature } = props;
  const Icon = feature.icon;
  const label = tt(feature.label);
  return (
    <div data-setting={label} className="flex items-center gap-3 border-0 border-t border-solid py-2.5 first:border-t-0 first:pt-0" style={{ borderColor: "var(--g-hair)" }}>
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
        style={{
          background: `color-mix(in oklch, ${feature.tint} ${props.checked ? 26 : 10}%, transparent)`,
          boxShadow: `inset 0 0 0 1px color-mix(in oklch, ${feature.tint} ${props.checked ? 45 : 18}%, transparent)`,
          color: props.checked ? feature.tint : "var(--lb-faint)",
          transition: "background 180ms ease, color 180ms ease",
        }}
      >
        <Icon size={15} strokeWidth={2.2} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px]">{label}</div>
        <div className="text-[11px] lb-muted">{tt(feature.hint)}</div>
      </div>
      <LiquidGlassToggle variant="gel" label={label} checked={props.checked} onChange={props.onChange} />
    </div>
  );
}

function PrivacyNote({ local }: { local: boolean }) {
  const tt = useAiT();
  const items: Array<{ icon: LucideIcon; text: string; highlight?: boolean }> = [
    { icon: Waypoints, text: tt("ai.privacy.direct") },
    { icon: ShieldCheck, text: tt("ai.privacy.nothingElse") },
    { icon: Lock, text: tt("ai.privacy.keys") },
    { icon: HardDrive, text: local ? tt("ai.privacy.localActive") : tt("ai.privacy.local"), highlight: local },
  ];
  return (
    <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
      {items.map(({ icon: Icon, text, highlight }) => (
        <li key={text} className="flex items-start gap-2.5 text-[12px] leading-snug" style={highlight ? { color: "var(--lb-green)" } : undefined}>
          <Icon size={14} className="mt-[2px] shrink-0" style={{ color: highlight ? "var(--lb-green)" : "var(--lb-muted)" }} />
          <span className={highlight ? "font-medium" : undefined}>{text}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- panel

export default function AiPanel() {
  const tt = useAiT();
  const [stored, setStored] = useSmart<AiPrefs>("ai", DEFAULT_AI_PREFS);
  // Optimistic copy: the UI follows a change at once; the store's `smart:changed` reload confirms it.
  const [prefs, setPrefs] = useState<AiPrefs>(() => normalize(stored));
  useEffect(() => setPrefs(normalize(stored)), [stored]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatus | null | undefined>(undefined);
  /** Key saved / removed in this session, per provider: wins over `aiStatus()` (which only describes the active one). */
  const [keyKnown, setKeyKnown] = useState<Partial<Record<AiProviderKind, boolean>>>({});
  const [test, setTest] = useState<TestState>({ kind: "idle" });

  const providerName = useCallback((p: ProviderMeta) => (typeof p.name === "string" ? p.name : tt(p.name.key)), [tt]);
  const meta = providerMeta(prefs.provider);

  const refreshStatus = useCallback(() => {
    aiStatus()
      .then((s) => setStatus(s ?? null))
      .catch(() => setStatus(null));
  }, []);
  useEffect(refreshStatus, [refreshStatus]);

  const save = (patch: Partial<AiPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setSaveError(null);
    setStored(next)
      .then(refreshStatus)
      .catch(() => setSaveError(tt("ai.err.save")));
  };

  const pickProvider = (id: AiProviderKind) => {
    if (id === prefs.provider) return;
    const target = providerMeta(id);
    setTest({ kind: "idle" });
    save({ provider: id, model: target.models[0] ?? "", baseUrl: "" });
  };

  const hasKey: boolean | null =
    keyKnown[prefs.provider] ?? (status === null ? null : status === undefined ? false : status.configured && (!status.provider || status.provider === prefs.provider));

  const runTest = async () => {
    setTest({ kind: "running" });
    // Let a model / URL typed but not yet committed (blur) land first.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await new Promise((r) => window.setTimeout(r, 0));
    try {
      const detail = await aiTest();
      setTest({ kind: "ok", detail: typeof detail === "string" ? detail : "" });
    } catch (e) {
      setTest({ kind: "error", detail: friendlyAiError(e, tt) });
    } finally {
      refreshStatus();
    }
  };

  return (
    <div className="grid grid-cols-2 gap-3">
      <StatusHero status={status} prefs={prefs} providerName={providerName} />

      <Section title={tt("ai.provider.title")} description={tt("ai.provider.desc")} icon={Sparkles}>
        <ProviderCards value={prefs.provider} onPick={pickProvider} providerName={providerName} />
        {saveError && <InlineError text={saveError} />}
      </Section>

      <Section
        title={tt("ai.conn.title")}
        description={tt("ai.conn.desc", { provider: providerName(meta) })}
        icon={KeyRound}
        aside={<div className="shrink-0">{meta.glyph}</div>}
      >
        <KeyField
          meta={meta}
          providerName={providerName(meta)}
          hasKey={hasKey}
          onChanged={(saved) => {
            setKeyKnown((k) => ({ ...k, [meta.id]: saved }));
            setTest({ kind: "idle" });
            refreshStatus();
          }}
        />
        <ModelPicker key={meta.id} meta={meta} providerName={providerName(meta)} value={prefs.model} onCommit={(model) => save({ model })} />
        <BaseUrlField meta={meta} value={prefs.baseUrl} onCommit={(baseUrl) => save({ baseUrl })} />
        <TestRow state={test} onTest={() => void runTest()} />
      </Section>

      <Section title={tt("ai.features.title")} description={tt("ai.features.desc")} span={1}>
        {FEATURES.map((f) => (
          <FeatureRow key={f.id} feature={f} checked={prefs.enabled[f.id] !== false} onChange={(v) => save({ enabled: { ...prefs.enabled, [f.id]: v } })} />
        ))}
      </Section>

      <Section title={tt("ai.privacy.title")} span={1} icon={ShieldCheck} aside={meta.id === "ollama" ? <Pill tone="green" dot>{tt("ai.badge.local")}</Pill> : undefined}>
        <PrivacyNote local={meta.id === "ollama"} />
      </Section>
    </div>
  );
}
