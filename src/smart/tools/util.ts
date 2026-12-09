// Shared helpers for the built-in tools: argument validation and compact results.

export type ToolArgs = Record<string, unknown>;
export type ToolRun = (args: ToolArgs) => Promise<string>;

/** Results the model reads stay small. */
export const MAX_RESULT = 2048;

export function badArgs(message: string): never {
  throw new Error(`tool.badArgs: ${message}`);
}

export function str(args: ToolArgs, key: string, opts: { required?: boolean; max?: number } = {}): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) {
    if (opts.required) badArgs(`"${key}" is required`);
    return undefined;
  }
  if (typeof v !== "string") badArgs(`"${key}" must be a string`);
  const s = v.trim();
  if (opts.required && !s) badArgs(`"${key}" must not be empty`);
  if (opts.max !== undefined && s.length > opts.max) badArgs(`"${key}" is longer than ${opts.max} characters`);
  return s || undefined;
}

export function reqStr(args: ToolArgs, key: string, max?: number): string {
  return str(args, key, { required: true, max }) as string;
}

export function int(args: ToolArgs, key: string, opts: { required?: boolean; min?: number; max?: number } = {}): number | undefined {
  let v = args[key];
  if (v === undefined || v === null) {
    if (opts.required) badArgs(`"${key}" is required`);
    return undefined;
  }
  // Models sometimes send numbers as strings ("50").
  if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) v = Number(v);
  if (typeof v !== "number" || !Number.isFinite(v)) badArgs(`"${key}" must be a number`);
  const n = Math.round(v);
  if (opts.min !== undefined && n < opts.min) badArgs(`"${key}" must be >= ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) badArgs(`"${key}" must be <= ${opts.max}`);
  return n;
}

export function bool(args: ToolArgs, key: string, opts: { required?: boolean } = {}): boolean | undefined {
  let v = args[key];
  if (v === undefined || v === null) {
    if (opts.required) badArgs(`"${key}" is required`);
    return undefined;
  }
  if (v === "true") v = true;
  if (v === "false") v = false;
  if (typeof v !== "boolean") badArgs(`"${key}" must be true or false`);
  return v;
}

export function oneOf<T extends string>(args: ToolArgs, key: string, allowed: readonly T[], opts: { required?: boolean } = {}): T | undefined {
  const v = str(args, key, { required: opts.required });
  if (v === undefined) return undefined;
  const hit = allowed.find((a) => a === v.toLowerCase());
  if (!hit) badArgs(`"${key}" must be one of ${allowed.join(", ")}`);
  return hit;
}

/** Compact JSON for the model, cut to MAX_RESULT (arrays lose their tail first). */
export function json(value: unknown): string {
  let out = JSON.stringify(value);
  if (out.length <= MAX_RESULT) return out;
  if (Array.isArray(value)) {
    let items = value.slice();
    while (items.length > 1 && out.length > MAX_RESULT - 40) {
      items = items.slice(0, Math.max(1, Math.floor(items.length * 0.8)));
      out = JSON.stringify({ items, truncated: value.length - items.length });
    }
    if (out.length <= MAX_RESULT) return out;
  }
  return cap(out);
}

export function cap(text: string): string {
  return text.length <= MAX_RESULT ? text : `${text.slice(0, MAX_RESULT - 13)}… [truncated]`;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
