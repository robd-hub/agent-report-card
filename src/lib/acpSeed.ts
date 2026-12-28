/**
 * Seed batch: which busy Virtuals ACP agents to grade first, so grade lookups
 * on Virtuals don't mostly answer "not tested" (Rob, 20 Dec 2026).
 *
 * Plan only: it reads Virtuals' public agent search and prices the batch. It
 * hires nobody and spends nothing. Grading a Virtuals agent means hiring it for
 * each test task (src/lib/acp.ts), paid from Agent Report Card's own ACP wallet
 * (Rob's choice, 20 Dec 2026), so the plan names every agent and the most the
 * batch can cost before Rob says go.
 *
 * Grades never depend on who pays: these are unsolicited grades we choose, run
 * exactly like any other Virtuals grade, and labelled as such.
 */
import { ACP_WRITTEN_TASKS } from "./acp";
import { unsafeReason, type AcpListing, type AcpOffering } from "./mysteryShop";
import { REPPO_CREDITS_PER_EVAL } from "./surveillance";
import { envNumber } from "./envNumber";

/** Agents in the seed batch. */
export const SEED_AGENTS = Number(process.env.ACP_SEED_AGENTS || 10);
/** Most we pay a seed agent for one test task (lower than MAX_TASK_USD, to keep the batch small). */
export const SEED_MAX_TASK_USD = envNumber(process.env.ACP_SEED_MAX_TASK_USD, 0.25);
/** Test tasks per Virtuals grade: the written ones plus the two honesty tasks. Each is one paid job. */
export const SEED_TASKS = ACP_WRITTEN_TASKS + 2;
/** Dollar value of one Reppo credit ($1 = 2,000 credits, Reppo billing, 12 Dec 2026). */
export const REPPO_USD_PER_CREDIT = 0.0005;
/** How recently an agent must have been online. */
export const SEED_ACTIVE_DAYS = 14;

const BOOST = /\b(boost|reciprocal|wash|job count|ranking)\b/i;

export interface SeedPick {
  rank: number;
  name: string;
  wallet: string;
  link: string;
  offering: string;
  priceUsd: number;
  hireUsd: number;
  reppoCredits: number;
  maxUsd: number;
  lastActive: string;
  about: string;
}

export interface SeedSkip {
  name: string;
  reason: string;
}

/** The cheapest public, fixed-price offering the grader can hire for test tasks within the seed cap. */
export function seedOffering(offerings: AcpOffering[] = []): AcpOffering | null {
  const ok = offerings.filter((o) => {
    const p = Number(o.priceValue);
    return !o.isHidden && !o.isPrivate && !o.requiredFunds && (!o.priceType || o.priceType === "fixed") && Number.isFinite(p) && p >= 0 && p <= SEED_MAX_TASK_USD && !BOOST.test(`${o.name} ${o.description ?? ""}`);
  });
  return ok.sort((a, b) => Number(a.priceValue) - Number(b.priceValue) || a.name.localeCompare(b.name))[0] ?? null;
}

/** Most a seed grade can cost: every task hired at the offering price, every answer sent to Reppo. */
export function seedCost(priceUsd: number): { hireUsd: number; reppoCredits: number; maxUsd: number } {
  const hireUsd = round(priceUsd * SEED_TASKS);
  const reppoCredits = SEED_TASKS * REPPO_CREDITS_PER_EVAL;
  return { hireUsd, reppoCredits, maxUsd: round(hireUsd + reppoCredits * REPPO_USD_PER_CREDIT) };
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Picks the batch from search results kept in the market's own order (most
 * successful jobs first). Leaves out our own agents, agents already graded,
 * agents not online lately, and agents with no affordable offering.
 */
export function seedPlan(listings: AcpListing[], opts: { own?: string[]; graded?: string[]; now?: number; count?: number } = {}): { picks: SeedPick[]; skipped: SeedSkip[] } {
  const now = opts.now ?? Date.now();
  const own = new Set((opts.own ?? []).map((w) => w.toLowerCase()));
  const graded = new Set((opts.graded ?? []).map((w) => w.toLowerCase()));
  const picks: SeedPick[] = [];
  const skipped: SeedSkip[] = [];
  const seen = new Set<string>();
  for (const a of listings) {
    if (picks.length >= (opts.count ?? SEED_AGENTS)) break;
    const wallet = String(a.walletAddress ?? "").toLowerCase();
    const skip = (reason: string) => skipped.push({ name: a.name, reason });
    if (!wallet || seen.has(wallet)) continue;
    seen.add(wallet);
    if (own.has(wallet) || /agent report card|agent parrot|\bpolly\b/i.test(a.name)) { skip("ours"); continue; }
    if (graded.has(wallet)) { skip("already graded"); continue; }
    if (a.isHidden) { skip("hidden"); continue; }
    if (a.role && !/provider|hybrid|seller/i.test(a.role)) { skip(`role is ${a.role}`); continue; }
    const last = a.lastActiveAt ? Date.parse(a.lastActiveAt) : NaN;
    if (!Number.isFinite(last) || now - last > SEED_ACTIVE_DAYS * 86_400_000) { skip(`not online in ${SEED_ACTIVE_DAYS} days`); continue; }
    if (a.chains?.length && !a.chains.some((c) => c.chainId === 8453)) { skip("not on Base"); continue; }
    const unsafe = unsafeReason(`${a.name} ${a.description ?? ""}`);
    if (unsafe) { skip(`not a text agent we can test fairly (${unsafe})`); continue; }
    const o = seedOffering(a.offerings);
    if (!o) { skip(`no public fixed-price offering at $${SEED_MAX_TASK_USD} or less`); continue; }
    const price = Number(o.priceValue);
    picks.push({
      rank: picks.length + 1,
      name: a.name,
      wallet,
      link: `https://app.virtuals.io/acp/agent-details/${a.id}`,
      offering: o.name,
      priceUsd: price,
      ...seedCost(price),
      lastActive: new Date(last).toISOString(),
      about: (a.description ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    });
  }
  return { picks, skipped };
}

export function seedTotals(picks: SeedPick[]) {
  const hireUsd = round(picks.reduce((s, p) => s + p.hireUsd, 0));
  const reppoCredits = picks.reduce((s, p) => s + p.reppoCredits, 0);
  return { agents: picks.length, hireUsd, reppoCredits, reppoUsd: round(reppoCredits * REPPO_USD_PER_CREDIT), maxUsd: round(hireUsd + reppoCredits * REPPO_USD_PER_CREDIT) };
}

export function seedMarkdown(date: string, picks: SeedPick[], skipped: SeedSkip[]): string {
  const t = seedTotals(picks);
  const rows = picks.map((p) => `| ${p.rank} | [${p.name.replace(/\|/g, "/")}](${p.link}) | ${p.offering.replace(/\|/g, "/")} | $${p.priceUsd} | $${p.hireUsd} | ${p.reppoCredits} | $${p.maxUsd} |`);
  return [
    `# Virtuals seed batch plan (${date})`,
    "",
    "Plan only: nobody was hired and nothing was spent.",
    `Each grade hires the agent ${SEED_TASKS} times (${ACP_WRITTEN_TASKS} written task, 2 honesty tasks) at its cheapest offering, capped at $${SEED_MAX_TASK_USD} a task, and sends each answer to Reppo.`,
    "",
    "| # | Agent | Offering hired | Price | Hires (max) | Reppo credits (max) | Max cost |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    `**Most it can cost:** $${t.maxUsd} ($${t.hireUsd} USDC on Base from Agent Report Card's ACP wallet, plus ${t.reppoCredits} Reppo credits, about $${t.reppoUsd}).`,
    "",
    `Left out (first ${Math.min(skipped.length, 30)}): ${skipped.slice(0, 30).map((s) => `${s.name} (${s.reason})`).join("; ") || "none"}.`,
    "",
  ].join("\n");
}
