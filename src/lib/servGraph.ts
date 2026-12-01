/**
 * The SERV check as a SERV graph (Graph Sharding, beta), so a report can show
 * the judge's working step by step instead of one summary line.
 *
 * The graph is made by hand in console.openserv.ai → Graphs from the
 * description in docs/graphs/serv-judge-graph.md, which gives it an id like
 * `gr_…`. It is called on POST /v1/responses with that id as the model.
 * Off until SERV_JUDGE_GRAPH_ID is set. Any failure (an error, a timeout, a
 * reply we can't read) falls back to the usual one-call check (servCheck), so
 * a flaky beta never costs a grade.
 */
import { servCheck } from "./serv";
import type { JudgeStep, ServCheck } from "./types";

const RESPONSES_URL = "https://inference-api.openserv.ai/v1/responses";

/** Longest a graph run may take before we give up and use the usual check. */
export const GRAPH_TIMEOUT_MS = 90_000;
/** Most steps kept on a report, and the longest note kept for each. */
export const MAX_STEPS = 8;
const MAX_NOTE = 400;

export function judgeGraphId(): string | null {
  const id = process.env.SERV_JUDGE_GRAPH_ID?.trim();
  return id && /^gr_[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/**
 * The judge graph's input. A graph reads its input from the instructions field
 * (text or a JSON object matching its input schema), not from `input`; the
 * field names below are the ones the console gave the graph's input schema.
 */
export function graphInput(prompt: string, criteria: string, output: string): string {
  return JSON.stringify({ task: prompt, goodAnswerDescription: criteria, agentAnswer: output.slice(0, 40_000) });
}

/** The user turn sent with each run. The graph's prompt already holds the scoring rules. */
export const GRAPH_USER_TURN = "Grade this answer.";

/** Usage SERV reported for one graph run (0 when it didn't say). */
export interface GraphUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface GraphCheck extends ServCheck {
  graph: NonNullable<ServCheck["graph"]>;
  usage: GraphUsage;
  ms: number;
}

const clip = (s: string, n = MAX_NOTE) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The reply text from a Responses-format body (output_text, or the message items in output). */
export function responseText(body: Record<string, unknown>): string {
  if (typeof body.output_text === "string" && body.output_text.trim()) return body.output_text;
  const out = Array.isArray(body.output) ? body.output : [];
  const parts: string[] = [];
  for (const item of out as Record<string, unknown>[]) {
    if (item?.type !== "message" || !Array.isArray(item.content)) continue;
    for (const c of item.content as Record<string, unknown>[]) if (typeof c?.text === "string") parts.push(c.text);
  }
  return parts.join("\n");
}

function toStep(raw: unknown): JudgeStep | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.check) || str(r.name) || str(r.title) || str(r.label) || str(r.step) || str(r.id);
  let note = str(r.note) || str(r.finding) || str(r.summary) || str(r.text) || str(r.output) || str(r.result);
  if (!note && Array.isArray(r.summary)) note = (r.summary as unknown[]).map((s) => (typeof s === "string" ? s : str((s as Record<string, unknown>)?.text))).filter(Boolean).join(" ");
  if (!name && !note) return null;
  const v = str(r.verdict).toLowerCase();
  const verdict = v === "pass" || v === "fail" || v === "n/a" ? v : undefined;
  return { name: clip(name || "Step", 80), note: clip(note), ...(verdict ? { verdict } : {}) };
}

/**
 * The step trail SERV returned alongside the answer, if any. The beta's shape
 * isn't documented, so this looks in the likely places and keeps what it can read.
 */
export function graphTrail(body: Record<string, unknown>): JudgeStep[] {
  const g = (body.graph ?? (body.metadata as Record<string, unknown> | undefined)?.graph) as Record<string, unknown> | undefined;
  const lists = [g?.steps, g?.trail, body.steps, body.trace, (body.metadata as Record<string, unknown> | undefined)?.steps];
  for (const l of lists) {
    if (Array.isArray(l)) {
      const steps = l.map(toStep).filter((s): s is JudgeStep => s !== null);
      if (steps.length) return steps.slice(0, MAX_STEPS);
    }
  }
  const out = Array.isArray(body.output) ? (body.output as Record<string, unknown>[]) : [];
  const steps = out.filter((i) => i && i.type !== "message" && i.type !== "reasoning").map(toStep).filter((s): s is JudgeStep => s !== null);
  return steps.slice(0, MAX_STEPS);
}

/** The run id from the body's graph block, else SERV's request id header, else the response id. */
function runIdOf(body: Record<string, unknown>, header: string | null): string | undefined {
  const g = body.graph as Record<string, unknown> | undefined;
  return str(g?.runId) || str(g?.run_id) || str(body.run_id) || header || str(body.id) || undefined;
}

/** Reads the judge's score, summary and checks from the reply text. Throws when there's no score. */
export function parseJudgeReply(text: string): { score: number; summary: string; checks: JudgeStep[] } {
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const p = JSON.parse(match[0]) as Record<string, unknown>;
      const score = typeof p.score === "number" ? p.score : typeof p.score === "string" && p.score.trim() ? Number(p.score) : NaN;
      if (Number.isFinite(score)) {
        const checks = Array.isArray(p.checks) ? p.checks.map(toStep).filter((s): s is JudgeStep => s !== null).slice(0, MAX_STEPS) : [];
        return { score: Math.max(0, Math.min(100, Math.round(score))), summary: str(p.summary), checks };
      }
      // JSON without a usable score (for example "score": null) is not a result.
      throw new Error(`judge graph gave no score: ${clip(str(p.summary) || match[0], 200)}`);
    } catch (e) {
      if ((e as Error).message.startsWith("judge graph gave no score")) throw e;
      // not JSON: fall through to the plain-text form
    }
  }
  const s = text.match(/score\s*[:=]\s*(\d{1,3})/i);
  if (!s) throw new Error(`judge graph reply had no score: ${clip(text, 200)}`);
  const summary = text.match(/summary\s*[:=]\s*(.+)/i)?.[1]?.trim() ?? "";
  return { score: Math.max(0, Math.min(100, Number(s[1]))), summary, checks: [] };
}

/** One run of the judge graph. Throws on any failure; servJudge handles the fallback. */
export async function servGraphCheck(prompt: string, criteria: string, output: string, graphId: string, fetchImpl: typeof fetch = fetch): Promise<GraphCheck> {
  const key = process.env.SERV_API_KEY;
  if (!key) throw new Error("SERV_API_KEY is not set");
  const started = Date.now();
  const res = await fetchImpl(RESPONSES_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: graphId, instructions: graphInput(prompt, criteria, output), input: GRAPH_USER_TURN, stream: false }),
    signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`judge graph returned ${res.status}: ${clip(await res.text(), 200)}`);
  const body = (await res.json()) as Record<string, unknown>;
  // A graph that stops to ask for a tool hasn't finished; this one has no tools.
  if (body.status === "requires_action" || (Array.isArray(body.output) && (body.output as Record<string, unknown>[]).some((i) => i?.type === "function_call"))) {
    throw new Error("judge graph paused for a tool call");
  }
  const parsed = parseJudgeReply(responseText(body));
  const trail = graphTrail(body);
  const usage = body.usage as Record<string, unknown> | undefined;
  return {
    score: parsed.score,
    summary: parsed.summary,
    graph: { graphId, runId: runIdOf(body, res.headers.get("x-openserv-request-id")), steps: trail.length ? trail : parsed.checks },
    usage: { inputTokens: Number(usage?.input_tokens) || 0, outputTokens: Number(usage?.output_tokens) || 0 },
    ms: Date.now() - started,
  };
}

/** "grade" lets the graph's score count; "show" (the default) only adds its working beside the usual check. */
export function judgeGraphMode(): "show" | "grade" {
  return process.env.SERV_JUDGE_GRAPH_MODE?.trim() === "grade" ? "grade" : "show";
}

/**
 * The SERV check used for grading. Without SERV_JUDGE_GRAPH_ID it is the
 * usual one-call check. With it, in "show" mode (the default) the usual check
 * scores the task and the graph runs beside it, adding its steps and its own
 * score for the report page; in "grade" mode the graph's score counts. Either
 * way a failed graph run leaves the usual check's result untouched.
 */
export async function servJudge(prompt: string, criteria: string, output: string, deps: { graphCheck?: typeof servGraphCheck; check?: typeof servCheck } = {}): Promise<ServCheck> {
  const graphId = judgeGraphId();
  const check = deps.check ?? servCheck;
  if (!graphId) return check(prompt, criteria, output);
  const runGraph = (deps.graphCheck ?? servGraphCheck)(prompt, criteria, output, graphId).catch((e: Error) => {
    console.log(`  judge graph failed (${e.message})`);
    return null;
  });
  if (judgeGraphMode() === "grade") {
    const r = await runGraph;
    return r ? { score: r.score, summary: r.summary, graph: r.graph } : check(prompt, criteria, output);
  }
  const [usual, r] = await Promise.all([check(prompt, criteria, output), runGraph]);
  return r ? { ...usual, graph: { ...r.graph, shown: { score: r.score, summary: r.summary } } } : usual;
}
