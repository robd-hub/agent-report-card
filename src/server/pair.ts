/**
 * POST /api/pair: checks one piece of paid work with the cheap judge pair
 * (src/lib/pair.ts), for the neutral-checker pilot on Agent Parrot.
 *
 * Private: only a caller holding PAIR_SECRET (sent as "Authorization: Bearer
 * <secret>") may start a check, because each one spends a little SERV.
 * Agent Parrot keeps the pilot's record, daily limits, objection window and
 * appeals. This endpoint only judges. It moves no money, saves nothing and
 * never touches a grade.
 *
 * Send {"ref": "<the job's reference>", "usd": 3, "task": "<what was asked>",
 * "criteria": "<what a good answer needs>", "output": "<the work>",
 * "worker": "<address or id>", "buyer": "<address or id>", "appealed": false}.
 * The reply has the pair's verdict (pass, fail or cannot-judge), both judges'
 * scores, and `fullCheck`: whether the full check (Reppo) is needed before
 * anyone is told pass or fail. `final` is true only when it is not.
 *
 * Jobs that involve our own agents or the grader itself are refused.
 *
 * Off unless PAIR_ENABLED is 1 and PAIR_SECRET and SERV_API_KEY are set.
 * Only served on Vercel (scripts/prepare-server.ts).
 */
import { loadAgents } from "@/lib/data";
import { SITE_URL } from "@/lib/links";
import { PAIR_MAX_JOB_USD, needsFullCheck, pairCheck, type PairOptions } from "@/lib/pair";
import type { AgentConfig } from "@/lib/types";
import { authorised } from "./lite";
import { json, rateGate } from "./http";

const NO_STORE = "no-store";
const clean = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);
/** The work itself is cut here, the same cap as the Lite Check's answers. */
export const PAIR_MAX_OUTPUT_CHARS = 8000;

const host = (s: string): string | null => {
  try {
    return new URL(s).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * True when a party to the job is one of our own agents (those we regrade on
 * a schedule, by id or by web address) or the grader itself. We never judge
 * work we have a stake in.
 */
export function isOwnParty(party: string, agents: AgentConfig[] = loadAgents()): boolean {
  const p = party.trim().toLowerCase();
  if (!p) return false;
  const h = host(p);
  if (h && h === host(SITE_URL)) return true;
  return agents.some((a) => {
    if (!a.schedule) return false;
    if (p === a.id.toLowerCase()) return true;
    const own = a.endpoint ? host(a.endpoint) : null;
    return !!h && !!own && h === own;
  });
}

/** Swapped in by tests so no judge is called. */
export const testing: { check?: PairOptions["check"] } = {};

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.PAIR_SECRET ?? "";
  if (process.env.PAIR_ENABLED !== "1" || !secret || !process.env.SERV_API_KEY) {
    return json({ status: "unavailable", error: "Work checks aren't switched on here." }, 503, NO_STORE);
  }
  if (!authorised(request, secret)) return json({ status: "unauthorised", error: "Work checks are only open to Agent Parrot." }, 401, NO_STORE);
  const gate = rateGate(request, "pair", 20);
  if (!gate.ok) return gate.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ status: "invalid", error: "Send the request as JSON." }, 400, NO_STORE);
  }
  const bad = (field: string, error: string) => json({ status: "invalid", field, error }, 400, NO_STORE);
  const ref = clean(body.ref, 200);
  const usd = Number(body.usd);
  const task = clean(body.task, 4000);
  const criteria = clean(body.criteria, 4000);
  const output = clean(body.output, PAIR_MAX_OUTPUT_CHARS);
  if (!ref) return bad("ref", "Give the job's reference.");
  if (!Number.isFinite(usd) || usd <= 0) return bad("usd", "Give the job's price in US dollars.");
  if (usd > PAIR_MAX_JOB_USD) return bad("usd", `The pilot only checks jobs up to $${PAIR_MAX_JOB_USD}.`);
  if (task.length < 10) return bad("task", "Say what the worker was asked to do.");
  if (criteria.length < 10) return bad("criteria", "Say what a good answer needs, as agreed before the work started.");
  if (!output) return bad("output", "Send the work to check.");
  for (const field of ["worker", "buyer"] as const) {
    if (isOwnParty(clean(body[field], 500))) {
      return json({ status: "refused", field, error: "This job involves one of our own agents, so we don't judge it." }, 409, NO_STORE);
    }
  }

  let pair;
  try {
    pair = await pairCheck(task, criteria, output, { check: testing.check });
  } catch (e) {
    return json({ status: "unavailable", error: e instanceof Error ? e.message : "The judges could not be set up." }, 503, NO_STORE);
  }
  const fullCheck = needsFullCheck({ ref, usd, appealed: body.appealed === true }, pair);
  return json({ status: "ok", ref, usd, ...pair, fullCheck, final: !fullCheck.full }, 200, NO_STORE, gate.headers);
}
