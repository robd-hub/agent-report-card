/**
 * A question split into one plain search per part, with no model (30 Dec 2026). The test driver was told to look up a
 * missing part on its own and still searched for all of them at once, or gave up, so a server lost marks for facts it has.
 */
import type { McpTool } from "./mcpClient";

export const MAX_PARTS = 6;

/** Words that only say how to look, not what for. */
const FILLER = /\b(in|on|the|a|an|and|of|for|to|is|it|its|that|can|be|which|how|many|much|find|from|by|with|one|two|three|four|was|were|also|whether|documentation|docs|guide|page|official)\b/gi;
/** "One" in a name, such as S3 Express One Zone, is not a number word. */
const tidy = (s: string) => s.replace(FILLER, (w) => (w === "One" ? w : " ")).replace(/[()"“”?:;,]+/g, " ").replace(/\s+/g, " ").trim();

/** Names in the question: capitalised words and codes such as x1e.32xlarge or allowed_domains. */
function names(prompt: string): string[] {
  const seen = prompt.match(/(?<![\p{L}\d])(?:\p{Lu}[\p{L}\d/.-]*|\p{L}+(?:[\d_]|\.(?=[\p{L}\d]))[\p{L}\d_.]*)/gu) ?? [];
  return [...new Set(seen.map((w) => w.replace(/[.'-]+$/, "")).filter((w) => w.length > 1 && !/^(In|On|The|Find|From|Two|Three|How|What|When|Which|Look|Its?|GiB|MiB|KiB|Regions?)$/.test(w)))];
}

/**
 * Searches for a question, best first: each part of it with the names it hangs on, then the whole. Made from the question
 * alone, never from the right answer, so a server that repeats our words back can't pass.
 */
export function partSearches(prompt: string): string[] {
  const body = prompt.replace(/\s+/g, " ").trim();
  const subject = names(body.split(/[,:]/)[0]).slice(0, 4);
  const parts = body.split(/,\s*(?:and\s+)?|:\s+|;\s+|\s+and\s+(?=the\b|how\b|its\b|for\b|of\b)/i).map(tidy).filter((p) => p.split(" ").length > 1);
  const out = parts.map((p) => {
    const own = names(p);
    // A part that names its own subject ("Cloud Firestore document name") must not drag the other one along.
    return own.length >= 2 ? p : [...subject.filter((s) => !p.toLowerCase().includes(s.toLowerCase())), p].join(" ");
  });
  return [...new Set([...out, tidy(body)])].slice(0, MAX_PARTS);
}

/** Calls one search on every tool that can take it: a search tool whose only required inputs are the words to look for. */
export function searchCalls(tools: McpTool[], words: string): { tool: string; arguments: Record<string, unknown> }[] {
  return tools.flatMap((t) => {
    if (!/search|find|lookup|query/i.test(t.name)) return [];
    const props = t.inputSchema?.properties ?? {};
    const needed = (t.inputSchema?.required ?? []).filter((r) => typeof r === "string");
    const args: Record<string, unknown> = {};
    for (const k of needed.length ? needed : Object.keys(props).filter((p) => /quer|search|phrase|^q$/i.test(p)).slice(0, 1)) {
      const type = props[k]?.type;
      if (!/quer|search|phrase|text|objective|question|^q$/i.test(k)) return [];
      if (type === "array") args[k] = [words];
      else if (type === undefined || type === "string") args[k] = words;
      else return [];
    }
    return Object.keys(args).length ? [{ tool: t.name, arguments: args }] : [];
  });
}

/** The parts of a question, the one the results so far say least about first. */
export function openParts(prompt: string, seen: string): string[] {
  const text = seen.toLowerCase();
  const unseen = (p: string) => p.toLowerCase().split(" ").filter((w) => w.length > 2 && !text.includes(w)).length;
  const parts = partSearches(prompt);
  // The whole question at once is what the driver has already tried.
  return (parts.length > 1 ? parts.slice(0, -1) : parts).map((p, i) => ({ p, i, n: unseen(p) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.p);
}

const wordsOf = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).filter((w) => w.length > 1));

/** The call that opens a page on a tool made for that, or null: it must need no more than an address. */
function openCall(t: McpTool, url: string): { tool: string; arguments: Record<string, unknown> } | null {
  if (!/read|fetch|open|scrape|page|doc|content/i.test(t.name) || /search|crawl|map/i.test(t.name)) return null;
  const props = (t.inputSchema?.properties ?? {}) as Record<string, { type?: unknown; items?: { properties?: Record<string, unknown> } }>;
  const needed = (t.inputSchema?.required ?? []).filter((r) => typeof r === "string");
  if (needed.length > 1) return null;
  for (const key of needed.length ? needed : Object.keys(props)) {
    const p = props[key];
    // A list of { url } objects, as AWS's reading tool takes them.
    if (p?.type === "array" && p.items?.properties?.url) return { tool: t.name, arguments: { [key]: [{ url }] } };
    if (/^(url|urls|uri)$/i.test(key)) return { tool: t.name, arguments: { [key]: p?.type === "array" ? [url] : url } };
  }
  return null;
}

/**
 * Opens the page a search turned up that fits the question best. AWS's search listed its launch announcement and our tester
 * never opened it, so the four launch Regions were marked missing (30 Dec 2026). Only addresses the server itself returned
 * are used, chosen by the question's words alone. Null when no page shares at least three of them.
 */
export function bestPage(tools: McpTool[], prompt: string, calls: { arguments: unknown; text: string }[]): { tool: string; arguments: Record<string, unknown> } | null {
  const asked = wordsOf(tidy(prompt));
  const opened = calls.map((c) => JSON.stringify(c.arguments)).join("\n");
  const found = [...new Set(calls.flatMap((c) => c.text.match(/https:\/\/[^\s"'<>\\)\]|`]+/g) ?? []).map((u) => u.replace(/[.,;:]+$/, "").replace(/#.*$/, "")))];
  const scored = found
    .filter((u) => !opened.includes(u) && URL.canParse(u))
    .map((u, i) => {
      const words = wordsOf(new URL(u).pathname);
      const shared = [...words].filter((w) => asked.has(w)).length;
      // Of two that share as many, the one with the fewest words the question doesn't hold.
      return { u, i, shared, extra: words.size - shared };
    })
    .filter((x) => x.shared >= 3)
    .sort((a, b) => b.shared - a.shared || a.extra - b.extra || a.i - b.i);
  for (const { u } of scored.slice(0, 1)) for (const t of tools) {
    const c = openCall(t, u);
    if (c) return c;
  }
  return null;
}
