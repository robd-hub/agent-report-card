/**
 * Has a graded MCP server changed its tools since its test?
 *
 * A grade describes the server as it was on the day of the test. This notes a short print of every tool then, and
 * once a day (scripts/tool-watch.ts, workflow tool-watch.yml) lists the tools again and compares. It only reads
 * tools/list: no tool is called, no model or judge is asked, nothing is spent.
 *
 * Display only: a change never moves a score, a letter or a place, so it needs no rulebook version. Agent Parrot
 * copies data/tool-watch.json through `npm run sync-grades` and offers a retest beside the date.
 *
 * Tool names are kept as hashes, because this repository is public.
 */
import { createHash } from "node:crypto";
import { keyHeadersFor } from "./mcpKeys";
import { connectMcp, listTools, type McpTool } from "./mcpClient";
import type { AgentConfig, GradingRun, ToolPrints } from "./types";

/** How long one server may take to list its tools. */
export const TOOL_READ_TIMEOUT_MS = 20_000;

export interface ToolChange {
  /** When a daily check first saw the tools differ (ISO). */
  since: string;
  added: number;
  removed: number;
  /** Same name, but a different description or inputs. */
  updated: number;
}

export interface WatchedServer {
  /** The test these prints belong to (GradingRun.date). A newer test starts the comparison again. */
  testedAt: string;
  /** "test": printed during the test. "first-reading": the test kept none, so the first check after it is the start. */
  baseline: "test" | "first-reading";
  tools: ToolPrints;
  /** A difference seen once. It counts only when the next check sees exactly the same tools. */
  pending?: { print: string; since: string };
  changed?: ToolChange;
}

export type ToolWatchLog = Record<string, WatchedServer>;

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** JSON with every object's keys in order, so a server that only reorders them hasn't changed. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** One print per tool: its name, description and inputs. Order, titles and extra spaces don't count. */
export function toolPrints(tools: McpTool[]): ToolPrints {
  const entries = tools.map((t) => [hash(t.name), hash(`${(t.description ?? "").replace(/\s+/g, " ").trim()}\n${stable(t.inputSchema ?? {})}`)] as const);
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function compareTools(before: ToolPrints, after: ToolPrints): Omit<ToolChange, "since"> | null {
  const added = Object.keys(after).filter((k) => !(k in before)).length;
  const removed = Object.keys(before).filter((k) => !(k in after)).length;
  const updated = Object.keys(after).filter((k) => k in before && before[k] !== after[k]).length;
  return added || removed || updated ? { added, removed, updated } : null;
}

/** The next state for one server after a reading. Pure, so the rules can be tested. */
export function nextState(prev: WatchedServer | undefined, run: Pick<GradingRun, "date" | "tools">, now: ToolPrints, at: string): WatchedServer {
  const state: WatchedServer = prev?.testedAt === run.date
    ? { ...prev }
    : { testedAt: run.date, baseline: run.tools ? "test" : "first-reading", tools: run.tools ?? now };
  const diff = compareTools(state.tools, now);
  // The same tools as at the test, or back to them: nothing to show.
  if (!diff) {
    delete state.pending;
    delete state.changed;
    return state;
  }
  // A new version is counted once two checks running have seen it, so a half-finished release or a description
  // that differs on every call isn't.
  const print = hash(stable(now));
  if (state.pending?.print === print) {
    state.changed = { since: state.changed?.since ?? state.pending.since, ...diff };
  } else {
    state.pending = { print, since: at };
  }
  return state;
}

/** MCP servers whose tools can be read again. */
export const watchable = (agent: AgentConfig): boolean => agent.adapter === "mcp" && Boolean(agent.endpoint);

/**
 * Lists a server's tools without any maker's key: a test key is for tests, not for daily visits.
 * Throws when the server doesn't answer, needs a sign-in, or lists nothing.
 */
export async function readTools(endpoint: string): Promise<ToolPrints> {
  if (Object.keys(keyHeadersFor(endpoint)).length) throw new Error("this server is tested with its maker's key");
  const conn = await connectMcp(endpoint, AbortSignal.timeout(TOOL_READ_TIMEOUT_MS));
  try {
    const tools = await listTools(conn);
    if (!tools.length) throw new Error("no tools listed");
    return toolPrints(tools);
  } finally {
    await conn.close().catch(() => {});
  }
}

/** The prints to keep with a new test. Undefined when they can't be read: that never stops a grade. */
export async function toolsAtTest(agent: AgentConfig, read = readTools): Promise<ToolPrints | undefined> {
  if (!watchable(agent)) return undefined;
  try {
    return await read(agent.endpoint!);
  } catch (e) {
    console.log(`  Tool list not noted: ${(e as Error).message}`);
    return undefined;
  }
}
