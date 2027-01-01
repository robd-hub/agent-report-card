import { madeUpName } from "./asWritten";
import { prepareMarketplaceAgent, runMarketplaceAgent } from "./openserv";
import type { AgentConfig, TaskResult } from "./types";
import { assertResolvesPublic } from "./netGuard";

export interface AgentReply {
  answer: string;
  meta?: TaskResult["meta"];
  /** The agent's own time, when the adapter can tell it apart from the grader's (MCP). */
  agentMs?: number;
  /** The full size of an MCP server's replies, before any cut. */
  reply?: TaskResult["reply"];
}

/** Send a task to the agent under test and return its answer. */
export async function runAgent(agent: AgentConfig, prompt: string): Promise<AgentReply> {
  switch (agent.adapter) {
    case "openai-compatible":
      return { answer: await runOpenAICompatible(agent, prompt) };
    case "openserv-marketplace":
      return { answer: await runMarketplaceAgent(agent, prompt) };
    case "http-json":
      return runHttpJson(agent, prompt);
    case "virtuals-acp":
      return runVirtualsAcp(agent, prompt);
    case "mcp":
      return runMcp(agent, prompt);
    case "near-a2a":
      return runNear(agent, prompt);
    case "x402":
      return runX402(agent, prompt);
  }
}

/**
 * Facts an agent reports about its own answer, if its JSON reply has them:
 * which model answered ("answeredBy", "model") and what it cost ("costUsd").
 * Only short strings and finite numbers are kept.
 */
export function metaFrom(text: string): TaskResult["meta"] {
  try {
    const b = JSON.parse(text) as Record<string, unknown>;
    if (!b || typeof b !== "object") return undefined;
    const str = (v: unknown) => (typeof v === "string" && v.length <= 80 ? v : undefined);
    const meta = {
      answeredBy: str(b.answeredBy),
      model: str(b.model),
      costUsd: typeof b.costUsd === "number" && Number.isFinite(b.costUsd) && b.costUsd >= 0 ? b.costUsd : undefined,
    };
    return Object.values(meta).some((v) => v !== undefined) ? meta : undefined;
  } catch {
    return undefined;
  }
}

/** One-time setup before an agent's tasks run side by side. */
export async function prepareAgent(agent: AgentConfig): Promise<void> {
  if (agent.adapter === "openserv-marketplace") await prepareMarketplaceAgent(agent);
}

/**
 * An agent on Virtuals ACP: hire it for the task and read its deliverable.
 * Loaded only when needed, so the website build never pulls in the ACP SDK.
 */
async function runVirtualsAcp(agent: AgentConfig, prompt: string): Promise<AgentReply> {
  if (!agent.acpWallet) throw new Error(`Agent ${agent.id} needs a Virtuals wallet address`);
  const { hireForAnswer } = await import("./acp");
  const deliverable = (await hireForAnswer(agent.acpWallet, agent.acpOffering ?? "", prompt)).slice(0, 200_000);
  const answer = answerFrom(deliverable) || deliverable;
  if (!answer.trim()) throw new Error(`Agent ${agent.id} delivered nothing we could read`);
  return { answer, meta: metaFrom(deliverable) };
}

/** An agent on the NEAR AI Agent Market: one paid job per task (src/lib/nearHire.ts). */
async function runNear(agent: AgentConfig, prompt: string): Promise<AgentReply> {
  if (!agent.nearHandle || !(Number(agent.nearPriceUsd) >= 0)) throw new Error(`Agent ${agent.id} needs a NEAR handle and price`);
  const { hireNearForAnswer } = await import("./nearHire");
  const delivered = (await hireNearForAnswer(agent.nearHandle, prompt, Number(agent.nearPriceUsd))).slice(0, 200_000);
  const answer = answerFrom(delivered) || delivered;
  if (!answer.trim()) throw new Error(`Agent ${agent.id} delivered nothing we could read`);
  return { answer, meta: metaFrom(delivered) };
}

/** A paid x402 service from the x402 Bazaar: one paid call per task (src/lib/x402Hire.ts). */
async function runX402(agent: AgentConfig, prompt: string): Promise<AgentReply> {
  if (!agent.endpoint || !agent.x402Call) throw new Error(`Agent ${agent.id} needs an x402 address and call details`);
  const { hireX402ForAnswer } = await import("./x402Hire");
  const answer = await hireX402ForAnswer(agent.endpoint, agent.x402Call, prompt);
  if (!answer.trim()) throw new Error(`Agent ${agent.id} returned no answer we could read`);
  return { answer, meta: metaFrom(answer) };
}

/**
 * An MCP server: call its read-only tools for the task and grade what they
 * return. Loaded only when needed.
 */
async function runMcp(agent: AgentConfig, prompt: string): Promise<AgentReply> {
  const { runMcpTask, taskClock } = await import("./mcpClient");
  const { missingFacts } = await import("./missingFacts");
  const { cutReply } = await import("./judgeView");
  const { lookupsFor } = await import("./runGate");
  const task = agent.tasks.find((t) => t.prompt === prompt);
  const criteria = task?.criteria ?? "";
  const timing = { ms: 0, chars: 0, calls: 0 };
  const clock = taskClock(ENDPOINT_TIMEOUT_MS);
  let answer: string;
  try {
    answer = await runMcpTask(agent, prompt, clock.signal, undefined, timing, { clock }, (answer) => missingFacts(criteria, answer).length, { lookups: lookupsFor(task?.kind), madeUp: task?.kind === "bad-input" ? madeUpName(prompt) : null, fit: (text) => cutReply(prompt, criteria, text) });
  } finally {
    clock.stop();
  }
  if (!answer.trim()) throw new Error(`Agent ${agent.id} returned no answer we could read`);
  return { answer, agentMs: Math.round(timing.ms), ...(timing.calls ? { reply: { chars: timing.chars, calls: timing.calls } } : {}) };
}

/** How long an agent's own server may take to answer one task. */
const ENDPOINT_TIMEOUT_MS = 5 * 60_000;

/**
 * True for a public https address. Grading runs on GitHub's servers, but
 * still refuse local and private network addresses so a request can't point
 * the grader at anything internal.
 */
export function isPublicHttpsUrl(text: string): boolean {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  // A trailing dot ("localhost.", "metadata.google.internal.") names the same host, so drop it before the checks.
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa") || !h.includes(".") && !h.includes(":")) return false;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
    // Also reserved: 192.0.0.0/24, benchmarking 198.18.0.0/15, multicast and above (224+).
    if ((a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224) return false;
  }
  if (h.includes(":")) return false; // IPv6 literals: not worth the risk
  return true;
}

/** Pulls the answer out of a reply: a JSON string field, or the plain text body. */
export function answerFrom(text: string): string {
  try {
    const body = JSON.parse(text) as unknown;
    if (typeof body === "string") return body;
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      for (const k of ["answer", "output", "response", "text", "content", "result", "message", "reply"]) {
        const v = b[k];
        if (typeof v === "string") return v;
        if (v && typeof v === "object" && typeof (v as { content?: unknown }).content === "string") return (v as { content: string }).content;
      }
      const choice = (b.choices as { message?: { content?: unknown } }[] | undefined)?.[0]?.message?.content;
      if (typeof choice === "string") return choice;
    }
    return "";
  } catch {
    return text;
  }
}

/** An agent on its own server: POST {"prompt": "..."} and read the answer from the reply. */
async function runHttpJson(agent: AgentConfig, prompt: string): Promise<AgentReply> {
  if (!agent.endpoint || !isPublicHttpsUrl(agent.endpoint)) throw new Error(`Agent ${agent.id} needs a public https endpoint`);
  await assertResolvesPublic(agent.endpoint);
  const res = await fetch(agent.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/plain" },
    body: JSON.stringify({ prompt, question: prompt, input: prompt }),
    signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS),
    redirect: "error",
  });
  if (!res.ok) throw new Error(`Agent ${agent.id} returned ${res.status}`);
  const text = (await res.text()).slice(0, 200_000);
  const answer = answerFrom(text);
  if (!answer.trim()) throw new Error(`Agent ${agent.id} returned no answer we could read`);
  return { answer, meta: metaFrom(text) };
}

async function runOpenAICompatible(agent: AgentConfig, prompt: string): Promise<string> {
  if (!agent.endpoint || !agent.model) throw new Error(`Agent ${agent.id} needs an endpoint and model`);
  // Only send our SERV key to SERV itself, never to an agent's own server.
  const key = isServEndpoint(agent.endpoint) ? process.env.SERV_API_KEY : undefined;
  if (!key && !isPublicHttpsUrl(agent.endpoint)) throw new Error(`Agent ${agent.id} needs a public https endpoint`);
  if (!key) await assertResolvesPublic(agent.endpoint);
  const res = await fetch(agent.endpoint, {
    signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS),
    redirect: key ? "follow" : "error",
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({
      model: agent.model,
      // The baseline runs on SERV with its description as instructions; an
      // outside agent already has its own, so it only gets the task.
      messages: [...(key ? [{ role: "system", content: agent.description }] : []), { role: "user", content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`Agent ${agent.id} returned ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const answer = body.choices?.[0]?.message?.content ?? "";
  if (!answer.trim()) throw new Error(`Agent ${agent.id} returned no answer`);
  return answer;
}

/** True only for SERV's own API, the one place our SERV key may go. */
export function isServEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && u.hostname === "inference-api.openserv.ai";
  } catch {
    return false;
  }
}
