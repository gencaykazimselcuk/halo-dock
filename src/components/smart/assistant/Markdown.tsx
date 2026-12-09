// Renders the parsed markdown subset (./markdown.ts) as React elements: model output is never set as HTML.

import { Check, Copy } from "lucide-react";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { ipc } from "../../../lib/ipc";
import { parseMarkdown, type Block, type Inline } from "./markdown";
import { useAssistantT } from "./i18n";

const MONO = "ui-monospace, 'Cascadia Code', 'Cascadia Mono', Consolas, monospace";

export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}

function Inlines({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return <span key={i}>{n.v}</span>;
      case "bold":
        return (
          <strong key={i} className="font-semibold">
            <Inlines nodes={n.c} />
          </strong>
        );
      case "em":
        return (
          <em key={i}>
            <Inlines nodes={n.c} />
          </em>
        );
      case "code":
        return (
          <code key={i} className="halo-ask-icode rounded-[5px] px-[5px] py-[1px]" style={{ fontFamily: MONO, fontSize: "0.92em" }}>
            {n.v}
          </code>
        );
      case "link":
        return (
          <a
            key={i}
            href={n.href}
            title={n.href}
            className="halo-ask-link"
            onClick={(e) => {
              e.preventDefault();
              void ipc.openTarget(n.href).catch(() => undefined);
            }}
          >
            <Inlines nodes={n.c} />
          </a>
        );
    }
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const t = useAssistantT();
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="halo-ask-code overflow-hidden rounded-[12px]">
      <div className="flex items-center justify-between px-3 py-1" style={{ fontSize: "var(--lb-small)" }}>
        <span className="lb-faint" style={{ fontFamily: MONO }}>
          {lang || "code"}
        </span>
        <button
          type="button"
          className="lb-icon-btn flex h-6 items-center gap-1 rounded-md px-1.5"
          style={{ width: "auto", fontSize: "var(--lb-small)" }}
          aria-label={t("assistant.copy")}
          onClick={() =>
            void copyText(code).then(() => {
              setCopied(true);
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => setCopied(false), 1400);
            })
          }
        >
          {copied ? <Check size={12} style={{ color: "var(--lb-green)" }} /> : <Copy size={12} className="lb-muted" />}
          <span className={copied ? "" : "lb-muted"}>{copied ? t("assistant.copied") : t("assistant.copy")}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto px-3 pb-2.5 pt-0.5" style={{ fontFamily: MONO, fontSize: 11.5, lineHeight: 1.55, whiteSpace: "pre" }}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.t) {
    case "p":
      return (
        <p className="m-0" style={{ whiteSpace: "pre-wrap" }}>
          <Inlines nodes={block.c} />
        </p>
      );
    case "h":
      return (
        <p className="m-0 font-semibold" style={{ fontSize: block.level <= 2 ? "1.12em" : "1.02em" }}>
          <Inlines nodes={block.c} />
        </p>
      );
    case "code":
      return <CodeBlock lang={block.lang} code={block.v} />;
    case "ul":
    case "ol": {
      const items = block.items.map((it, i) => (
        <li key={i} className="ps-0.5">
          <Inlines nodes={it} />
        </li>
      ));
      return block.t === "ul" ? (
        <ul className="m-0 flex list-disc flex-col gap-0.5 ps-5 marker:text-[var(--lb-faint)]">{items}</ul>
      ) : (
        <ol start={block.start} className="m-0 flex list-decimal flex-col gap-0.5 ps-5 marker:text-[var(--lb-muted)]">
          {items}
        </ol>
      );
    }
    case "quote":
      return (
        <blockquote className="m-0 border-s-2 ps-3 lb-muted" style={{ borderColor: "var(--lb-track)", whiteSpace: "pre-wrap" }}>
          <Inlines nodes={block.c} />
        </blockquote>
      );
    case "hr":
      return <hr className="my-1 border-0" style={{ height: 1, background: "var(--lb-track)" }} />;
  }
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="flex min-w-0 flex-col gap-2" style={{ lineHeight: 1.55, overflowWrap: "anywhere" }}>
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
    </div>
  );
});
