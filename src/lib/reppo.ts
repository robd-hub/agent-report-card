import type { ReppoResult } from "./types";
import { scoringRules } from "./grade";
import { checkedFacts, judgeView } from "./judgeView";
import { missingNote } from "./missingFacts";

/**
 * Client for the Reppo Evaluation API (https://eval.reppo.xyz/api/v1).
 *
 * Format from Reppo's agent guide (https://eval.reppo.xyz/agents.md, checked 2026-11-09):
 *   POST /agents/evals       { taskType: "response", input } -> 201 { id, status: "QUEUED" }
 *   GET  /agents/evals/{id}  -> { status: QUEUED | PROCESSING | COMPLETED | FAILED, result }
 * A panel of independent evaluators scores each answer, usually within 30-90
 * seconds. Each text evaluation costs 440 credits, charged only on COMPLETED.
 *
 * Nothing here invents a score: without REPPO_API_KEY every task stays
 * "unconfigured" and the grade stays provisional.
 */
const DEFAULT_URL = "https://eval.reppo.xyz/api/v1";

function baseUrl(): string {
  return (process.env.REPPO_API_URL || DEFAULT_URL).replace(/\/$/, "");
}

export function reppoConfigured(): boolean {
  return Boolean(process.env.REPPO_API_KEY);
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${process.env.REPPO_API_KEY}`, "Content-Type": "application/json" };
}

/**
 * busy: Reppo has too many of ours in flight. again: it didn't take the answer this time (a timeout, 429 or 5xx), nothing
 * was charged. refused: no credit or a bad key, so no other answer will be taken either.
 */
export type SubmitOutcome = ReppoResult | { status: "busy" } | { status: "again"; message: string } | { status: "refused"; message: string };

const TIMEOUT_MS = 60_000;
/** Credits one text evaluation costs. */
export const REPPO_CREDITS_EACH = 440;

export async function submitEvaluation(input: { prompt: string; criteria: string; output: string }): Promise<SubmitOutcome> {
  if (!reppoConfigured()) return { status: "unconfigured" };
  try {
    const text =
      `User prompt: ${input.prompt}\n\n` +
      `What a good answer looks like: ${input.criteria}\n\n` +
      `${scoringRules()}\n\n` +
      `AI response: ${judgeView(input.output, undefined, checkedFacts(input.criteria)) || "(empty answer)"}${missingNote(input.criteria, input.output)}`;
    const res = await fetch(`${baseUrl()}/agents/evals`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ taskType: "response", input: text.slice(0, 50_000) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 409) return { status: "busy" };
    if (res.status === 402) return { status: "refused", message: "Reppo is out of credit (402). Top up at eval.reppo.xyz." };
    if (res.status === 401 || res.status === 403) return { status: "refused", message: `Reppo refused our key (${res.status}).` };
    if (res.status === 429 || res.status >= 500) return { status: "again", message: `Reppo returned ${res.status}` };
    if (!res.ok) return { status: "error", message: `Reppo returned ${res.status}: ${await res.text()}` };
    const body = (await res.json()) as { id?: string };
    const evalId = body.id;
    if (!evalId) return { status: "error", message: `Reppo gave no evalId: ${JSON.stringify(body)}` };
    return { status: "pending", evalId };
  } catch (e) {
    return { status: "again", message: `Reppo could not be reached: ${(e as Error).message}` };
  }
}

interface ReppoEval {
  status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";
  result: {
    score?: number;
    decision?: string;
    confidence?: string;
    route?: string;
    reason?: string;
    rubric_scores?: Record<string, number>;
  } | null;
  error?: unknown;
}

export async function fetchEvaluation(evalId: string): Promise<ReppoResult> {
  if (!reppoConfigured()) return { status: "unconfigured" };
  try {
    const res = await fetch(`${baseUrl()}/agents/evals/${evalId}`, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    // The score is still there: calling this an error would send the answer again and pay twice.
    if (!res.ok && res.status !== 404) return { status: "pending", evalId };
    if (!res.ok) return { status: "error", message: `Reppo returned ${res.status}: ${await res.text()}` };
    const body = (await res.json()) as ReppoEval;
    if (body.status === "FAILED") return { status: "error", message: `Reppo evaluation failed: ${JSON.stringify(body.error ?? "no reason given")}` };
    if (body.status !== "COMPLETED" || !body.result) return { status: "pending", evalId };
    const r = body.result;
    if (typeof r.score !== "number" || !Number.isFinite(r.score)) {
      return { status: "error", message: "Reppo completed but gave no overall score" };
    }
    const rubric = Object.entries(r.rubric_scores ?? {}).map(([k, v]) => `${k} ${v}/100`).join(", ");
    return {
      status: "done",
      evalId,
      score: Math.max(0, Math.min(100, Math.round(r.score))),
      decision: r.decision,
      confidence: r.confidence,
      critiques: [r.reason, rubric && `Scores by area: ${rubric}.`].filter((x): x is string => Boolean(x)),
    };
  } catch (e) {
    return { status: "pending", evalId };
  }
}

/**
 * Credits left on our account, from Reppo's MCP tool get_credit_balance (its API has no such address; agents.md, checked
 * 29 Dec 2026). Free. `refused` when Reppo won't take our key; null when the balance can't be read, which never stops a run.
 */
export async function reppoBalance(): Promise<number | null | "refused"> {
  const url = new URL("/api/mcp", baseUrl()).href;
  let session: string | null = null;
  const send = async (body: unknown): Promise<Response> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { ...headers(), Accept: "application/json, text/event-stream", ...(session ? { "Mcp-Session-Id": session } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    return res;
  };
  try {
    const hello = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent-report-card", version: "1.0" } } });
    if (hello.status === 401 || hello.status === 403) return "refused";
    if (!hello.ok) return null;
    await hello.text();
    await (await send({ jsonrpc: "2.0", method: "notifications/initialized" })).text();
    const res = await send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_credit_balance", arguments: {} } });
    if (res.status === 401 || res.status === 403) return "refused";
    return res.ok ? readBalance(await res.text()) : null;
  } catch {
    return null;
  }
}

/** The number of credits in the tool's reply, plain JSON or an event stream. Null unless it is plainly labelled. */
export function readBalance(raw: string): number | null {
  try {
    const line = raw.split("\n").filter((l) => l.startsWith("data:")).at(-1)?.slice(5) ?? raw;
    const result = (JSON.parse(line) as { result?: { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] } }).result;
    if (!result || result.isError) return null;
    const text = [JSON.stringify(result.structuredContent ?? ""), ...(result.content ?? []).map((c) => c.text ?? "")].join("\n");
    const m = text.match(/(?:balance|credits?)[a-z_ ]*["']?\s*(?:is|are|:|=)?\s*["']?(\d[\d,]*(?:\.\d+)?)/i) ?? text.match(/(\d[\d,]*(?:\.\d+)?)\s*credits?\b/i);
    return m ? Number(m[1].replace(/,/g, "")) : null;
  } catch {
    return null;
  }
}
