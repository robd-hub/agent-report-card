import fs from "node:fs";
import path from "node:path";

/**
 * The review log, data/review-log.json: every run that was not published as graded, and why.
 * Held for review (either tail), released or dropped after review, couldn't check, and grades
 * withdrawn after they were published. Agent Parrot copies it through `npm run sync-grades` and
 * shows it on /rating-actions, so a grade that never went live still leaves a public trace.
 * Entries are only ever added, never edited or removed. No answers or keys go in it.
 */
export type ReviewAction = "held" | "released" | "dropped" | "couldnt-check" | "withdrawn";

export interface ReviewEntry {
  agentId: string;
  action: ReviewAction;
  /** When it happened (ISO). */
  at: string;
  /** The grade request issue, when there was one. */
  issue?: number;
  /** The early (cheap judge) or final score involved, when there was one. */
  score?: number | null;
  /** The letter, for a released or withdrawn grade. */
  grade?: string | null;
  /** Why, in plain words. */
  reason: string;
}

export interface ReviewLog { about: string; entries: ReviewEntry[] }

const ABOUT = "Every run not published as graded: held for review, released, dropped, couldn't check, or withdrawn after publishing. Entries are added, never edited. src/lib/reviewLog.ts";

const file = () => path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "review-log.json");

export function loadReviewLog(): ReviewLog {
  const f = file();
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as ReviewLog) : { about: ABOUT, entries: [] };
}

/** Adds one entry. Long reasons are cut, and anything that looks like a key is blanked. */
export function logReview(entry: Omit<ReviewEntry, "at"> & { at?: string }): ReviewEntry {
  const log = loadReviewLog();
  const clean: ReviewEntry = {
    ...entry,
    at: entry.at ?? new Date().toISOString(),
    reason: entry.reason.replace(/[A-Za-z0-9_\-]{32,}/g, "[hidden]").replace(/\s+/g, " ").slice(0, 400),
  };
  log.entries.push(clean);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ about: ABOUT, entries: log.entries }, null, 2) + "\n");
  return clean;
}
