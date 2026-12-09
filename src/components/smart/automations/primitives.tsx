// Settings-canvas primitives for the Automations panel. They mirror the private Section / Row / Segmented
// helpers in SettingsModal.tsx (same classes: .lgs-glass, .lgs-seg, .lgs-btn …) so the panel reads as
// part of Settings without touching that file.

import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { LiquidGlassToggle } from "../../LiquidGlassToggle";

export function Toggle(props: Omit<Parameters<typeof LiquidGlassToggle>[0], "variant">) {
  return <LiquidGlassToggle {...props} variant="gel" />;
}

export function Card(props: { title?: string; description?: string; icon?: LucideIcon; aside?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  const Icon = props.icon;
  return (
    <section data-testid={props.testId} className={`lgs-glass flex min-w-0 flex-col rounded-[24px] p-5 ${props.className ?? ""}`}>
      {(props.title || props.aside) && (
        <div className="mb-2 flex items-start gap-2.5">
          {Icon && (
            <span className="mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px]" style={{ background: "color-mix(in oklch, var(--set-accent, var(--lb-accent)) 18%, transparent)", color: "var(--set-accent, var(--lb-accent))" }}>
              <Icon size={13} strokeWidth={2.4} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            {props.title && <h3 className="m-0 text-[13px] font-semibold">{props.title}</h3>}
            {props.description && <p className="m-0 mt-0.5 text-[11.5px] lb-muted">{props.description}</p>}
          </div>
          {props.aside ?? <span className="lgs-orb" aria-hidden="true" />}
        </div>
      )}
      {props.children}
    </section>
  );
}

export function Segmented<T extends string>(props: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="lgs-seg flex w-fit rounded-full p-[3px]" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => {
        const active = props.value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            className="lb-focus whitespace-nowrap rounded-full border-none px-3 py-1 text-[12px]"
            style={{ fontWeight: active ? 600 : 450, color: active ? "var(--lb-text)" : "var(--lb-muted)" }}
            onClick={() => props.onChange(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export const fieldClass = "lb-focus rounded-full border-none px-3 py-1.5 text-[12px] outline-none";
export const fieldStyle = (invalid?: boolean): CSSProperties => ({
  background: "var(--lb-track)",
  color: "var(--lb-text)",
  boxShadow: invalid ? "0 0 0 1.5px var(--lb-red)" : undefined,
});

export function IconButton(props: { icon: LucideIcon; label: string; onClick: () => void; tone?: "danger" | "accent"; active?: boolean; testId?: string }) {
  const Icon = props.icon;
  const color = props.tone === "danger" ? "var(--lb-red)" : props.tone === "accent" ? "var(--set-accent, var(--lb-accent))" : "var(--lb-muted)";
  return (
    <button
      type="button"
      data-testid={props.testId}
      title={props.label}
      aria-label={props.label}
      onClick={props.onClick}
      className="lb-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-none transition-colors hover:bg-[var(--lb-card-hover)]"
      style={{ background: props.active ? "var(--lb-card-hover)" : "transparent", color }}
    >
      <Icon size={14} strokeWidth={2.2} />
    </button>
  );
}

export function FieldError({ text, id }: { text?: string; id?: string }) {
  if (!text) return null;
  return (
    <div id={id} role="alert" className="ps-3 pt-1 text-[11px]" style={{ color: "var(--lb-red)" }}>
      {text}
    </div>
  );
}

/** A small rounded tile holding an icon, tinted with `hue` (an OKLCH hue angle). */
export function IconTile({ icon: Icon, hue, size = 34 }: { icon: LucideIcon; hue: number; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        color: `oklch(0.9 0.09 ${hue})`,
        background: `linear-gradient(160deg, oklch(0.55 0.16 ${hue} / 0.55), oklch(0.35 0.12 ${hue} / 0.55))`,
        boxShadow: `inset 0 1px 0 rgb(255 255 255 / 0.25), 0 0 0 1px oklch(0.7 0.12 ${hue} / 0.35), 0 6px 16px -6px oklch(0.5 0.16 ${hue} / 0.6)`,
      }}
    >
      <Icon size={Math.round(size * 0.5)} strokeWidth={2.2} />
    </span>
  );
}
