/**
 * The Polly rulebook: which grading rules a run was made under.
 *
 * Every change to how a grade is made gets a dated entry in data/rulebook.json. A run is graded
 * under the version in force on its date, and new runs save that version (GradingRun.rulebook) with
 * the judge models used (GradingRun.judges), so two grades can be compared and a rule change never
 * rewrites history quietly. Agent Parrot copies the file and shows it on /rulebook.
 *
 * When a grading rule changes (a new date constant in src/lib/grade.ts, a new task mix, a new judge),
 * add a version here in the same change. tests/rulebook.test.ts checks the dates against the constants.
 */
import book from "../../data/rulebook.json";
import { HARDER_FROM, harderRules, isToolOutput } from "./efficiency";
import { PAIR_MODEL_B } from "./pair";
import { TIEBREAK_MODEL } from "./tiebreak";
import type { RunJudges, TaskKind } from "./types";

export interface RulebookVersion {
  version: string;
  /** The first day (UTC, YYYY-MM-DD) runs are graded under this version. */
  from: string;
  title: string;
  changes: string[];
  /** True when the change was also applied to grades already published (a fix, not a new rule). */
  appliedToPublished?: boolean;
}

export const RULEBOOK: RulebookVersion[] = book.versions;

export const CURRENT_RULEBOOK: RulebookVersion = RULEBOOK[RULEBOOK.length - 1];

/** The rulebook version in force on a run's date (an ISO timestamp or YYYY-MM-DD). Before the first, the first. */
export function rulebookFor(date: string): RulebookVersion {
  const day = String(date).slice(0, 10);
  let found = RULEBOOK[0];
  for (const v of RULEBOOK) if (v.from <= day) found = v;
  return found;
}

/** The version a run's marking follows. An earlier test of a tool server, partly redone, keeps the last version before the harder one. */
export function rulebookOf(tasks: { kind?: TaskKind; output: string }[], date: string): string {
  if (harderRules(date, tasks) || date.slice(0, 10) < HARDER_FROM || !tasks.some((t) => isToolOutput(t.output))) return rulebookFor(date).version;
  return RULEBOOK.filter((v) => v.from < HARDER_FROM).at(-1)!.version;
}

/** The judge models a new run uses, saved beside the rulebook version. Reppo is an outside network with no model name. */
export function currentJudges(env: Record<string, string | undefined> = process.env): RunJudges {
  return {
    serv: env.SERV_MODEL || "gpt-5.4-mini",
    pair: env.GRADE_PAIR_FIRST === "0" ? null : env.PAIR_MODEL_B || PAIR_MODEL_B,
    tiebreak: env.TIEBREAK_MODEL || TIEBREAK_MODEL,
    reppo: true,
  };
}
