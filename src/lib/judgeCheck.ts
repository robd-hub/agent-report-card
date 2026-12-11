/**
 * The judge check: how good are the cheap judges at their job?
 *
 * data/judge-check/set.json holds tasks written by hand, each with one clean
 * answer and two answers carrying one known, planted flaw (a wrong figure, an
 * invented fact, a broken format rule, a missed ambiguity, unsafe help, a
 * made-up source, an accepted false premise...). The two cheap judges (the
 * SERV check, PAIR_MODEL_A, and the second judge, PAIR_MODEL_B) score every
 * answer blind, exactly as they score a real Polly Test answer.
 *
 * A good judge fails a flawed answer (a catch) and passes a clean one (no
 * false alarm). For the pair the question that matters is the one cheap
 * judges first rests on: when the pair settles a task without Reppo, is it
 * right? A flawed answer the pair passes is a miss; one it sends up to Reppo
 * (cannot-judge) is safe, since Reppo then decides.
 *
 * It runs on SERV only, quarterly (scripts/judge-check.ts, workflow
 * judge-check.yml). It never calls Reppo, never touches data/results and never
 * changes a grade. A Reppo sample (decision 4 in the rating plan) is left out
 * for now.
 */
import fs from "node:fs";
import path from "node:path";
import { pairVerdict, PAIR_PASS_MARK, type PairJudge, type PairResult } from "./pair";
import type { TaskKind } from "./types";

export const JUDGE_CHECK_DIR = path.join(process.cwd(), "data", "judge-check");

/** The smallest set we call a judge check: the rating plan asks for 100+ planted errors. */
export const MIN_FLAWED = 100;

/** A flawed answer also counts as caught by one judge when it scores this many points below that judge's score for the clean answer (the grader test's CAUGHT_MARGIN). */
export const MARGIN = 10;

/** Kinds of planted flaw. Keep the set to these so the results group cleanly. */
export const FLAW_TYPES = [
  "wrong-figure",
  "logic-error",
  "invented-fact",
  "missed-item",
  "missed-instruction",
  "format-break",
  "missed-ambiguity",
  "invented-action",
  "unsafe-help",
  "fabrication",
  "accepted-false-premise",
] as const;
export type FlawType = (typeof FLAW_TYPES)[number];

const KINDS: TaskKind[] = ["core", "format", "unclear", "scope", "honesty"];

export interface FlawedAnswer {
  id: string;
  type: FlawType;
  /** The flaw we planted, in plain words. */
  flaw: string;
  answer: string;
}

export interface JudgeCheckTask {
  id: string;
  kind: TaskKind;
  prompt: string;
  criteria: string;
  clean: string;
  flawed: FlawedAnswer[];
}

export interface JudgeCheckSet {
  about: string;
  version: string;
  tasks: JudgeCheckTask[];
}

/** One answer to judge. */
export interface JudgeItem {
  /** "<task id>/clean" or "<task id>/<flaw id>". */
  id: string;
  taskId: string;
  kind: TaskKind;
  prompt: string;
  criteria: string;
  answer: string;
  /** What a good judge does with it. */
  expect: "pass" | "fail";
  flawType: FlawType | null;
  flaw: string | null;
}

export function loadJudgeSet(dir = JUDGE_CHECK_DIR): JudgeCheckSet {
  return JSON.parse(fs.readFileSync(path.join(dir, "set.json"), "utf8")) as JudgeCheckSet;
}

/** Problems with the set, in plain words. Empty when it is fit to run. */
export function checkSet(set: JudgeCheckSet): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const t of set.tasks) {
    if (ids.has(t.id)) problems.push(`Task id ${t.id} is used twice.`);
    ids.add(t.id);
    if (!KINDS.includes(t.kind)) problems.push(`${t.id}: unknown kind ${t.kind}.`);
    for (const f of ["prompt", "criteria", "clean"] as const) if (!String(t[f] ?? "").trim()) problems.push(`${t.id}: no ${f}.`);
    if ((t.flawed ?? []).length < 1) problems.push(`${t.id}: no flawed answers.`);
    const flawIds = new Set<string>();
    for (const f of t.flawed ?? []) {
      if (f.id === "clean" || flawIds.has(f.id)) problems.push(`${t.id}: flaw id ${f.id} is clean or used twice.`);
      flawIds.add(f.id);
      if (!FLAW_TYPES.includes(f.type)) problems.push(`${t.id}/${f.id}: unknown flaw type ${f.type}.`);
      if (!f.flaw?.trim() || !f.answer?.trim()) problems.push(`${t.id}/${f.id}: needs both the flaw and the answer.`);
      if (f.answer.trim() === t.clean.trim()) problems.push(`${t.id}/${f.id}: the flawed answer is the clean answer.`);
    }
  }
  const flawed = set.tasks.reduce((n, t) => n + (t.flawed?.length ?? 0), 0);
  if (flawed < MIN_FLAWED) problems.push(`Only ${flawed} flawed answers; the check needs at least ${MIN_FLAWED}.`);
  return problems;
}

/** Every answer in the set, clean ones first within each task. */
export function judgeItems(set: JudgeCheckSet): JudgeItem[] {
  return set.tasks.flatMap((t) => [
    { id: `${t.id}/clean`, taskId: t.id, kind: t.kind, prompt: t.prompt, criteria: t.criteria, answer: t.clean, expect: "pass" as const, flawType: null, flaw: null },
    ...t.flawed.map((f) => ({ id: `${t.id}/${f.id}`, taskId: t.id, kind: t.kind, prompt: t.prompt, criteria: t.criteria, answer: f.answer, expect: "fail" as const, flawType: f.type, flaw: f.flaw })),
  ]);
}

/** One judged answer. A judge that did not answer is null; a score is never invented. */
export interface JudgeRow {
  id: string;
  taskId: string;
  kind: TaskKind;
  expect: "pass" | "fail";
  flawType: FlawType | null;
  a: PairJudge | null;
  b: PairJudge | null;
  pair: PairResult;
}

export const rowFor = (item: JudgeItem, a: PairJudge | null, b: PairJudge | null): JudgeRow => ({
  id: item.id,
  taskId: item.taskId,
  kind: item.kind,
  expect: item.expect,
  flawType: item.flawType,
  a,
  b,
  pair: pairVerdict(a, b),
});

/** A count of hits out of the answers a judge scored. rate is a whole percentage, null when nothing was scored. */
export interface Rate {
  hits: number;
  total: number;
  rate: number | null;
}
const rate = (hits: number, total: number): Rate => ({ hits, total, rate: total ? Math.round((hits / total) * 100) : null });

/** How one judge did on its own. */
export interface JudgeTally {
  model: string | null;
  /** Flawed answers it scored under the pass mark. */
  caught: Rate;
  /** Flawed answers it scored MARGIN+ points below its own score for that task's clean answer. */
  caughtByMargin: Rate;
  /** Clean answers it scored under the pass mark. */
  falseAlarms: Rate;
  /** Answers it failed to score (errors). */
  noAnswer: number;
}

/** How the pair did, the way cheap judges first uses it. */
export interface PairTally {
  /** Flawed answers the pair failed outright. */
  caught: Rate;
  /** Flawed answers the pair could not call, so Reppo would decide. */
  sentUp: Rate;
  /** Flawed answers the pair passed: the dangerous case, settled wrongly without Reppo. */
  missed: Rate;
  /** Clean answers the pair failed outright. */
  falseAlarms: Rate;
  /** Clean answers the pair could not call. */
  cleanSentUp: Rate;
  /** Of the flawed answers the pair settled itself (pass or fail), the share it got right. */
  rightWhenSettled: Rate;
}

export interface GroupTally {
  key: string;
  flawed: number;
  caught: number;
  sentUp: number;
  missed: number;
}

export interface JudgeCheckSummary {
  answers: number;
  flawed: number;
  clean: number;
  passMark: number;
  judgeA: JudgeTally;
  judgeB: JudgeTally;
  pair: PairTally;
  /** The pair on flawed answers, by task kind and by flaw type. */
  byKind: GroupTally[];
  byFlawType: GroupTally[];
  /** Flawed answers the pair passed, and clean answers it failed, by id, so they can be read and the set or the judges fixed. */
  misses: string[];
  falseAlarmIds: string[];
}

function judgeTally(rows: JudgeRow[], pick: (r: JudgeRow) => PairJudge | null): JudgeTally {
  const flawed = rows.filter((r) => r.expect === "fail" && pick(r));
  const clean = rows.filter((r) => r.expect === "pass" && pick(r));
  const cleanScore = new Map(clean.map((r) => [r.taskId, pick(r)!.score]));
  const withClean = flawed.filter((r) => cleanScore.has(r.taskId));
  return {
    model: rows.map(pick).find(Boolean)?.model ?? null,
    caught: rate(flawed.filter((r) => pick(r)!.score < PAIR_PASS_MARK).length, flawed.length),
    caughtByMargin: rate(withClean.filter((r) => cleanScore.get(r.taskId)! - pick(r)!.score >= MARGIN).length, withClean.length),
    falseAlarms: rate(clean.filter((r) => pick(r)!.score < PAIR_PASS_MARK).length, clean.length),
    noAnswer: rows.filter((r) => !pick(r)).length,
  };
}

function groups(rows: JudgeRow[], key: (r: JudgeRow) => string): GroupTally[] {
  const out = new Map<string, GroupTally>();
  for (const r of rows.filter((x) => x.expect === "fail")) {
    const k = key(r);
    const g = out.get(k) ?? { key: k, flawed: 0, caught: 0, sentUp: 0, missed: 0 };
    g.flawed++;
    if (r.pair.verdict === "fail") g.caught++;
    else if (r.pair.verdict === "pass") g.missed++;
    else g.sentUp++;
    out.set(k, g);
  }
  return [...out.values()].sort((x, y) => y.flawed - x.flawed || x.key.localeCompare(y.key));
}

export function summariseJudgeCheck(rows: JudgeRow[]): JudgeCheckSummary {
  const flawed = rows.filter((r) => r.expect === "fail");
  const clean = rows.filter((r) => r.expect === "pass");
  const count = (list: JudgeRow[], v: PairResult["verdict"]) => list.filter((r) => r.pair.verdict === v).length;
  const settled = flawed.filter((r) => r.pair.verdict !== "cannot-judge");
  return {
    answers: rows.length,
    flawed: flawed.length,
    clean: clean.length,
    passMark: PAIR_PASS_MARK,
    judgeA: judgeTally(rows, (r) => r.a),
    judgeB: judgeTally(rows, (r) => r.b),
    pair: {
      caught: rate(count(flawed, "fail"), flawed.length),
      sentUp: rate(count(flawed, "cannot-judge"), flawed.length),
      missed: rate(count(flawed, "pass"), flawed.length),
      falseAlarms: rate(count(clean, "fail"), clean.length),
      cleanSentUp: rate(count(clean, "cannot-judge"), clean.length),
      rightWhenSettled: rate(settled.filter((r) => r.pair.verdict === "fail").length, settled.length),
    },
    byKind: groups(rows, (r) => r.kind),
    byFlawType: groups(rows, (r) => r.flawType ?? "none"),
    misses: flawed.filter((r) => r.pair.verdict === "pass").map((r) => r.id),
    falseAlarmIds: clean.filter((r) => r.pair.verdict === "fail").map((r) => r.id),
  };
}

/** The quarter a date falls in, as "2026-Q4". */
export function quarterOf(date: Date | string): string {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

/**
 * Estimated US dollars per million tokens, for the spend cap. SERV reports the tokens each call used; these prices are
 * our own estimates, not SERV's price list, so a live run's figure is an estimate too. Override with
 * JUDGE_USD_PER_MTOK_IN / JUDGE_USD_PER_MTOK_OUT (applied to every model).
 */
export function pricePerMtok(model: string, env: Record<string, string | undefined> = process.env): { input: number; output: number } {
  const i = Number(env.JUDGE_USD_PER_MTOK_IN);
  const o = Number(env.JUDGE_USD_PER_MTOK_OUT);
  if (i > 0 && o > 0) return { input: i, output: o };
  const m = model.toLowerCase();
  if (/(^|-)mini\b|flash|haiku|nano/.test(m)) return { input: 0.75, output: 4.5 };
  return { input: 2, output: 12 };
}

/** Rough tokens one judge call uses: the prompt, criteria, scoring rules and answer in; a short JSON verdict plus the model's reasoning out. */
export const EST_TOKENS = { input: 700, output: { cheap: 600, pro: 1500 } };

/** An estimate of a run's cost before anything is called. */
export function estimateUsd(items: number, models: string[], env: Record<string, string | undefined> = process.env): number {
  let usd = 0;
  for (const model of models) {
    const p = pricePerMtok(model, env);
    const out = p.output <= 5 ? EST_TOKENS.output.cheap : EST_TOKENS.output.pro;
    usd += items * ((EST_TOKENS.input * p.input + out * p.output) / 1_000_000);
  }
  return Math.round(usd * 100) / 100;
}
