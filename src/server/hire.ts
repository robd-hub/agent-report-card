/**
 * POST /api/hire: buys one job from one graded agent, for the front-door pilot
 * (Agent Parrot's jobs.designimp.com research briefs, plan of 21 Dec 2026).
 *
 * The front door picks the agent from public grades, takes the buyer's flat fee by
 * card and checks the delivery with the cheap judge pair (/api/pair). This endpoint
 * only does the hire in between: it pays the agent from our own buyer wallet, the same
 * way a grade hires it (src/lib/x402Hire.ts, src/lib/nearHire.ts, src/lib/mcpClient.ts),
 * and returns what the agent delivered. We are the buyer of record; we never pass a
 * buyer's money to an agent.
 *
 * Private: only a caller holding HIRE_SECRET (sent as "Authorization: Bearer <secret>")
 * may hire, because each call can spend money. Off unless HIRE_ENABLED is 1.
 *
 * Send {"ref": "<job reference>", "agentId": "<graded agent id>", "prompt": "<the job>",
 * "maxUsd": 2}. Only agents in data/agents.json on a market we can buy from here
 * (HIRE_ADAPTERS) are hired, never our own agents (those with a "schedule") or the
 * baseline, and never for more than `maxUsd` or HIRE_MAX_JOB_USD. Each call has its own
 * spend cap, so one job can't pay past it. Virtuals ACP is left out: its escrow flow
 * runs longer than one request.
 *
 * Writer step (Rob, 22 Dec 2026: "add the writer step"): an MCP server hands back raw tool output (search hits,
 * page text), never a written piece. With "writeUp": true, an MCP hire then has SERV write the piece the prompt asks
 * for from that output alone (WRITER_RULES: only facts and https links found in it), and replies with the written
 * piece as `output`, the tool output as `sources`, and `writtenBy` (the model). The front door labels such work as
 * written by Polly from the server's results. One SERV call, about a cent. Other markets ignore it.
 *
 * Reply: {"status": "ok", "output", "paidUsd", "ms"} or {"status": "failed", "error",
 * "paidUsd"}. `paidUsd` counts a payment from the moment it was signed, so a failure
 * after payment still shows what may have been spent. Saves nothing, never touches a
 * grade. Never put Agent Parrot in the prompt: NEAR's terms (9.2(k)) forbid naming it.
 *
 * Only served on Vercel (scripts/prepare-server.ts).
 */
import { loadAgents } from "@/lib/data";
import { SpendLedger } from "@/lib/paidAgents";
import type { AgentConfig } from "@/lib/types";
import { authorised } from "./lite";
import { json, rateGate } from "./http";

const NO_STORE = "no-store";
/** Markets this endpoint can buy from in one request. */
export const HIRE_ADAPTERS: AgentConfig["adapter"][] = ["x402", "near-a2a", "mcp"];
/** Most one hire may pay, whatever the caller asks (the pilot's $2 agent cap). */
export const HIRE_MAX_JOB_USD = Number(process.env.HIRE_MAX_JOB_USD || 2);
/** How long we wait for a NEAR agent's answer inside one request. */
export const HIRE_NEAR_WAIT_MS = 4 * 60_000;
/** The delivery is cut here before it goes back. */
export const HIRE_MAX_OUTPUT_CHARS = 20_000;
const BASELINE = "serv-baseline";

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);

/** The listed price of one job from this agent, or null when it has none we can read. */
export function listedPrice(agent: AgentConfig): number | null {
  if (agent.adapter === "mcp") return 0;
  const p = agent.adapter === "x402" ? Number(agent.x402Call?.priceUsd) : agent.adapter === "near-a2a" ? Number(agent.nearPriceUsd) : NaN;
  return Number.isFinite(p) && p >= 0 ? p : null;
}

/** Why this agent can't be hired here for `maxUsd`, or null when it can. */
export function hireProblem(agent: AgentConfig | undefined, maxUsd: number): string | null {
  if (!agent) return "No graded agent has that id.";
  if (agent.schedule || agent.id === BASELINE) return "That is one of our own agents, so the front door never hires it.";
  if (!HIRE_ADAPTERS.includes(agent.adapter)) return `Agents on ${agent.adapter} can't be hired here.`;
  const price = listedPrice(agent);
  if (price === null) return "The agent has no listed price we can read.";
  if (price > maxUsd + 1e-9) return `The agent lists $${price}, over the $${maxUsd} cap for this job.`;
  return null;
}

/** Swapped in by tests so nothing is paid. */
export const testing: {
  hire?: (agent: AgentConfig, prompt: string, spend: SpendLedger) => Promise<string>;
  write?: (system: string, user: string) => Promise<string>;
} = {};

/** The source material the writer sees, cut to keep the SERV call near a cent. */
export const WRITER_SOURCE_CHARS = 12_000;
/** What the writer is told: the job's own rules still apply, and nothing comes from outside the material. */
export const WRITER_RULES = [
  "You write the piece the job asks for, using only the source material below, which a research tool returned.",
  "Follow the job's own length, format and citation rules.",
  "Use only facts, figures and quotes that appear in the material. Cite only https links that appear in the material, exactly as written.",
  "Where the material doesn't cover part of the question, say plainly that the evidence is thin there. Never fill a gap from memory.",
  "Write the piece only: no notes about the tool or these rules.",
].join(" ");

/** Turns an MCP server's raw output into the piece the job asks for. */
export async function writeUp(prompt: string, material: string): Promise<{ output: string; model: string }> {
  const model = process.env.SERV_MODEL || "gpt-5.4-mini";
  const user = `The job:\n${prompt}\n\nSource material:\n${material.slice(0, WRITER_SOURCE_CHARS)}`;
  if (testing.write) return { output: await testing.write(WRITER_RULES, user), model };
  const { servChat } = await import("@/lib/serv");
  return { output: await servChat(WRITER_RULES, user, model, { maxTokens: 4000 }), model };
}

async function hire(agent: AgentConfig, prompt: string, spend: SpendLedger): Promise<string> {
  if (testing.hire) return testing.hire(agent, prompt, spend);
  if (agent.adapter === "x402") {
    const { hireX402ForAnswer } = await import("@/lib/x402Hire");
    return hireX402ForAnswer(String(agent.endpoint), agent.x402Call!, prompt, spend);
  }
  if (agent.adapter === "near-a2a") {
    const { hireNearForAnswer } = await import("@/lib/nearHire");
    return hireNearForAnswer(String(agent.nearHandle), prompt, Number(agent.nearPriceUsd), spend, HIRE_NEAR_WAIT_MS);
  }
  const { runAgent } = await import("@/lib/adapters");
  return (await runAgent(agent, prompt)).answer;
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.HIRE_SECRET ?? "";
  if (process.env.HIRE_ENABLED !== "1" || secret.length < 16) {
    return json({ status: "unavailable", error: "Hiring isn't switched on here." }, 503, NO_STORE);
  }
  if (!authorised(request, secret)) return json({ status: "unauthorised", error: "Hiring is only open to the front door." }, 401, NO_STORE);
  const gate = rateGate(request, "hire", 10);
  if (!gate.ok) return gate.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ status: "invalid", error: "Send the request as JSON." }, 400, NO_STORE);
  }
  const bad = (field: string, error: string) => json({ status: "invalid", field, error }, 400, NO_STORE);
  const ref = clean(body.ref, 200);
  const prompt = clean(body.prompt, 6000);
  const asked = Number(body.maxUsd);
  if (!ref) return bad("ref", "Give the job's reference.");
  if (prompt.length < 20) return bad("prompt", "Say what the agent should do.");
  if (!Number.isFinite(asked) || asked < 0) return bad("maxUsd", "Give the most this job may pay, in US dollars.");
  const maxUsd = Math.min(asked, HIRE_MAX_JOB_USD);
  const agent = loadAgents().find((a) => a.id === clean(body.agentId, 120));
  const problem = hireProblem(agent, maxUsd);
  if (problem) return json({ status: "refused", field: "agentId", error: problem }, 409, NO_STORE);

  // A cap for this one job: one payment, no more than maxUsd.
  const spend = new SpendLedger(maxUsd, maxUsd);
  const started = Date.now();
  try {
    const raw = clean(await hire(agent!, prompt, spend), HIRE_MAX_OUTPUT_CHARS);
    const paidUsd = spend.total(spendKey(agent!));
    if (!raw) return json({ status: "failed", ref, agentId: agent!.id, error: "The agent delivered nothing we could read.", paidUsd }, 200, NO_STORE, gate.headers);
    if (body.writeUp === true && agent!.adapter === "mcp") {
      const written = await writeUp(prompt, raw);
      const output = clean(written.output, HIRE_MAX_OUTPUT_CHARS);
      if (!output) return json({ status: "failed", ref, agentId: agent!.id, error: "The writer step returned nothing.", paidUsd }, 200, NO_STORE, gate.headers);
      return json({ status: "ok", ref, agentId: agent!.id, output, sources: raw.slice(0, 8000), writtenBy: { model: written.model }, paidUsd, ms: Date.now() - started },
        200, NO_STORE, gate.headers);
    }
    return json({ status: "ok", ref, agentId: agent!.id, output: raw, paidUsd, ms: Date.now() - started }, 200, NO_STORE, gate.headers);
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    return json({ status: "failed", ref, agentId: agent!.id, error, paidUsd: spend.total(spendKey(agent!)), ms: Date.now() - started }, 200, NO_STORE, gate.headers);
  }
}

/** The key the hire code counts this agent's spend under. */
function spendKey(agent: AgentConfig): string {
  return agent.adapter === "x402" ? `x402:${agent.endpoint}` : agent.adapter === "near-a2a" ? `near:${agent.nearHandle}` : `mcp:${agent.id}`;
}
