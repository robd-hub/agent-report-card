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

/** Whether these words name a place to look and nothing to look for. */
const onlyWhere = (part: string) => names(part).reduce((left, n) => left.replace(n, " "), part).replace(/['’]s?(?!\p{L})|\b(API|models?|developers?|reference|help|cent(er|re)|site|website)\b/giu, " ").trim() === "";

/**
 * "Find the launch date of each of these: Juice, Psyche, Hera and Europa Clipper" asks one thing about each name, so each
 * name is searched with what is asked. Split at its commas it lost the "launch date", dropped the one-word names and ended
 * as "Hera Europa Clipper", and Firecrawl was held to 70 for a date we never searched for (2 Jan 2027). Empty for any
 * other question.
 */
function listSearches(body: string): string[] {
  const [, asked, list] = body.match(/^([^:]+):\s+([^:?]+?)[.?]?$/) ?? [];
  if (!list) return [];
  const items = list.split(/,\s*(?:and\s+)?|\s+and\s+/).map((i) => i.trim().replace(/^the\s+/i, "")).filter(Boolean);
  if (items.length < 2 || !items.every((i) => /^[\p{Lu}\d]/u.test(i) && i.split(" ").length <= 5)) return [];
  const what = tidy(asked.replace(/\b(each|these|those|following|all|both|five|six)\b/gi, " "));
  return what ? items.map((i) => `${i} ${what}`) : [];
}

/**
 * Searches for a question, best first: each part of it with the names it hangs on, then the whole. Made from the question
 * alone, never from the right answer, so a server that repeats our words back can't pass.
 */
export function partSearches(prompt: string): string[] {
  const body = prompt.replace(/\s+/g, " ").trim();
  const list = listSearches(body);
  if (list.length) return [...new Set([...list.slice(0, MAX_PARTS - 1), tidy(body)])];
  const subject = names(body.split(/[,:]/)[0]).slice(0, 4);
  const parts = body.split(/,\s*(?:and\s+)?|:\s+|;\s+|\s+and\s+(?=the\b|how\b|its\b|for\b|of\b)/i).map(tidy).filter((p) => p.split(" ").length > 1);
  // "In OpenAI's API docs," says where to look. Searched on its own it finds anything at all.
  if (parts.length > 1 && /^(in|on|from|using)\s/i.test(body) && onlyWhere(parts[0])) parts.shift();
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

/** Capitalised words that start a request, not a name. */
const OPENER = /^(what|which|how|when|where|who|give|find|compare|price|look|for|in|on|at|i'?m|i|the|and|a|an|of|to)$/i;
/** A web address says where to look. */
const ADDRESS = /\.(com|net|org|io|app|no|se|dk|fi|de|uk|au|nz)$/i;
export const MAX_SHORT = 12;

/**
 * The names in a question and nothing else, in order: "Kong Sport Balls", "ZERV Hunter Pro 2.0". On 31 Dec 2026 our tester
 * sent a shop search whole sentences and four products at once; it timed out or found nothing, and one short name each
 * found every price. Names of one word are left out: they are mostly shops, countries and services, too wide to look up.
 */
export function shortSearches(prompt: string): string[] {
  const runs: string[][] = [[]];
  for (const raw of prompt.replace(/\s+/g, " ").trim().split(" ")) {
    const word = raw.replace(/^[("“'‘]+/, "").replace(/[)"”?!,;:.]+$/, "").replace(/['’]s$/, "");
    const run = runs[runs.length - 1];
    const joins = /^[+&]$/.test(word) && run.length > 0;
    const named = joins || (/^\p{Lu}/u.test(word) && !(OPENER.test(word) && !run.length)) || (run.length > 0 && /^\p{L}*\d[\p{L}\d./-]*$/u.test(word));
    if (named && !ADDRESS.test(word)) run.push(word);
    else if (run.length) runs.push([]);
    if (/[)?!.,;:]["”]?$/.test(raw) && runs[runs.length - 1].length) runs.push([]);
  }
  const names = [...new Set(runs.map((r) => r.filter((w, i) => !/^[+&]$/.test(w) || (i > 0 && i < r.length - 1)).join(" ")).filter((n) => n.length > 2))];
  return names.filter((n) => n.includes(" ")).slice(0, MAX_PARTS);
}

/** Results asked for when the first few held no answer. */
const MORE = 20;

/** The countries a question speaks of, "Norwegian" or "Norway", among the codes a tool's own list offers. */
function countriesIn(prompt: string, codes: unknown[]): string[] {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const words = prompt.toLowerCase();
  return codes.filter((c): c is string => typeof c === "string" && /^[A-Z]{2}$/.test(c)).filter((c) => {
    const name = names.of(c)?.toLowerCase() ?? c;
    return name !== c.toLowerCase() && name.length > 4 && words.includes(name.slice(0, 4)) && new RegExp(`\\b${name.slice(0, 4)}`).test(words);
  });
}

/**
 * The short searches as calls, each with a filter our driver itself picked from a fixed list, or a country the question
 * names, and once without. Only one value from the server's own list is kept: free text or a set of topics can hide the
 * answer. Last, more results of each: a shop server shows its first five, and a single tube can stand after the boxes.
 */
export function shortCalls(tools: McpTool[], prompt: string, done: { tool: string; arguments: Record<string, unknown> }[]): { tool: string; arguments: Record<string, unknown> }[] {
  const more: { tool: string; arguments: Record<string, unknown> }[] = [];
  const perName = shortSearches(prompt)
    .flatMap((words) => searchCalls(tools, words).slice(0, 1))
    .map((c) => {
      const props = (tools.find((t) => t.name === c.tool)?.inputSchema?.properties ?? {}) as Record<string, { type?: unknown; enum?: unknown; maximum?: unknown }>;
      const picked = done
        .filter((d) => d.tool === c.tool)
        .map((d) => Object.fromEntries(Object.entries(d.arguments).filter(([k, v]) => typeof v === "string" && !(k in c.arguments) && Array.isArray(props[k]?.enum) && (props[k].enum as unknown[]).includes(v))));
      const named = Object.entries(props).flatMap(([k, p]) => (/country|region|market/i.test(k) && Array.isArray(p?.enum) ? countriesIn(prompt, p.enum).map((v) => ({ [k]: v })) : []));
      const filters = [...new Map([...named, ...picked, {}].map((f) => [JSON.stringify(f), f])).values()].slice(0, 4);
      if (props.limit?.type === "integer" && !("limit" in c.arguments)) {
        const limit = Math.min(MORE, typeof props.limit.maximum === "number" ? props.limit.maximum : MORE);
        more.push({ tool: c.tool, arguments: { ...c.arguments, ...filters[0], limit } });
      }
      return filters.map((f) => ({ tool: c.tool, arguments: { ...c.arguments, ...f } }));
    });
  // Every name once, then more results for each, before any name a second time.
  const round = (n: number) => perName.flatMap((calls) => calls.slice(n, n + 1));
  return [...round(0), ...more, ...[1, 2, 3].flatMap(round)];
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

/** Words for matching a page to a question: "GPT-5.1" keeps its version, and "webhooks" and "webhook" are one. */
const matchWords = (s: string) =>
  new Set((s.toLowerCase().match(/[\p{L}\d]+(?:\.\d+)*/gu) ?? []).filter((w) => w.length > 1 || /\d/.test(w)).map((w) => (w.length > 3 && !w.endsWith("ss") ? w.replace(/s$/, "") : w)));

/** The most a listed page's own title and snippet may add, in characters. */
const ABOUT_CHARS = 3_000;

interface ListedPage {
  url: string;
  about: string;
}

/** Every page the replies list, with the words they list it by: a search hit's title and snippet, or a link's text. */
function listedPages(calls: { arguments: unknown; text: string }[]): ListedPage[] {
  const found = new Map<string, string>();
  const note = (raw: string, about: string, base?: string) => {
    if (!URL.canParse(raw, base)) return;
    const u = new URL(raw, base);
    // An API's own address in a code sample is not a page.
    if (u.protocol !== "https:" || u.hostname.startsWith("api.")) return;
    u.hash = "";
    const key = u.toString().replace(/[.,;:]+$/, "");
    if (/\.(png|jpe?g|gif|svg|webp|ico|css|js|mp4|zip)$/i.test(u.pathname)) return;
    found.set(key, `${found.get(key) ?? ""} ${about}`.slice(0, ABOUT_CHARS));
  };
  const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    const url = (v as { url?: unknown }).url;
    if (!Array.isArray(v) && typeof url === "string") note(url, strings(v).filter((s) => !/^https?:/.test(s)).join(" ").replace(/<[^>]*>/g, ""));
    Object.values(v).forEach(walk);
  };
  for (const c of calls) {
    // Where a relative link on an opened page leads.
    const base = JSON.stringify(c.arguments).match(/https:\/\/[^"\\]+/)?.[0];
    try {
      walk(JSON.parse(c.text));
    } catch {
      // Not JSON: the links in the text are all there is.
    }
    for (const m of c.text.matchAll(/\[([^\]\n]{1,200})\]\(([^)\s]+)\)/g)) note(m[2], m[1], base);
    for (const u of c.text.match(/https:\/\/[^\s"'<>\\)\]|`]+/g) ?? []) note(u, "");
  }
  return [...found].map(([url, about]) => ({ url, about }));
}

/**
 * Opens the page the question is about from a list that gives paths and no addresses ("title: use:, ... path: svelte/use").
 * On 1 Jan 2027 our driver read such a list, opened three pages with longer names and stopped. Chosen by the subject
 * before the question's first colon: every word of the path's last part must be in it. Null when none fits.
 */
export function listedPath(tools: McpTool[], prompt: string, calls: { arguments: unknown; text: string; isError?: boolean }[]): { tool: string; arguments: Record<string, unknown> } | null {
  const subject = prompt.match(/^(?:In [^:]*?, )?about ([^?]{2,120}?):\s/i)?.[1];
  if (!subject) return null;
  const asked = matchWords(subject);
  const opened = new Set(calls.flatMap((c) => JSON.stringify(c.arguments).match(/[^"\\\[\],]+/g) ?? []));
  const paths = [...new Set(calls.filter((c) => !c.isError).flatMap((c) => [...c.text.matchAll(/^.*\btitle: .*\bpath: ([\w$@.\/-]+)\s*$/gm)].map((m) => m[1])))];
  const best = paths
    .filter((p) => !opened.has(p))
    .map((p, i) => {
      const words = [...matchWords(p)];
      return { p, i, last: [...matchWords(p.split("/").at(-1)!)], shared: words.filter((w) => asked.has(w)).length, extra: words.filter((w) => !asked.has(w)).length };
    })
    .filter((x) => x.last.length > 0 && x.last.every((w) => asked.has(w)))
    .sort((a, b) => b.shared - a.shared || a.extra - b.extra || a.i - b.i)[0];
  if (!best) return null;
  for (const t of tools) {
    const needed = (t.inputSchema?.required ?? []).filter((r) => typeof r === "string");
    if (needed.length === 1 && /^(section|path|page|slug|topic|doc(ument)?)s?$/i.test(needed[0])) return { tool: t.name, arguments: { [needed[0]]: t.inputSchema?.properties?.[needed[0]]?.type === "array" ? [best.p] : best.p } };
  }
  return null;
}

const plainUrl = (u: string) => u.replace(/#.*$/, "").replace(/\.md$|\/$/, "");

/**
 * Opens the listed page that fits one part of the question best. In the trial of 31 Dec 2026 OpenAI's server listed the
 * page for every fact it was marked down for, and our tester opened none of them. Words that few listed pages share weigh
 * the most, and words in a page's address and names count more. Only addresses the server returned are used.
 */
export function pageForPart(tools: McpTool[], part: string, calls: { arguments: unknown; text: string }[]): { tool: string; arguments: Record<string, unknown> } | null {
  const opened = new Set(calls.flatMap((c) => JSON.stringify(c.arguments).match(/https:\/\/[^"\\]+/g) ?? []).map(plainUrl));
  const pages = listedPages(calls).filter((p) => !opened.has(plainUrl(p.url))).map((p) => ({ ...p, path: matchWords(new URL(p.url).pathname), said: matchWords(p.about) }));
  const asked = [...matchWords(tidy(part.replace(/\blook up\b/gi, " ")))];
  const named = matchWords(names(part).join(" "));
  const numbers = asked.filter((w) => /\d/.test(w));
  // Asked about GPT-5.1, a page addressed gpt-5.2 is the wrong one, however well the rest fits.
  const other = (p: { path: Set<string> }) => numbers.length > 0 && !numbers.some((n) => p.path.has(n)) && [...p.path].some((w) => /^\d+\.\d+$/.test(w));
  // Nothing listed names GPT-5.1 at all: a page that lists everything leads to it.
  const unlisted = numbers.some((n) => /\./.test(n) && !pages.some((p) => p.path.has(n) || p.said.has(n)));
  const index = unlisted ? pages.find((p) => /\/(all|index)(\.\w+)?$/i.test(new URL(p.url).pathname) || /^\s*(all|full|complete) [\w -]{2,30}$/i.test(p.about.trim())) : undefined;
  const weight = new Map(asked.map((w) => [w, Math.log((pages.length + 1) / (pages.filter((p) => p.path.has(w) || p.said.has(w)).length || 1)) * (named.has(w) ? 2 : 1)]));
  const best = index ?? pages
    .filter((p) => !other(p))
    .map((p, i) => ({ url: p.url, i, extra: p.path.size, score: asked.reduce((n, w) => n + weight.get(w)! * (p.path.has(w) ? 3 : p.said.has(w) ? 1 : 0), 0) }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.extra - b.extra || a.i - b.i)[0];
  if (best) for (const t of tools) {
    const c = openCall(t, best.url);
    if (c) return c;
  }
  return null;
}
