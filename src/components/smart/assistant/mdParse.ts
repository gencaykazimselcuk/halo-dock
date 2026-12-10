// Tiny, safe markdown subset for assistant answers. Parses to plain data (no HTML strings): the renderer turns it
// into React elements, so model output can never inject markup. Streaming-friendly: an unclosed ``` fence is a
// code block up to the end, an unclosed ** / ` stays literal text.
// Self-check: node scripts/check-assistant-md.mjs (keep this file import-free and type-strippable).

export type Inline =
  | { t: "text"; v: string }
  | { t: "bold"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] };

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | { t: "code"; lang: string; v: string; open: boolean }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; start: number; items: Inline[][] }
  | { t: "quote"; c: Inline[] }
  | { t: "hr" };

/** Only these schemes become clickable links; anything else (javascript:, file:, …) stays text. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (/^https?:\/\/[^\s]+$/i.test(href)) return href;
  if (/^mailto:[^\s]+$/i.test(href)) return href;
  return null;
}

const FENCE = /^\s{0,3}(```|~~~)\s*([\w+#.-]*)\s*$/;
const UL = /^\s{0,3}[-*+]\s+(.*)$/;
const OL = /^\s{0,3}(\d{1,9})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", c: parseInline(para.join("\n")) });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1];
      const body: string[] = [];
      i++;
      let closed = false;
      while (i < lines.length) {
        if (lines[i].trim().startsWith(marker) && lines[i].trim().replace(/[`~]/g, "") === "") {
          closed = true;
          i++;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      blocks.push({ t: "code", lang: fence[2] ?? "", v: body.join("\n"), open: !closed });
      continue;
    }
    if (line.trim() === "") {
      flush();
      i++;
      continue;
    }
    if (HR.test(line) && !para.length) {
      blocks.push({ t: "hr" });
      i++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      blocks.push({ t: "h", level: h[1].length, c: parseInline(h[2]) });
      i++;
      continue;
    }
    if (UL.test(line) || OL.test(line)) {
      flush();
      const ordered = !UL.test(line);
      const items: string[] = [];
      const start = ordered ? Number(OL.exec(line)![1]) : 1;
      while (i < lines.length) {
        const m = ordered ? OL.exec(lines[i]) : UL.exec(lines[i]);
        if (m) {
          items.push(ordered ? m[2] : m[1]);
        } else if (lines[i].trim() !== "" && /^\s{2,}\S/.test(lines[i]) && items.length) {
          // Indented continuation line of the previous item.
          items[items.length - 1] += " " + lines[i].trim();
        } else break;
        i++;
      }
      const parsed = items.map((it) => parseInline(it));
      blocks.push(ordered ? { t: "ol", start, items: parsed } : { t: "ul", items: parsed });
      continue;
    }
    const q = QUOTE.exec(line);
    if (q) {
      flush();
      const body: string[] = [];
      while (i < lines.length) {
        const m = QUOTE.exec(lines[i]);
        if (!m) break;
        body.push(m[1]);
        i++;
      }
      blocks.push({ t: "quote", c: parseInline(body.join("\n")) });
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return blocks;
}

const AUTOLINK = /https?:\/\/[^\s<>()[\]"']+[^\s<>()[\]"'.,;:!?]/y;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const push = (node: Inline) => {
    if (text) out.push({ t: "text", v: text });
    text = "";
    out.push(node);
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length && /[\\`*_[\]()#>-]/.test(src[i + 1])) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        push({ t: "code", v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if ((ch === "*" || ch === "_") && src[i + 1] === ch) {
      const marker = ch + ch;
      const end = src.indexOf(marker, i + 2);
      if (end > i + 2) {
        push({ t: "bold", c: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if ((ch === "*" || ch === "_") && src[i + 1] !== ch && src[i + 1] !== " " && src[i + 1] !== undefined) {
      // Single-marker emphasis; `_` only at word boundaries so snake_case stays text.
      const wordBefore = i > 0 && /\w/.test(src[i - 1]);
      if (!(ch === "_" && wordBefore)) {
        let end = src.indexOf(ch, i + 1);
        while (end !== -1 && (src[end - 1] === " " || src[end + 1] === ch)) end = src.indexOf(ch, end + (src[end + 1] === ch ? 2 : 1));
        if (end > i + 1 && !(ch === "_" && /\w/.test(src[end + 1] ?? ""))) {
          push({ t: "em", c: parseInline(src.slice(i + 1, end)) });
          i = end + 1;
          continue;
        }
      }
    }
    if (ch === "[") {
      const close = src.indexOf("]", i + 1);
      if (close > i && src[close + 1] === "(") {
        const paren = src.indexOf(")", close + 2);
        if (paren > close) {
          const label = src.slice(i + 1, close);
          const href = safeHref(src.slice(close + 2, paren));
          const children = parseInline(label);
          if (href) push({ t: "link", href, c: children });
          else {
            for (const c of children) push(c);
          }
          i = paren + 1;
          continue;
        }
      }
    }
    if (ch === "h" && (i === 0 || /[\s(]/.test(src[i - 1]))) {
      AUTOLINK.lastIndex = i;
      const m = AUTOLINK.exec(src);
      if (m) {
        push({ t: "link", href: m[0], c: [{ t: "text", v: m[0] }] });
        i += m[0].length;
        continue;
      }
    }
    text += ch;
    i++;
  }
  if (text) out.push({ t: "text", v: text });
  return out;
}
