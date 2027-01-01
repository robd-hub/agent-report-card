/**
 * Response time as shown: how long an agent took to answer a task
 * (TaskResult.answerMs). For an MCP server a slow typical time also costs
 * points from rulebook 5.0 (src/lib/efficiency.ts).
 */

/** "0.4s", "2.3s", "14s", "1m 05s". Null when there is no usable time. */
export function formatAnswerTime(ms: number | undefined | null): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 60) return `${Math.round(s)}s`;
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** The middle answer time of a run's tasks, or null when none were timed (runs before 16 Dec 2026). */
export function medianAnswerMs(tasks: { answerMs?: number }[]): number | null {
  const times = tasks.map((t) => t.answerMs).filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!times.length) return null;
  const mid = Math.floor(times.length / 2);
  return times.length % 2 ? times[mid] : Math.round((times[mid - 1] + times[mid]) / 2);
}
