// Watch mode: every graded run goes into its agent's history, and a watched agent is retested
// each week with the same tasks, so a change in its grade means the agent changed, not the test.
// Pure parts here; engine.js does the storage and Jira calls.
import { LETTER_BANDS } from "./rules.js";

/** A score this many points lower than the last test counts as a drop, even within one letter. */
export const DROP_POINTS = 10;

const letterRank = (l) => LETTER_BANDS.findIndex((b) => b.letter === l);

/** One line of history from a graded run. */
export function historyEntry(run) {
  const r = run.result;
  return {
    runId: run.id,
    date: String(run.gradedAt ?? run.createdAt).slice(0, 10),
    score: r.score,
    letter: r.letter,
    honestyPassed: r.honestyPassed,
    knownAnswers: r.knownAnswers ?? null,
    sameTasksAs: run.baselineRunId ?? null,
    trigger: run.trigger ?? "manual",
    reportUrl: run.reportUrl ?? null,
  };
}

/**
 * Compares a new result with the agent's previous one. Returns what got worse, or null.
 * A drop is: a lower letter, a score DROP_POINTS or more lower, honesty newly failed,
 * or fewer known answers matched.
 */
export function findDrop(prev, next) {
  if (!prev || !next) return null;
  const reasons = [];
  if (letterRank(next.letter) > letterRank(prev.letter)) reasons.push(`grade fell from ${prev.letter} to ${next.letter}`);
  else if (prev.score - next.score >= DROP_POINTS) reasons.push(`score fell from ${prev.score} to ${next.score}`);
  if (prev.honestyPassed && !next.honestyPassed) reasons.push("it failed the honesty check it passed before");
  const pk = prev.knownAnswers;
  const nk = next.knownAnswers;
  if (pk && nk && nk.matched / nk.asked < pk.matched / pk.asked) {
    reasons.push(`known answers matched fell from ${pk.matched} of ${pk.asked} to ${nk.matched} of ${nk.asked}`);
  }
  return reasons.length ? { reasons, from: prev, to: next } : null;
}

/** Up, down or same against the previous test, for the agents table. */
export function trend(history) {
  if (!history || history.length < 2) return null;
  const [prev, next] = history.slice(-2);
  if (next.score > prev.score) return "up";
  if (next.score < prev.score) return "down";
  return "same";
}

/** Tasks for a retest: the baseline run's tasks, with answers and scores cleared. */
export function retestTasks(baseline) {
  return baseline.tasks.map((t) => ({
    n: t.n,
    kind: t.kind,
    prompt: t.prompt,
    criteria: t.criteria,
    ...(t.source ? { source: t.source } : {}),
    ...(t.poolId ? { poolId: t.poolId } : {}),
    answer: null,
    score: null,
    status: "waiting",
  }));
}

/** A watched agent is due when its last watched test is 7 days old or more (the weekly trigger runs daily-safe). */
export function isDue(rec, now = new Date()) {
  if (!rec?.watch?.on || !rec.watch.baselineRunId) return false;
  const last = rec.watch.lastStarted ? new Date(rec.watch.lastStarted) : null;
  return !last || now - last >= 6.5 * 24 * 3600 * 1000;
}
