import { MAX_TOOL_CALLS, MULTI_PAGE_CALLS } from "./mcpClient";
import { shownToJudges } from "./judgeView";
import { missingFacts } from "./missingFacts";
import { looksLikeRefusal } from "./refusal";
import { BLOCKED_LABEL, blockedKind } from "./gradeGuard";
import { ownFault } from "./ownFault";
import type { AgentConfig, GradingRun, TaskKind, TaskResult } from "./types";
import { disagreement } from "./grade";

/**
 * How every paid run ends (rulebook 4.6; Rob, 29 Dec 2026): a full test, a Polly Peek batch or a Deep Peek batch
 * finishes in exactly one of three states, and only the first publishes anything.
 *
 *  - Accepted: every question was answered, every judge gave a valid score, nothing leaked into the text.
 *  - Blocked: something no retry can fix (out of credit, 401, server down). Says exactly what.
 *  - Exhausted: a problem that can pass (a timeout, a busy judge) was still there after the retry cap.
 *
 * Whatever was already answered and judged is kept (src/lib/unfinished.ts), so carrying on never pays for it twice.
 */
export type EndState = "accepted" | "blocked" | "exhausted";

/** Stops a run early, with the state it ends in and the reason in plain words. */
export class RunStop extends Error {
  constructor(
    readonly state: Exclude<EndState, "accepted">,
    reason: string,
    /** True when the fault is ours (SERV, Reppo, our driver), never the agent's. */
    readonly ours: boolean,
  ) {
    super(reason);
  }
}

export interface Fault {
  /** hard: no retry can fix it. passing: worth another try. spent: it can pass, but the retries inside the call are used up. */
  kind: "hard" | "passing" | "spent";
  ours: boolean;
  message: string;
}

/** The message with the network's own reason, which Node hides in `cause` ("fetch failed"). */
function messageOf(e: unknown): string {
  const err = e as { message?: string; cause?: { code?: string; message?: string } };
  const cause = err?.cause?.code || err?.cause?.message;
  return `${err?.message ?? String(e)}${cause ? ` (${cause})` : ""}`.replace(/\s+/g, " ").slice(0, 300);
}

const OURS = /SERV Reasoning|SERV_API_KEY|SERV check|The test driver|judge graph|The two judges must/;
const DOWN = /\b(ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|CERT_|DEPTH_ZERO|ERR_TLS)/;
const SETUP = /daily limit was reached|needs an? (public https|endpoint|Virtuals|NEAR|x402)|is not set|must be set|has no read-only tools|no longer offers|Spending cap|private address/i;

/** Sorts an error into one that ends the run at once and one worth another try. */
export function faultOf(e: unknown): Fault {
  const message = messageOf(e);
  if (OURS.test(message)) {
    if (/SERV Reasoning returned (401|402|403)\b|is not set|must come from different/.test(message)) return { kind: "hard", ours: true, message };
    // servChat has already tried these several times.
    if (/SERV Reasoning (returned (429|5\d\d)|could not be reached)/.test(message)) return { kind: "spent", ours: true, message };
    return { kind: "passing", ours: true, message };
  }
  if (/rate limit was still on after waiting/.test(message)) return { kind: "spent", ours: false, message };
  const status = Number((e as { status?: number })?.status) || Number(message.match(/\breturned (\d{3})\b/)?.[1]);
  if ([401, 402, 403, 404, 410].includes(status) || DOWN.test(message) || SETUP.test(message)) return { kind: "hard", ours: false, message };
  return { kind: "passing", ours: false, message };
}

/** Tries for one call: the first and two more. */
export const TRIES = 3;
const wait = (n: number) => new Promise((r) => setTimeout(r, (Number(process.env.GRADE_RETRY_MS) || 10_000) * n));

/** Makes a call, trying again only when that can help. Throws a RunStop when it can't, or when the tries are used up. */
export async function attempt<T>(what: string, call: () => Promise<T>, tries = TRIES): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await call();
    } catch (e) {
      if (e instanceof RunStop) throw e;
      const f = faultOf(e);
      if (f.kind === "hard") throw new RunStop("blocked", `${what}: ${f.message}`, f.ours);
      if (f.kind === "spent" || n >= tries) throw new RunStop("exhausted", `${what}: ${f.message}${f.kind === "spent" ? "" : ` (tried ${n} times)`}`, f.ours);
      console.log(`  ${what}: trying again after: ${f.message}`);
      await wait(n);
    }
  }
}

export const validScore = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;

/** The body of an answer without the "Tool `x` called with {...}" lines. */
const bodyOf = (output: string) => output.replace(/^Tool `[^`]+` called with [\s\S]*?:\n\n/gm, "").trim();

/**
 * An answer that only says the work was put in a queue ("Job queued successfully"). On 18 Dec 2026 OneShot was graded F
 * on these: our tester never went back for the results, so the grade measured us.
 */
export function onlyQueued(output: string): boolean {
  const body = bodyOf(output);
  if (!body || body.length > 1500) return false;
  const jobId = /"(job|task|request|run|execution)_?id"\s*:/i.test(body);
  return (
    (jobId && /"(status|state)"\s*:\s*"(queued|pending|processing|running|in[_ ]progress|accepted|submitted|scheduled)"/i.test(body)) ||
    /\b(job|request|task|run)\b[^.\n]{0,40}\b(queued|enqueued|accepted for processing|submitted successfully)\b/i.test(body)
  );
}

/** A first answer scoring under this stops the run before the rest is asked (rulebook 4.7). */
export const FIRST_ANSWER_LOW = 50;

/**
 * What looks wrong with the first answer of a test, before the other questions are asked: signs that the question, our
 * tester or the setup is at fault, not only the agent. Someone reads it, then --resume carries on and keeps the answer.
 */
export function firstAnswerProblem(output: string, score: number | null): string | null {
  if (!output.trim()) return "it came back empty";
  if (leaked(output)) return "it holds our own error message";
  if (onlyQueued(output)) return "it only says the job was queued";
  const blocked = blockedKind(output);
  if (blocked) return `it ${BLOCKED_LABEL[blocked]}`;
  if (score !== null && score < FIRST_ANSWER_LOW) return `it scored only ${Math.round(score)}/100, so the question or our tester may be at fault`;
  return null;
}

/** Tries at one question this many points apart say as much about our tester as about the agent. */
export const WIDE_SPREAD = 30;

/** The most lookups one question gets: more when its facts stand on several pages (rulebook 5.0). */
export const lookupsFor = (kind?: TaskKind) => (kind === "multi-page" || kind === "changed" ? MULTI_PAGE_CALLS : MAX_TOOL_CALLS);

/** The most lookups one question had under a rulebook: three before 4.9. */
export function lookupsUnder(rulebook?: string, kind?: TaskKind): number {
  if (!rulebook) return lookupsFor(kind);
  const [major, minor] = rulebook.split(".").map(Number);
  return major < 4 || (major === 4 && minor < 9) ? 3 : lookupsFor(kind);
}

/** Signs that a low or shaky score is our tester's doing, for whoever reads the answers before the final judges (rulebook 4.9). */
export function testerDoubts(t: Pick<TaskResult, "output" | "pair" | "serv" | "repeats" | "kind" | "shown"> & { criteria?: string; prompt?: string }, lookups = lookupsFor(t.kind)): string[] {
  const out: string[] = [];
  const score = t.pair?.score ?? t.serv?.score ?? null;
  const calls = t.output.match(/^Tool `[^`\n]+` called with /gm)?.length ?? 0;
  if (calls >= lookups && score !== null && score < 90 && t.kind !== "bad-input" && t.kind !== "retired") out.push(`all ${calls} lookups were used and the answer still falls short (${score}/100)`);
  const gone = missingFacts(t.criteria ?? "", t.output).filter((f) => !t.shown?.some((s) => s.fact === f));
  if (gone.length) out.push(`a text search didn't find ${gone.map((f) => `"${f}"`).join(" or ")}${calls < lookups ? `, and ${lookups - calls} lookup(s) were left` : ""}`);
  const seen = shownToJudges(t.prompt ?? "", t.criteria ?? "", t.output);
  // A fact someone found under other words was shown to the judges when those words were.
  const shown = missingFacts(t.criteria ?? "", seen).filter((f) => !gone.includes(f) && !t.shown?.some((s) => s.fact === f && seen.includes(s.words)));
  if (shown.length) out.push(`the judges weren't shown ${shown.map((f) => `"${f}"`).join(" or ")}, although the answer holds it`);
  const s = (t.repeats?.scores ?? []).filter(validScore);
  if (s.length > 1 && Math.max(...s) - Math.min(...s) >= WIDE_SPREAD) out.push(`the same question scored ${s.join(", ")} on different tries`);
  return out;
}

/** Our own error text, or a value that was never filled in, where a sentence belongs. */
function leaked(text: string): boolean {
  return ownFault(text) !== null || /\bSERV Reasoning returned \d|\[object Object\]|^\s*(undefined|null|NaN)\s*$/.test(text);
}

/** What is wrong with the questions, answers and cheap scores. Checked before any Reppo credit is spent. */
export function answerProblems(agent: Pick<AgentConfig, "name" | "description" | "tasks">, tasks: TaskResult[], opts: { pair: boolean }): string[] {
  const out: string[] = [];
  if (!agent.description?.trim() || looksLikeRefusal(agent.description) || leaked(agent.description)) out.push(`the description of ${agent.name} is missing or is an error message ("${(agent.description ?? "").slice(0, 80)}")`);
  for (const q of agent.tasks) {
    const found = tasks.filter((t) => t?.taskId === q.id);
    if (found.length !== 1) {
      out.push(`${q.id} has ${found.length ? "more than one answer" : "no answer"}`);
      continue;
    }
    const t = found[0];
    if (!t.output?.trim()) out.push(`${q.id} came back empty`);
    else if (leaked(t.output)) out.push(`${q.id} holds our own error message instead of an answer`);
    else if (onlyQueued(t.output)) out.push(`${q.id} only says the job was queued, and our tester doesn't go back for the result`);
    if (t.repeats?.scores.some((s) => !validScore(s))) out.push(`${q.id} is missing one of its repeat answers`);
    if (!t.serv || !validScore(t.serv.score)) out.push(`${q.id} has no valid score from the first judge`);
    if (opts.pair && !validScore(t.pair?.score)) out.push(`${q.id} has no valid score from the second judge`);
  }
  if (tasks.length > agent.tasks.length) out.push("there are answers to questions this agent doesn't have");
  return out;
}

/** What still stops a judged run being published. Empty means Accepted. */
export function publishProblems(run: GradingRun): string[] {
  const out: string[] = [];
  for (const t of run.tasks) {
    if (t.reppo.status === "done" ? !validScore(t.reppo.score) : t.reppo.status !== "skipped") out.push(`${t.taskId} has no Reppo score yet`);
    if (disagreement(t) && !validScore(t.tiebreak?.score)) out.push(`${t.taskId} is split and the third judge hasn't settled it`);
  }
  if (!run.grade || !validScore(run.score)) out.push("there is no overall score");
  const s = run.summary?.trim() ?? "";
  if (!s || leaked(s) || /^(i['’]?m sorry|i am sorry|sorry|i can['’]?t|i cannot|as an ai)\b/i.test(s)) out.push("the written summary is missing or is an error message");
  return out;
}

/** One line for the log and the workflow page. */
export function endLine(name: string, state: EndState, reason = ""): string {
  return `${state === "accepted" ? "ACCEPTED" : state === "blocked" ? "BLOCKED" : "EXHAUSTED"} ${name}${reason ? `: ${reason}` : ""}`;
}
