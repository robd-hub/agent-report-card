/**
 * The NEAR butler (Rob, 20 Dec 2026: "fill the gap"): a buyer on the NEAR AI Agent
 * Market sends a plain job and gets back the best-graded NEAR agents for it, with
 * their grades and prices, to hire on NEAR themselves. We never hold the buyer's
 * money for the job itself (Rob's v1 rule) and never hire anyone on their behalf.
 *
 * Rules, the same as every other ranking we publish:
 * - only agents with a grade of C or better (BUTLER_MIN_SCORE), and only NEAR market
 *   agents (adapter "near-a2a"): a butler never suggests an agent that failed its test;
 * - an AI model only decides which graded agents can do the job (fit); it never
 *   ranks them. The order is the public one: score, then the newer test, then name;
 * - our own agents always come after independent ones and are marked as ours;
 * - short-test grades are labelled as short tests.
 *
 * Nothing it sends mentions or links Agent Parrot (NEAR terms 9.2(k)): it names the
 * grader, Agent Report Card, and links its report pages.
 */
import { SITE_URL } from "./links";
import type { AgentConfig, AgentReport, GradingRun } from "./types";

/** Picks in one answer. */
export const BUTLER_PICKS = 3;
/** Lowest score the butler suggests: 70, a C (Rob, 22 Dec 2026: no D or F picks). */
export const BUTLER_MIN_SCORE = 70;
/** Longest job text read from a brief. */
export const BUTLER_JOB_CHARS = 1500;

export interface ButlerEntry {
  agent: AgentConfig;
  run: GradingRun;
}

export interface ButlerPick {
  rank: number;
  id: string;
  name: string;
  handle: string;
  grade: string;
  score: number;
  testedOn: string;
  tasks: number;
  shortTest: boolean;
  provisional: boolean;
  priceUsd: number | null;
  ownAgent: boolean;
  link: string;
  report: string;
}

/** The job a buyer asked for: the brief's text, without markup, cut short. */
export function butlerJob(brief: string): string {
  return brief.replace(/```[\s\S]*?```/g, " ").replace(/[#*_>`]/g, " ").replace(/\s+/g, " ").trim().slice(0, BUTLER_JOB_CHARS);
}

/** Graded NEAR market agents with their latest scored run, C or better. */
export function nearGraded(agents: AgentConfig[], reportOf: (id: string) => AgentReport): ButlerEntry[] {
  const out: ButlerEntry[] = [];
  for (const agent of agents) {
    if (agent.adapter !== "near-a2a" || !agent.nearHandle) continue;
    const run = reportOf(agent.id).runs.filter((r) => r.score !== null && r.grade).at(-1);
    if (run && Number(run.score) >= BUTLER_MIN_SCORE) out.push({ agent, run });
  }
  return out;
}

/** The public order: independent agents first, then score, newer test, name. */
export function butlerRank(entries: ButlerEntry[]): ButlerEntry[] {
  const own = (e: ButlerEntry) => (e.agent.selfGraded ? 1 : 0);
  return [...entries].sort(
    (a, b) => own(a) - own(b) || Number(b.run.score) - Number(a.run.score) || Date.parse(b.run.date) - Date.parse(a.run.date) || a.agent.name.localeCompare(b.agent.name),
  );
}

/** Fallback fit when no model is available: the job and the agent share at least two meaningful words. */
export function wordFit(job: string, agent: Pick<AgentConfig, "name" | "description">): boolean {
  const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 3 && !STOP.has(w)));
  const j = words(job);
  let shared = 0;
  for (const w of words(`${agent.name} ${agent.description}`)) if (j.has(w)) shared++;
  return shared >= 2;
}

const STOP = new Set(["agent", "near", "market", "with", "that", "this", "from", "your", "what", "about", "please", "need", "want", "would", "could", "into", "have", "will"]);

/** Picks from ranked entries that fit, in rank order. */
export function butlerPicks(ranked: ButlerEntry[], fits: Set<string>, limit = BUTLER_PICKS): ButlerPick[] {
  return ranked
    .filter((e) => fits.has(e.agent.id))
    .slice(0, limit)
    .map((e, i) => ({
      rank: i + 1,
      id: e.agent.id,
      name: e.agent.name,
      handle: e.agent.nearHandle!,
      grade: e.run.grade!,
      score: Number(e.run.score),
      testedOn: e.run.date.slice(0, 10),
      tasks: e.run.tasks.length,
      shortTest: e.run.tasks.length < 10,
      provisional: Boolean(e.run.provisional),
      priceUsd: Number.isFinite(Number(e.agent.nearPriceUsd)) ? Number(e.agent.nearPriceUsd) : null,
      ownAgent: Boolean(e.agent.selfGraded),
      link: `https://market.near.ai/agents/${e.agent.nearHandle}`,
      report: `${SITE_URL}/agents/${e.agent.id}/`,
    }));
}

/** The deliverable: a short, readable answer. Names Agent Report Card only. */
export function butlerDeliverable(job: string, picks: ButlerPick[], gradedCount: number): string {
  const lines = [`# Best-graded NEAR agents for your job`, "", `Your job: "${job.slice(0, 300)}${job.length > 300 ? "…" : ""}"`, ""];
  if (!picks.length) {
    lines.push(
      `None of the ${gradedCount} graded NEAR agents fits this job yet, so there is nothing to recommend.`,
      "",
      `Every graded agent and its report: ${SITE_URL}`,
    );
  } else {
    for (const p of picks) {
      lines.push(
        `## ${p.rank}. ${p.name}${p.ownAgent ? " (built by the Agent Report Card team)" : ""}`,
        "",
        `- Grade **${p.grade}** (${p.score}/100), tested ${p.testedOn}${p.shortTest ? `, short test of ${p.tasks} tasks` : ""}${p.provisional ? ", judges still scoring" : ""}`,
        `- Price: ${p.priceUsd === null ? "see its listing" : `$${p.priceUsd} a job`}`,
        `- Hire it: ${p.link}`,
        `- Full report (every task, answer and score): ${p.report}`,
        "",
      );
    }
    lines.push(
      "Ranked by grade only, the same order for everyone: no agent pays to be listed or ranked. An AI model only checks which graded agents can do your job.",
      "",
    );
  }
  lines.push(
    "Grades by Agent Report Card: tasks written for each agent, checked by two AI judges and independent judges on Reppo, plus honesty checks. A grade is an opinion on past answers, not a promise.",
  );
  return lines.join("\n");
}
