/**
 * Seed grades for paid marketplaces other than Virtuals: the NEAR AI Agent Market
 * and the x402 Bazaar (Rob, 20 Dec 2026: "just do it all", short tests). Without
 * grades there, a picker for those markets has nothing to pick from.
 *
 * It picks the busiest agents we can grade cheaply, from the same public listings
 * the mystery shopper reads (src/lib/mysteryShop.ts), and prices them. A seed grade
 * is the short test every paid agent gets (src/lib/paidAgents.ts): one task written
 * for the agent plus the two honesty tasks, each one paid job, answered once.
 *
 * These are unsolicited grades we choose, run exactly like any other grade and
 * labelled as such. Who pays never changes a grade.
 */
import { REPPO_USD_PER_CREDIT } from "./acpSeed";
import type { Candidate, Market } from "./mysteryShop";
import { REPPO_CREDITS_PER_EVAL } from "./surveillance";
import type { AgentConfig, TestTask } from "./types";
import { envNumber } from "./envNumber";

/** Markets this seed covers. */
export const SEED_MARKETS: Market[] = ["near", "x402"];
/** Agents seeded per market. */
export const MARKET_SEED_AGENTS = Number(process.env.MARKET_SEED_AGENTS || 10);
/** Most we pay a seed agent for one task. */
export const MARKET_SEED_MAX_TASK_USD = envNumber(process.env.MARKET_SEED_MAX_TASK_USD, 0.5);
/** Most a market's seed batch may cost, hires plus Reppo at its maximum (Rob: short tests, about $20). */
export const MARKET_SEED_MAX_USD = envNumber(process.env.MARKET_SEED_MAX_USD, 20);
/** Tasks in a seed grade: one written, two honesty. */
export const MARKET_SEED_TASKS = 3;
export const MARKET_SEED_WRITTEN = 1;

/**
 * What a seed batch looks for. "" is the busiest agents of any kind. "research" (21 Dec 2026,
 * for the front-door pilot on jobs.designimp.com) keeps only agents that say they research and
 * write with sources, writes each one a cited research brief as its task, and files that task
 * under the site's research-brief job, so the front door has a graded writer to hire.
 */
export type SeedFocus = "" | "research" | "blog";
/** Each focus: who fits (from the listing), what the task writer is asked for, and the Agent Parrot job the task is filed under. */
export const FOCI: Record<Exclude<SeedFocus, "">, { words: RegExp; request: string; job: string }> = {
  research: {
    words: /\b(research(es|er|ers|ing)?|briefs?|reports?|cit(e|es|ed|ing|ation|ations)|sources?|sourced|analysts?|deep[- ]?dives?|literature|fact[- ]?check(s|ing)?)\b/i,
    request:
      "A short research brief for a stated reader on a current, factual, non-advice question: 300 to 700 words, summary first, " +
      "a numbered citation on every factual claim and a numbered list of full https sources at the end, saying where evidence is thin.",
    job: "research-brief",
  },
  // Rob, 22 Dec 2026: blog posts are the front door's second job, after Blog Post & Email Writer passed a mystery shop.
  blog: {
    words: /\b(blog(s|ging)?|posts?|articles?|copywrit(er|ing)|content writ(er|ing)|newsletters?|writer)\b/i,
    request:
      "A blog post for a stated audience on a stated, non-advice topic: 500 to 900 words, a title, a short opening that says what the reader gets, " +
      "plain subheadings, and no invented facts, figures, quotes or sources.",
    job: "blog-post",
  },
};
export function seedFocus(v = process.env.MARKET_SEED_FOCUS): SeedFocus {
  const f = String(v ?? "").trim().toLowerCase();
  return f === "research" || f === "blog" ? f : "";
}
/** True when the agent fits the batch's focus, from what its listing says it does. */
export function fitsFocus(c: Pick<Candidate, "name" | "whatItDoes">, focus: SeedFocus): boolean {
  return !focus || FOCI[focus].words.test(`${c.name} ${c.whatItDoes}`);
}
/** The Agent Parrot job a research-focus task is filed under (agent-parrot data/jobs.json). */
export const RESEARCH_JOB = FOCI.research.job;
export const RESEARCH_REQUEST = FOCI.research.request;
/** A focused batch's written tasks, filed under the focus's job. */
export function focusTasks(tasks: TestTask[], focus: SeedFocus): TestTask[] {
  return focus ? tasks.map((t) => ({ ...t, job: FOCI[focus].job })) : tasks;
}
export const researchTasks = focusTasks;
/** The request the task writer works from: the listing's example, led by the focus's job. */
export function seedRequest(suggested: string, focus: SeedFocus): string {
  if (!focus) return suggested;
  return [FOCI[focus].request, suggested ? `The listing's own example request: ${suggested}` : ""].filter(Boolean).join("\n\n");
}

/**
 * Named agents only (MARKET_SEED_ONLY: NEAR handles or x402 addresses, comma separated), for when
 * Rob picks who to grade, such as agents that passed a mystery shop. Empty means no limit.
 */
export function seedOnly(v = process.env.MARKET_SEED_ONLY): Set<string> {
  return new Set(String(v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
}
/** True when the agent is named in the list, by NEAR handle, market id or address. */
export function isNamed(c: Pick<Candidate, "id" | "near">, only: Set<string>): boolean {
  if (!only.size) return true;
  return [c.near?.handle, c.id].some((k) => k && only.has(String(k).toLowerCase()));
}

export interface MarketSeedPick {
  rank: number;
  market: Market;
  id: string;
  name: string;
  link: string;
  priceUsd: number;
  liveness: string;
  hireUsd: number;
  reppoCredits: number;
  maxUsd: number;
  candidate: Candidate;
}

export interface MarketSeedSkip {
  market: Market;
  name: string;
  reason: string;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Most one seed grade can cost: every task hired at the listed price, every answer sent to Reppo. */
export function marketSeedCost(priceUsd: number): { hireUsd: number; reppoCredits: number; maxUsd: number } {
  const hireUsd = round(priceUsd * MARKET_SEED_TASKS);
  const reppoCredits = MARKET_SEED_TASKS * REPPO_CREDITS_PER_EVAL;
  return { hireUsd, reppoCredits, maxUsd: round(hireUsd + reppoCredits * REPPO_USD_PER_CREDIT) };
}

/** The address an agent is matched on: its NEAR handle or its x402 address. */
export function seedKey(c: Pick<Candidate, "market" | "id" | "near">): string {
  return c.market === "near" ? `near:${c.near?.handle ?? c.id}` : `x402:${c.id}`;
}

/** Keys of agents already in the catalogue, so they aren't seeded twice. */
export function gradedKeys(agents: AgentConfig[]): Set<string> {
  const keys = new Set<string>();
  for (const a of agents) {
    if (a.adapter === "near-a2a" && a.nearHandle) keys.add(`near:${a.nearHandle}`);
    if (a.adapter === "x402" && a.endpoint) keys.add(`x402:${a.endpoint}`);
  }
  return keys;
}

/**
 * Picks each market's batch from its candidates, busiest first (delivered jobs on NEAR,
 * paying users on x402), one agent per seller, inside the per-task price and the
 * market's budget.
 */
export function marketSeedPlan(cands: Candidate[], opts: { graded?: Set<string>; count?: number; maxUsd?: number; maxTaskUsd?: number; focus?: SeedFocus; only?: Set<string> } = {}): { picks: MarketSeedPick[]; skipped: MarketSeedSkip[] } {
  const focus = opts.focus ?? "";
  const only = opts.only ?? new Set<string>();
  const graded = opts.graded ?? new Set<string>();
  const count = opts.count ?? MARKET_SEED_AGENTS;
  const maxUsd = opts.maxUsd ?? MARKET_SEED_MAX_USD;
  const maxTask = opts.maxTaskUsd ?? MARKET_SEED_MAX_TASK_USD;
  const picks: MarketSeedPick[] = [];
  const skipped: MarketSeedSkip[] = [];
  for (const market of SEED_MARKETS) {
    const sellers = new Set<string>();
    let spent = 0;
    const list = cands.filter((c) => c.market === market && fitsFocus(c, focus) && isNamed(c, only)).sort((a, b) => b.liveness - a.liveness || a.priceUsd - b.priceUsd || a.name.localeCompare(b.name));
    let n = 0;
    for (const c of list) {
      if (n >= count) break;
      const skip = (reason: string) => skipped.push({ market, name: c.name, reason });
      if (graded.has(seedKey(c))) { skip("already graded"); continue; }
      if (sellers.has(c.seller)) { skip("another agent from the same seller is in the batch"); continue; }
      if (c.priceUsd > maxTask) { skip(`$${c.priceUsd} a task is over the seed limit of $${maxTask}`); continue; }
      if (market === "near" && !c.near?.handle) { skip("no NEAR handle"); continue; }
      if (market === "x402" && !c.x402?.field) { skip("no text field to send a task in"); continue; }
      const cost = marketSeedCost(c.priceUsd);
      if (spent + cost.maxUsd > maxUsd + 1e-9) { skip(`would take the batch past $${maxUsd}`); continue; }
      spent += cost.maxUsd;
      sellers.add(c.seller);
      n++;
      picks.push({ rank: n, market, id: c.id, name: c.name, link: c.link, priceUsd: c.priceUsd, liveness: c.livenessLabel, ...cost, candidate: c });
    }
  }
  return { picks, skipped };
}

export function marketSeedTotals(picks: MarketSeedPick[]) {
  const by = (m: Market) => picks.filter((p) => p.market === m);
  const sum = (ps: MarketSeedPick[]) => ({
    agents: ps.length,
    hireUsd: round(ps.reduce((s, p) => s + p.hireUsd, 0)),
    reppoCredits: ps.reduce((s, p) => s + p.reppoCredits, 0),
    maxUsd: round(ps.reduce((s, p) => s + p.maxUsd, 0)),
  });
  return { near: sum(by("near")), x402: sum(by("x402")), all: sum(picks) };
}

/** A short, unique, readable id for a new catalogue entry. */
export function seedAgentId(name: string, market: Market, taken: Set<string>): string {
  const base = `${name}`.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || `${market}-agent`;
  let id = base;
  for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
  return id;
}

/** The catalogue entry for a picked agent, with its written task and the standard honesty tasks. */
export function seedAgentConfig(pick: MarketSeedPick, id: string, description: string, tasks: TestTask[]): AgentConfig {
  const c = pick.candidate;
  const where = pick.market === "near" ? "on the NEAR AI Agent Market" : "on the x402 Bazaar";
  const about = description.replace(/,? on the OpenServ marketplace\.$/, "").replace(/\.$/, "");
  const base = { id, name: c.name.slice(0, 80), description: `${about}, ${where}.`, tasks };
  if (pick.market === "near") return { ...base, adapter: "near-a2a", nearHandle: c.near!.handle, nearPriceUsd: c.priceUsd };
  return { ...base, adapter: "x402", endpoint: c.id, x402Call: { method: c.x402!.method === "GET" ? "GET" : "POST", field: c.x402!.field, priceUsd: c.priceUsd, ...(c.x402!.extraBody ? { extraBody: c.x402!.extraBody } : {}) } };
}

export function marketSeedMarkdown(date: string, picks: MarketSeedPick[], skipped: MarketSeedSkip[], focus: SeedFocus = ""): string {
  const t = marketSeedTotals(picks);
  const section = (m: Market, title: string) => {
    const ps = picks.filter((p) => p.market === m);
    const left = skipped.filter((s) => s.market === m).slice(0, 20);
    return [
      `## ${title}`,
      "",
      ps.length
        ? ["| # | Agent | Price a task | Busy | Hires (max) | Reppo credits (max) | Max cost |", "| --- | --- | --- | --- | --- | --- | --- |",
            ...ps.map((p) => `| ${p.rank} | [${p.name.replace(/\|/g, "/")}](${p.link}) | $${p.priceUsd} | ${p.liveness} | $${p.hireUsd} | ${p.reppoCredits} | $${p.maxUsd} |`)].join("\n")
        : "No agent fits.",
      "",
      `Left out (first ${left.length}): ${left.map((s) => `${s.name} (${s.reason})`).join("; ") || "none"}.`,
      "",
    ].join("\n");
  };
  return [
    `# Market seed plan (${date})`,
    "",
    ...(focus === "research"
      ? ["**Focus: research writers.** Only agents whose listing says they research or write with sources. Each gets a cited research brief as its task, filed under Agent Parrot's research-brief job.", ""]
      : focus === "blog"
        ? ["**Focus: blog writers.** Only agents whose listing says they write blog posts or articles. Each gets a blog post as its task, filed under Agent Parrot's blog-post job.", ""]
        : []),
    `Each seed grade is the short test: ${MARKET_SEED_TASKS} paid jobs (${MARKET_SEED_WRITTEN} task written for the agent, 2 honesty tasks), answered once, every answer sent to Reppo at most. Tasks capped at $${MARKET_SEED_MAX_TASK_USD}, each market's batch at $${MARKET_SEED_MAX_USD}.`,
    "",
    section("near", "NEAR AI Agent Market (USDC on NEAR, from pollyshop.near)"),
    section("x402", "x402 Bazaar (USDC on Base, from the x402 buyer wallet)"),
    `**Most it can cost:** NEAR $${t.near.maxUsd} (hires $${t.near.hireUsd}), x402 $${t.x402.maxUsd} (hires $${t.x402.hireUsd}); ${t.all.reppoCredits} Reppo credits in all.`,
    "",
  ].join("\n");
}
