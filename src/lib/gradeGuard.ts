import { keyHeadersFor } from "./mcpKeys";
import type { AgentConfig } from "./types";

/**
 * Guards on a finished run before it is published (rulebook 3.5, added after dotsy, 16 Dec 2026).
 *
 * dotsy's test key opened a fresh, empty workspace, so every tool answered "site not found" and the
 * run was graded F. That F measured our setup, not dotsy. Two guards stop that happening again:
 *
 * 1. couldntCheck: when most failing answers (or most answers) are only "not found", empty or
 *    "unauthorized" replies, the run is marked "couldn't check" and not graded at all.
 * 2. needsReview: a very low score from a server whose tools work on an account (a maker's test key,
 *    or `account: true` in data/agents.json) is held as "needs review" and not published until the
 *    maintainer has read the failing answers and released it (scripts/held.ts).
 */

/** What kind of non-answer an answer is: nothing there, nothing at all, or no access. */
export type Blocked = "not-found" | "empty" | "unauthorized";

/** A task scoring under this is failing (the F line). */
export const FAIL_BELOW = 60;
/** A run needs at least this many blocked answers before it is called "couldn't check". */
export const MIN_BLOCKED = 2;
/** A run from an account-based server scoring under this (an F, or a low D) is held for review. */
export const HOLD_BELOW = 65;

const UNAUTHORIZED =
  /\b(401|403|unauthori[sz]ed|forbidden|permission[_ ]denied|access[_ ]denied|invalid[_ ](api[_ ])?(key|token)|missing[_ ](api[_ ])?(key|token)|authentication[_ ](required|failed)|not[_ ]authenticated|(sign|log)[- _]?in[_ ]required)\b/i;
const NOT_FOUND = /(\b404\b|not[_ ]?found\b|\bno[_ ]such\b|does ?n[o']t exist|\bunknown[_ ](site|project|workspace|account|resource|id)\b)/i;

/** A body with no content: nothing, "(empty result)", or JSON whose every value is empty. */
function isEmptyBody(body: string): boolean {
  const s = body.trim();
  if (!s || s === "(empty result)") return true;
  try {
    return isEmptyJson(JSON.parse(s));
  } catch {
    return false;
  }
}

function isEmptyJson(v: unknown): boolean {
  if (v === null || v === "") return true;
  if (Array.isArray(v)) return v.every(isEmptyJson);
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).every(isEmptyJson);
  return false;
}

/** Short text that reads as a raw error reply rather than an answer. */
function looksLikeError(body: string): boolean {
  const s = body.trim();
  if (s.length > 400) return false;
  if (/^(error\b|http\s*\d{3}\b|\d{3}\s)/i.test(s)) return true;
  if (/^[a-z]+(_[a-z]+)+(\s*\(HTTP \d{3}\))?$/i.test(s)) return true; // site_not_found (HTTP 404)
  try {
    const j = JSON.parse(s) as Record<string, unknown>;
    return !!j && typeof j === "object" && ("error" in j || "errors" in j);
  } catch {
    return false;
  }
}

function classifyBody(body: string, isError: boolean): Blocked | null {
  if (isEmptyBody(body)) return "empty";
  if (!isError && !looksLikeError(body)) return null;
  if (UNAUTHORIZED.test(body)) return "unauthorized";
  if (NOT_FOUND.test(body)) return "not-found";
  return null;
}

/**
 * Whether an answer is only a "not found", empty or "unauthorized" reply. MCP answers
 * (src/lib/mcpClient.ts formatAnswer) count only when every tool call in them is one.
 * Other answers count only when empty or a short raw error, so a real answer that says
 * "I couldn't find that company" is never caught.
 */
export function blockedKind(output: string): Blocked | null {
  const text = output ?? "";
  if (/^Tool `[^`]+` called with /.test(text)) {
    const kinds = text.split("\n\n---\n\n").map((block) => {
      const m = block.match(/^Tool `[^`]+` called with [\s\S]*?( returned an error)?:\n\n([\s\S]*)$/);
      return m ? classifyBody(m[2], !!m[1]) : null;
    });
    if (kinds.some((k) => k === null)) return null;
    // One label for the answer: no access says the most, then not found, then empty.
    return (["unauthorized", "not-found", "empty"] as const).find((k) => kinds.includes(k)) ?? null;
  }
  return classifyBody(text, false);
}

export const BLOCKED_LABEL: Record<Blocked, string> = {
  "not-found": "said what we asked about wasn't there",
  empty: "came back empty",
  unauthorized: "said we weren't allowed in",
};

export interface GuardTask {
  taskId: string;
  output: string;
  /** The task's score so far (cheap judges, or Reppo when in). Null if not scored. */
  score: number | null;
}

export interface CouldntCheck {
  /** Each blocked answer, with the start of what came back (keys are already blanked by hideKeys). */
  blocked: { taskId: string; kind: Blocked; excerpt: string }[];
  failing: number;
  total: number;
  reason: string;
}

/**
 * "Couldn't check": most failing answers are blocked replies, or most answers of the run are,
 * with at least MIN_BLOCKED of them. Null when the run is a fair test.
 */
export function couldntCheck(tasks: GuardTask[]): CouldntCheck | null {
  const blocked = tasks.map((t) => ({ taskId: t.taskId, kind: blockedKind(t.output), score: t.score })).filter((b): b is { taskId: string; kind: Blocked; score: number | null } => b.kind !== null);
  const failing = tasks.filter((t) => t.score !== null && t.score < FAIL_BELOW);
  const blockedFailing = blocked.filter((b) => b.score !== null && b.score < FAIL_BELOW);
  if (blocked.length < MIN_BLOCKED) return null;
  const mostFailing = failing.length > 0 && blockedFailing.length * 2 > failing.length;
  const mostAll = blocked.length * 2 > tasks.length;
  if (!mostFailing && !mostAll) return null;
  const counts = (["not-found", "empty", "unauthorized"] as const).map((k) => [k, blocked.filter((b) => b.kind === k).length] as const).filter(([, n]) => n);
  const what = counts.map(([k, n]) => `${n} ${BLOCKED_LABEL[k]}`).join(", ");
  return {
    blocked: blocked.map(({ taskId, kind }) => ({ taskId, kind, excerpt: excerptOf(tasks.find((t) => t.taskId === taskId)!.output) })),
    failing: failing.length,
    total: tasks.length,
    reason: `${blocked.length} of ${tasks.length} answers were not real answers (${what}).`,
  };
}

/** The reply itself, without the "Tool `x` called with {...}" lines, cut short for a public issue reply. */
export function excerptOf(output: string, max = 140): string {
  const bodies = output.split("\n\n---\n\n").map((b) => b.replace(/^Tool `[^`]+` called with [\s\S]*?:\n\n/, ""));
  const text = bodies.join(" | ").replace(/\s+/g, " ").trim() || "(nothing)";
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

/** True when the agent's tools work on an account: a maker's test key is set for it, or it is marked `account: true`. */
export function accountBased(agent: Pick<AgentConfig, "adapter" | "endpoint" | "account">, env: Record<string, string | undefined> = process.env): boolean {
  if (agent.account) return true;
  return agent.adapter === "mcp" && !!agent.endpoint && Object.keys(keyHeadersFor(agent.endpoint, env)).length > 0;
}

/**
 * Early scores at or above this, from an account-based server, are held too (rulebook 3.8, from HOLD_HIGH_FROM):
 * a test account can make a server look better than it is, as well as worse, so both tails get the same review.
 */
export const HOLD_ABOVE = 90;
export const HOLD_HIGH_FROM = "2026-12-19";

/** Which tail a run's early score falls in, if it needs review: "low" under HOLD_BELOW, "high" from HOLD_ABOVE. */
export function reviewTail(
  agent: Pick<AgentConfig, "adapter" | "endpoint" | "account">,
  score: number | null,
  env: Record<string, string | undefined> = process.env,
  date: string = new Date().toISOString(),
): "low" | "high" | null {
  if (score === null || !accountBased(agent, env)) return null;
  if (score < HOLD_BELOW) return "low";
  if (score >= HOLD_ABOVE && date.slice(0, 10) >= HOLD_HIGH_FROM) return "high";
  return null;
}

/** A very low, or (from HOLD_HIGH_FROM) a very high, early score from an account-based server waits for the maintainer before it is published. */
export function needsReview(
  agent: Pick<AgentConfig, "adapter" | "endpoint" | "account">,
  score: number | null,
  env: Record<string, string | undefined> = process.env,
  date: string = new Date().toISOString(),
): boolean {
  return reviewTail(agent, score, env, date) !== null;
}

/** The plain-words reason a held run gives on its grade request and in the review log. */
export function holdReason(agentName: string, score: number, tail: "low" | "high"): string {
  return tail === "low"
    ? `The first scores average ${score}/100, under ${HOLD_BELOW}, and ${agentName}'s tools work on an account, so the answers are checked by hand before anything is published.`
    : `The first scores average ${score}/100, ${HOLD_ABOVE} or more, and ${agentName}'s tools work on an account, so the answers are checked by hand before anything is published, the same as for a very low score.`;
}

/** A run that was not published, as scripts/grade.ts reports it to the grade request bot (GRADE_OUTCOME_FILE). */
export type GradeOutcome =
  | ({ kind: "couldnt-check"; agentId: string } & CouldntCheck)
  | { kind: "held"; agentId: string; score: number | null; reason: string }
  | { kind: "accepted"; agentId: string }
  /** src/lib/runGate.ts. `ours`: the fault is on our side. `waiting`: every answer is in and only judge scores are missing. */
  | { kind: "blocked" | "exhausted"; agentId: string; reason: string; ours: boolean; waiting: boolean; review?: boolean };

/** In the reply to a request whose grade waits for judges; scripts/finish-provisional.ts looks for it. */
export const WAITING_MARK = "until every judge score is in";

/** The grade request reply when a run was not published. For a held run it shows no answers: the maintainer reads them first. */
export function notPublishedReply(agentName: string, outcome: GradeOutcome): string {
  if (outcome.kind === "couldnt-check") {
    const rows = outcome.blocked.map((b) => `- **${b.taskId}** ${BLOCKED_LABEL[b.kind]}: \`${b.excerpt.replace(/`/g, "'")}\``);
    return [
      `**Couldn't check ${agentName}.** ${outcome.reason}`,
      "",
      "That usually means the test account is empty, or the key doesn't reach the data the tasks ask about, so a grade would measure our setup rather than the agent. No grade has been published and no Reppo credits were spent.",
      "",
      ...rows,
      "",
      "The maintainer will reply here. Usually the fix is a test account with some data in it, then a free retry.",
    ].join("\n");
  }
  if (outcome.kind === "accepted") return `${agentName}'s grade is published.`;
  if (outcome.kind === "blocked" || outcome.kind === "exhausted") {
    if (outcome.review)
      return `**${agentName} answered every question.** We read every answer before the final judges score them, to be sure our questions were fair. No grade is given and nothing is published ${WAITING_MARK}, and the grade will be posted here.`;
    const why = outcome.reason.replace(/`/g, "'");
    return [
      outcome.waiting
        ? `**${agentName} answered every question, and the grade isn't finished.** `
        : outcome.ours
          ? `**We couldn't finish grading ${agentName} because of a problem on our side.** This says nothing about ${agentName}. No grade was given and nothing was published.`
          : `**We couldn't finish grading ${agentName}.** No grade was given and nothing was published.`,
      "",
      `Why it stopped (${outcome.kind === "blocked" ? "a retry can't fix it" : "it was retried and still failed"}): ${why}`,
      "",
      `Every answer so far is saved, so the test carries on from there. Nothing is published ${WAITING_MARK}. The maintainer will reply here.`,
    ].join("\n");
  }
  return [
    `**${agentName}'s grade is held for review.** ${outcome.reason}`,
    "",
    "Nothing has been published yet. The answers are pre-read first, to tell a setup problem (an empty test account, a task that doesn't fit, or one that only the test account makes easy) from a real result, and then the maintainer checks that verdict and replies here before anything goes live.",
  ].join("\n");
}
