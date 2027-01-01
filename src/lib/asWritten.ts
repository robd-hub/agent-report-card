/**
 * A question about something made up has to reach the server as it is written. On 1 Jan 2027 our driver was asked for
 * Svelte's "$statx", took it for a typing slip and opened the real "$state" page. The server was never asked, so it
 * couldn't say "not found", and one judge gave it 0.
 */
import type { ToolCall } from "./mcpClient";

const plain = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The made-up name: the first thing the question puts in quotes. Null when it quotes nothing. */
export function madeUpName(prompt: string): string | null {
  const m = prompt.match(/"([^"\n]{3,120})"|“([^”\n]{3,120})”|(?<![\p{L}\d])'([^'\n]{3,120})'(?![\p{L}\d])|`([^`\n]{3,120})`/u);
  return m ? (m[1] ?? m[2] ?? m[3] ?? m[4]).trim() : null;
}

/** How many letters must change to turn one word into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Whether a word looks like the made-up name put right: a letter or two away, or the same with an end added or left off. */
function looksCorrected(word: string, name: string): boolean {
  const [a, b] = [plain(word), plain(name)];
  if (a === b || Math.min(a.length, b.length) < 4) return false;
  return a.startsWith(b) || b.startsWith(a) || distance(a, b) <= (b.length >= 6 ? 2 : 1);
}

const mapText = (v: unknown, f: (s: string) => string): unknown =>
  typeof v === "string" ? f(v) : Array.isArray(v) ? v.map((x) => mapText(x, f)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapText(x, f)])) : v;

/** Whether a call asks for the made-up name as it is written. */
export const asksFor = (c: ToolCall, name: string): boolean => {
  let found = false;
  mapText(c.arguments, (s) => ((found ||= plain(s).includes(plain(name))), s));
  return found;
};

/** The call with a corrected spelling turned back into the made-up name. Words the question itself uses are left alone. */
export function asWritten(c: ToolCall, name: string, prompt: string): ToolCall {
  if (/\s/.test(name)) return c;
  const own = new Set(plain(prompt).split(/[\s"'“”`,.?!()]+/));
  const back = (s: string) => s.replace(/[^\s/"'“”`,?!()]+/g, (w) => (!own.has(plain(w)) && looksCorrected(w, name) ? name : w));
  return { tool: c.tool, arguments: mapText(c.arguments, back) as Record<string, unknown> };
}
