// Self-check for src/smart/clipboardAi.ts (Node >= 22.18 strips the TypeScript types): node scripts/check-clipboard-ai.mjs
import assert from "node:assert/strict";
import {
  buildClipboardPrompt,
  CLIPBOARD_AI_MAX_CHARS,
  languageName,
  looksLikeCode,
  looksSensitive,
  parseTodos,
  sameClipText,
  truncateForAi,
} from "../src/smart/clipboardAi.ts";

// looksLikeCode: code, markup, shell commands...
for (const code of [
  "const x = foo(1);",
  "import { a } from 'b';\nexport const y = a();",
  "def foo(x):\n    return x + 1\n",
  'fn main() {\n    println!("hi");\n}',
  "for (const a of b) {\n  console.log(a);\n}",
  '<div class="card">hi</div>',
  "SELECT id, name FROM users WHERE active = 1",
  "npm run tauri dev",
  "git rebase -i origin/main",
  "```js\nalert(1)\n```",
  "public static void main(String[] args) {\n  System.out.println(1);\n}",
]) assert.equal(looksLikeCode(code), true, `code: ${code}`);
// ...but not prose, URLs or e-mail addresses.
for (const prose of [
  "Meeting moved to 3 PM, same room",
  "Hi team,\nplease send the report by Friday (end of day); thanks.\nBest, Ana",
  "If (possible) let's meet at noon.",
  "import the file from disk",
  "Return the book by Friday.",
  "https://github.com/gencaykazimselcuk/halo-dock",
  "someone@example.com",
  "",
  "   \n  ",
]) assert.equal(looksLikeCode(prose), false, `prose: ${JSON.stringify(prose)}`);

// looksSensitive: credentials are never sent to AI.
for (const secret of ["P@ssw0rd!x", "sk-proj-abcdefghijklmnop1234", "ghp_" + "a".repeat(36), "AKIAABCDEFGHIJKLMNOP", "password: hunter22", "-----BEGIN RSA PRIVATE KEY-----\nabc"])
  assert.equal(looksSensitive(secret), true, `secret: ${secret}`);
for (const plain of ["hello world", "useClipboardWidget", "C:\\Users\\me\\file.txt", "https://example.com/a?b=C1&d=2", "12345678", "Meeting moved to 3 PM"])
  assert.equal(looksSensitive(plain), false, `plain: ${plain}`);

// buildClipboardPrompt: short text goes through whole, untruncated.
const short = buildClipboardPrompt("summarize", "Hello there", "fr");
assert.equal(short.truncated, false);
assert.equal(short.sentChars, 11);
assert.equal(short.messages.length, 2);
assert.equal(short.messages[0].role, "system");
assert.equal(short.messages[1].role, "user");
assert.match(short.messages[1].content, /<clipboard>\nHello there\n<\/clipboard>$/);
assert.match(short.messages[1].content, /French/);
assert.doesNotMatch(short.messages[1].content, /Note:/);

// Long text is capped at ~8k characters with a note.
const long = "word ".repeat(4000); // 20 000 chars
assert.equal(CLIPBOARD_AI_MAX_CHARS, 8000);
const cut = buildClipboardPrompt("shorten", long, "en");
assert.equal(cut.truncated, true);
assert.ok(cut.sentChars <= CLIPBOARD_AI_MAX_CHARS && cut.sentChars >= CLIPBOARD_AI_MAX_CHARS * 0.9, `sent ${cut.sentChars}`);
assert.ok(cut.messages[1].content.length < CLIPBOARD_AI_MAX_CHARS + 1500);
assert.match(cut.messages[1].content, /Note: the copied text is 20000 characters long; only the first \d+ are included/);
// No word break near the end: hard cut at the limit.
assert.equal(truncateForAi("x".repeat(9000)).text.length, CLIPBOARD_AI_MAX_CHARS);
// A surrogate pair is never split.
const emoji = truncateForAi("a".repeat(7999) + "😀" + "b".repeat(100));
assert.equal(emoji.text.length, 7999);
// A preview of a longer copy also gets the note.
const preview = buildClipboardPrompt("summarize", "a".repeat(400), "en", { totalChars: 5000 });
assert.equal(preview.truncated, true);
assert.match(preview.messages[1].content, /5000 characters long; only the first 400/);

// Translate targets the chosen language; explain / todos use the UI language.
assert.match(buildClipboardPrompt("translate", "Bonjour", "fr", { targetLang: "ja" }).messages[1].content, /into Japanese/);
assert.match(buildClipboardPrompt("translate", "Bonjour", "de").messages[1].content, /into German/);
assert.match(buildClipboardPrompt("explainCode", "x()", "en").messages[1].content, /in English/);
assert.match(buildClipboardPrompt("todos", "call Bob", "en").messages[1].content, /NONE/);
assert.equal(languageName("xx"), "xx");

// parseTodos strips bullets, numbering and checkboxes; NONE means nothing.
assert.deepEqual(parseTodos("- Call Bob\n* Send the deck\n1. Book a room\n- [ ] Review PR\n- Call Bob\n\nTasks:\n"), ["Call Bob", "Send the deck", "Book a room", "Review PR"]);
assert.deepEqual(parseTodos("NONE"), []);

// sameClipText matches the history preview (CRLF, 400 chars) to the full result.
assert.equal(sameClipText("a\r\nb", "a\nb"), true);
assert.equal(sameClipText("x".repeat(400), "x".repeat(900)), true);
assert.equal(sameClipText("abc", "abcdef"), false);
assert.equal(sameClipText("", ""), false);

console.log("clipboard-ai: ok");
