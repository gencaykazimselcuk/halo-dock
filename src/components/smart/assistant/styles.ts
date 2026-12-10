// Panel CSS (scoped `halo-ask-*` classes), rendered once by the host. Loops are stepped like every loop on the dock
// (~15 updates/s), held still in « Mode économie » and under prefers-reduced-motion.

export const ASSISTANT_CSS = `
.halo-ask-glow {
  background:
    radial-gradient(90% 55% at 0% 0%, color-mix(in srgb, var(--lb-accent) 17%, transparent), transparent 72%),
    radial-gradient(70% 45% at 100% 0%, color-mix(in srgb, var(--lb-purple) 13%, transparent), transparent 70%),
    linear-gradient(180deg, rgb(255 255 255 / 0.05), rgb(255 255 255 / 0) 30%);
}
.halo-ask-orb {
  position: relative;
  border-radius: 999px;
  background:
    radial-gradient(circle at 32% 26%, rgb(255 255 255 / 0.6), transparent 46%),
    conic-gradient(from 210deg, var(--lb-accent), var(--lb-purple), #64d2ff, var(--lb-accent));
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.22), 0 4px 14px color-mix(in srgb, var(--lb-accent) 40%, transparent);
  color: #fff;
}
.halo-ask-orb[data-busy="true"]::after {
  content: "";
  position: absolute;
  inset: -3px;
  border-radius: inherit;
  border: 1.5px solid transparent;
  border-top-color: color-mix(in srgb, var(--lb-accent) 80%, white);
  border-right-color: color-mix(in srgb, var(--lb-purple) 60%, transparent);
  animation: halo-ask-spin 1s steps(15) infinite;
}
@keyframes halo-ask-spin { to { transform: rotate(360deg); } }
.halo-ask-spin { animation: halo-ask-spin 1s steps(12) infinite; }
.halo-ask-dot { display: inline-block; width: 5px; height: 5px; border-radius: 999px; background: var(--lb-muted); animation: halo-ask-dot 1.2s steps(6) infinite; }
.halo-ask-dot:nth-child(2) { animation-delay: 0.2s; }
.halo-ask-dot:nth-child(3) { animation-delay: 0.4s; }
@keyframes halo-ask-dot { 0%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-2px); } }
.halo-ask-caret { display: inline-block; width: 7px; height: 1.05em; margin-inline-start: 2px; vertical-align: -0.15em; border-radius: 2px; background: var(--lb-accent); animation: halo-ask-blink 1s steps(2, jump-none) infinite; }
@keyframes halo-ask-blink { 50% { opacity: 0; } }
.halo-ask-scroll { scrollbar-width: thin; scrollbar-color: var(--lb-track) transparent; }
.halo-ask-user { background: color-mix(in srgb, var(--lb-accent) 26%, var(--lb-card)); box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.1); }
.halo-ask-chip { background: var(--lb-card); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-text) 7%, transparent); transition: background-color 140ms ease, transform 120ms ease; color: var(--lb-text); }
.halo-ask-chip:hover { background: var(--lb-card-hover); }
.halo-ask-chip:active { transform: scale(0.98); }
.halo-ask-chip:focus-visible, .halo-ask-btn:focus-visible { outline: 2px solid var(--lb-accent); outline-offset: 1px; }
.halo-ask-card { background: var(--lb-card); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-text) 6%, transparent); }
.halo-ask-confirm { background: color-mix(in srgb, var(--lb-amber) 11%, var(--lb-card)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-amber) 45%, transparent); }
.halo-ask-error { background: color-mix(in srgb, var(--lb-red) 12%, var(--lb-card)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-red) 35%, transparent); }
.halo-ask-composer { background: var(--lb-card); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-text) 9%, transparent); transition: box-shadow 160ms ease; }
.halo-ask-composer:focus-within { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-accent) 70%, transparent), 0 0 0 3px color-mix(in srgb, var(--lb-accent) 18%, transparent); }
.halo-ask-composer textarea { resize: none; background: transparent; border: none; outline: none; color: var(--lb-text); font: inherit; }
.halo-ask-composer textarea::placeholder { color: var(--lb-muted); }
.halo-ask-btn { display: inline-flex; align-items: center; justify-content: center; border: none; cursor: default; transition: background-color 140ms ease, transform 120ms ease, opacity 140ms ease; }
.halo-ask-btn:active:not(:disabled) { transform: scale(0.92); }
.halo-ask-btn[data-variant="primary"] { background: var(--lb-accent); color: #fff; box-shadow: 0 2px 10px color-mix(in srgb, var(--lb-accent) 40%, transparent); }
.halo-ask-btn[data-variant="primary"]:hover:not(:disabled) { background: color-mix(in srgb, var(--lb-accent) 86%, white); }
.halo-ask-btn[data-variant="primary"]:disabled { background: var(--lb-track); color: var(--lb-faint); box-shadow: none; }
.halo-ask-btn[data-variant="ghost"] { background: var(--lb-track); color: var(--lb-text); }
.halo-ask-btn[data-variant="ghost"]:hover { background: var(--lb-card-hover); }
.halo-ask-code { background: color-mix(in srgb, var(--lb-text) 7%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lb-text) 6%, transparent); }
.halo-ask-icode { background: color-mix(in srgb, var(--lb-text) 11%, transparent); }
.halo-ask-link { color: var(--lb-accent); text-decoration: none; cursor: pointer; }
.halo-ask-link:hover { text-decoration: underline; }
.halo-ask-msg .halo-ask-copy { opacity: 0; transition: opacity 140ms ease; }
.halo-ask-msg:hover .halo-ask-copy, .halo-ask-copy:focus-visible { opacity: 1; }
.halo-ask-enter { animation: halo-ask-enter 220ms cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes halo-ask-enter { from { opacity: 0; transform: translateY(4px); } }
html[data-eco="true"] .halo-ask-orb::after, html[data-eco="true"] .halo-ask-dot, html[data-eco="true"] .halo-ask-caret { animation: none; }
@media (prefers-reduced-motion: reduce) {
  .halo-ask-orb::after, .halo-ask-spin, .halo-ask-dot, .halo-ask-caret, .halo-ask-enter { animation: none !important; }
  .halo-ask-dot { opacity: 0.7; }
}
`;

/** Idempotent: the dock host and widget previews (picker window) both need the classes. */
export function ensureAssistantCss(): void {
  if (typeof document === "undefined" || document.getElementById("halo-assistant-css")) return;
  const style = document.createElement("style");
  style.id = "halo-assistant-css";
  style.textContent = ASSISTANT_CSS;
  document.head.appendChild(style);
}
