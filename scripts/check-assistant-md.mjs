// Self-check for the Ask Halo markdown subset (Node >= 22.18 strips the TypeScript types): node scripts/check-assistant-md.mjs
import assert from "node:assert/strict";
import { parseInline, parseMarkdown, safeHref } from "../src/components/smart/assistant/markdown.ts";

// Paragraphs split on blank lines; single newlines stay inside the paragraph.
assert.deepEqual(parseMarkdown("one\ntwo\n\nthree").map((b) => b.t), ["p", "p"]);

// Bold, emphasis, inline code; snake_case and lone stars stay text.
assert.deepEqual(parseInline("a **b** c"), [{ t: "text", v: "a " }, { t: "bold", c: [{ t: "text", v: "b" }] }, { t: "text", v: " c" }]);
assert.deepEqual(parseInline("*hi*"), [{ t: "em", c: [{ t: "text", v: "hi" }] }]);
assert.deepEqual(parseInline("run `npm ci` now")[1], { t: "code", v: "npm ci" });
assert.deepEqual(parseInline("my_var_name"), [{ t: "text", v: "my_var_name" }]);
assert.deepEqual(parseInline("2 * 3 * 4"), [{ t: "text", v: "2 * 3 * 4" }]);
// Streaming: unclosed markers are literal.
assert.deepEqual(parseInline("**bold"), [{ t: "text", v: "**bold" }]);
assert.deepEqual(parseInline("`code"), [{ t: "text", v: "`code" }]);

// Links: only http(s) / mailto are clickable; javascript: keeps its label as text.
assert.deepEqual(parseInline("[Halo](https://example.com)"), [{ t: "link", href: "https://example.com", c: [{ t: "text", v: "Halo" }] }]);
assert.deepEqual(parseInline("[x](javascript:alert(1))")[0], { t: "text", v: "x" });
assert.equal(safeHref("file:///C:/Windows"), null);
assert.equal(parseInline("see https://a.dev/x.")[1].href, "https://a.dev/x");

// Code fences, closed and still streaming.
const code = parseMarkdown("intro\n```ts\nconst a = 1;\n```\nafter");
assert.deepEqual(code.map((b) => b.t), ["p", "code", "p"]);
assert.deepEqual(code[1], { t: "code", lang: "ts", v: "const a = 1;", open: false });
const open = parseMarkdown("```\nline 1\nline 2");
assert.deepEqual(open, [{ t: "code", lang: "", v: "line 1\nline 2", open: true }]);

// Lists, headings, quotes, rules.
const list = parseMarkdown("- one\n- **two**\n\n3. c\n4. d");
assert.equal(list[0].t, "ul");
assert.equal(list[0].items.length, 2);
assert.equal(list[1].t, "ol");
assert.equal(list[1].start, 3);
assert.deepEqual(parseMarkdown("## Title").map((b) => [b.t, b.level]), [["h", 2]]);
assert.equal(parseMarkdown("> quoted\n> more")[0].t, "quote");
assert.equal(parseMarkdown("---")[0].t, "hr");

console.log("assistant markdown: ok");
