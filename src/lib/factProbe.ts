/**
 * Does the server itself hold the facts we ask for? Plain searches, no model, so it costs nothing (30 Dec 2026).
 *
 * That night four AWS and Google questions were marked low because our test driver searched badly; one plain search each
 * found every fact. So the facts are looked for before a test is paid for, and again for any fact an answer lacks before
 * Reppo is. "Found" proves the server holds the fact. "Not found" proves nothing: the server may have it under other
 * words. So this never changes a score; it tells the person reading the answers whose fault a gap may be.
 */
import { connectMcp, isSafeTool, listTools, resultText, withinRateLimit } from "./mcpClient";
import { listedFacts, missingFacts } from "./missingFacts";
import { MAX_PARTS, partSearches, searchCalls, shortSearches } from "./partSearch";
import type { AgentConfig } from "./types";

type Task = AgentConfig["tasks"][number];
export interface FactCheck {
  held: string[];
  notFound: string[];
}

const PROBE_MINUTES = 3;
/** Before a test: at most this many calls, and none after the server first says to slow down, so the test itself isn't held up. */
const LIGHT_CALLS = 20;
/** Names of a question looked up on their own first. */
const MAX_SHORT_PROBES = 4;
/** A search too long for the server says nothing about the next one. */
const TIMED_OUT = /\btimed? ?out\b|\btime limit\b/i;

/** Looks for the checked facts of each question on the live server. Questions without checked facts are left out. */
export async function probeFacts(agent: Pick<AgentConfig, "id" | "endpoint">, tasks: Pick<Task, "id" | "prompt" | "criteria">[], { light = false, minutes = PROBE_MINUTES } = {}): Promise<Map<string, FactCheck>> {
  const out = new Map<string, FactCheck>();
  const asked = tasks.filter((t) => listedFacts(t.criteria).length);
  if (!asked.length || !agent.endpoint) return out;
  const url = agent.endpoint;
  const conn = await connectMcp(url, AbortSignal.timeout(minutes * 60_000));
  const until = Date.now() + minutes * 60_000;
  const dead = new Set<string>();
  let calls = 0;
  const limits = light ? { sleep: async (ms: number) => { if (ms > 0) throw new Error("The server asked us to slow down"); } } : undefined;
  try {
    const tools = (await listTools(conn)).filter(isSafeTool);
    if (!searchCalls(tools, "x").length) return out;
    let over = false;
    for (const t of asked) {
      if (over) break;
      let seen = "";
      // A fact the question itself spells out would be "found" in any reply that repeats the question.
      const said = missingFacts(t.criteria, `Tool \`probe\`:\n${t.prompt}`);
      const facts = listedFacts(t.criteria).filter((f) => said.includes(f));
      const gone = () => missingFacts(t.criteria, `Tool \`probe\`:\n${seen}`);
      let made = 0;
      for (const words of [...shortSearches(t.prompt).slice(0, MAX_SHORT_PROBES), ...partSearches(t.prompt)]) {
        for (const c of searchCalls(tools, words)) {
          if (dead.has(c.tool) || over || made >= MAX_PARTS + MAX_SHORT_PROBES || !facts.some((f) => gone().includes(f))) continue;
          made++;
          calls++;
          // Out of time or cut off: keep what is known, and say nothing about the rest.
          const r = await withinRateLimit(url, async () => resultText(await conn.request("tools/call", { name: c.tool, arguments: c.arguments }), (text) => text), limits).catch(() => null);
          over = !r || Date.now() > until || (light && calls >= LIGHT_CALLS);
          if (!r || (r.isError && !TIMED_OUT.test(r.text))) dead.add(c.tool);
          else if (r.isError) continue;
          else seen += `\n${r.text}`;
        }
      }
      // Never got to ask: say nothing about it.
      if (!seen) continue;
      // Only required inputs are ever sent (searchCalls), so no filter can hide a fact from this.
      const missing = gone();
      out.set(t.id, { held: facts.filter((f) => !missing.includes(f)), notFound: over ? [] : facts.filter((f) => missing.includes(f)) });
    }
  } finally {
    await conn.close();
  }
  return out;
}

/** Facts an answer lacks that the server gave to a plain search: likely our tester's fault, not the server's. */
export function ourGaps(criteria: string, output: string, check?: FactCheck): string[] {
  return check ? missingFacts(criteria, output).filter((f) => check.held.includes(f)) : [];
}
