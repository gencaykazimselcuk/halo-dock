// Text input with a suggestion list (exe names from the app index, installed apps for "Open app").
// Keyboard: ↑ / ↓ move, Enter picks, Escape closes. Suggestions come from the caller, sync or async.

import { useEffect, useId, useRef, useState } from "react";
import { fieldClass, fieldStyle } from "./primitives";

export interface Suggestion {
  value: string;
  label: string;
  detail?: string;
}

export function SuggestInput(props: {
  value: string;
  onChange: (v: string) => void;
  suggest: (query: string) => Suggestion[] | Promise<Suggestion[]>;
  placeholder?: string;
  invalid?: boolean;
  ariaLabel: string;
  describedBy?: string;
  className?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(0);
  const listId = useId();
  const seq = useRef(0);
  const suggestRef = useRef(props.suggest);
  suggestRef.current = props.suggest;

  useEffect(() => {
    if (!open) return;
    const n = ++seq.current;
    const handle = window.setTimeout(() => {
      void Promise.resolve(suggestRef.current(props.value))
        .then((list) => {
          if (n !== seq.current) return;
          setItems(list.slice(0, 8));
          setActive(0);
        })
        .catch(() => n === seq.current && setItems([]));
    }, 140);
    return () => window.clearTimeout(handle);
  }, [props.value, open]);

  const pick = (s: Suggestion) => {
    props.onChange(s.value);
    setOpen(false);
  };
  const shown = open && items.length > 0;
  return (
    <div className={`relative min-w-0 ${props.className ?? ""}`}>
      <input
        data-testid={props.testId}
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={props.ariaLabel}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        value={props.value}
        placeholder={props.placeholder}
        spellCheck={false}
        onChange={(e) => {
          props.onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (!shown) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => (a + 1) % items.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => (a - 1 + items.length) % items.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(items[active]);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className={`${fieldClass} w-full`}
        style={fieldStyle(props.invalid)}
      />
      {shown && (
        <div
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-[calc(100%+6px)] z-20 max-h-[220px] overflow-y-auto rounded-[14px] p-1"
          style={{ background: "rgb(22 25 33 / 0.98)", boxShadow: "0 0 0 1px rgb(255 255 255 / 0.12), 0 18px 40px -10px rgb(0 0 0 / 0.6)" }}
        >
          {items.map((s, i) => (
            <button
              key={`${s.value}-${i}`}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s)}
              className="flex w-full items-center gap-2 rounded-[10px] border-none px-2.5 py-1.5 text-start text-[12px]"
              style={{ background: i === active ? "var(--lb-card-hover)" : "transparent", color: "var(--lb-text)" }}
            >
              <span className="min-w-0 flex-1 truncate">{s.label}</span>
              {s.detail && <span className="max-w-[45%] shrink-0 truncate text-[10.5px] lb-faint">{s.detail}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
