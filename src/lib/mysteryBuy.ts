/**
 * Polly Mystery Shopper, round 1 buying (Virtuals ACP only). Pure logic:
 * which planned jobs may be bought, the purchase record, and the summary.
 * The network side is scripts/mystery-buy.ts (workflow mystery-buy.yml).
 *
 * Every limit is checked against the purchase record, data/mystery-shop/purchases.json,
 * before a job is created: a job counts at its planned price from the moment it
 * is created, so a crash can never let a later run spend past the limits.
 */
import { AGENT_MAX_USD, JOB_MAX_USD, PILOT_MAX_USD, SHOPS_PER_AGENT, jobProblem, type Market, type PlannedJob } from "./mysteryShop";

/** Markets this version can buy on. NEAR comes later. */
export const BUY_MARKETS: Market[] = ["virtuals"];

/** Most of a delivery kept in the record. */
export const DELIVERY_KEEP_CHARS = 20_000;

/** Longest a run waits for one job, in minutes (on top of the job's own time limit). */
export const WAIT_EXTRA_MINUTES = 10;
export const WAIT_MAX_MINUTES = 40;

export type PurchaseStatus =
  | "created" //    job opened, nothing paid
  | "refused" //    the seller asked for more than the listed price; never paid
  | "funded" //     paid into escrow, waiting for the delivery
  | "delivered" //  the seller submitted a delivery
  | "completed" //  escrow released to the seller
  | "rejected" //   the seller (or the market) rejected the job; escrow refunded
  | "expired" //    the seller missed its time limit; escrow refunded
  | "no-reply"; //  nothing happened before the run stopped waiting

export interface Purchase {
  /** "virtuals-8453-<jobId>" once the job exists. */
  ref: string;
  round: number;
  date: string;
  market: Market;
  agent: string;
  /** pickKey-style id of the agent's offering (Virtuals agent id:offering). */
  candidateId: string;
  seller: string;
  link: string;
  /** Price on the listing when the job was planned. */
  plannedUsd: number;
  /** What the seller asked for, once it set the budget. */
  budgetUsd?: number;
  /** What was actually paid into escrow (0 until funded). */
  paidUsd: number;
  prompt: string;
  criteria: string;
  answerKeys?: string[];
  wordBudget?: number;
  status: PurchaseStatus;
  note?: string;
  deliverable?: string;
  deliveredAt?: string;
  /** Minutes from creating the job to the delivery. */
  minutesToDeliver?: number;
}

export interface PurchaseLog {
  purchases: Purchase[];
}

/**
 * USD a purchase counts against the limits. A job only opened counts at its
 * planned price (it might have been paid before a run stopped); after that,
 * what was paid, even if the market later refunded it, to stay on the safe side.
 */
export function committedUsd(p: Purchase): number {
  if (p.status === "refused") return 0;
  if (p.status === "created") return p.plannedUsd;
  return p.paidUsd;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function spentTotal(log: PurchaseLog): number {
  return round2(log.purchases.reduce((s, p) => s + committedUsd(p), 0));
}

/** One agent is one seller wallet on one market. */
function sellerKey(market: string, seller: string): string {
  return `${market}:${seller.toLowerCase()}`;
}

export interface BuyPlan {
  buy: PlannedJob[];
  refused: { name: string; reason: string }[];
  costUsd: number;
}

/**
 * Which planned jobs to buy in this round. Refuses (with the reason) any job
 * that is on a market this version can't buy on, that breaks a limit, that was
 * already bought in this round, or whose wording now fails jobProblem.
 * `balanceUsd` is the buyer wallet's USDC; the round stops where it runs out.
 */
export function planBuys(jobs: PlannedJob[], log: PurchaseLog, round: number, balanceUsd: number, only?: string[]): BuyPlan {
  const buy: PlannedJob[] = [];
  const refused: BuyPlan["refused"] = [];
  let total = spentTotal(log);
  let cost = 0;
  const perAgent = new Map<string, { usd: number; shops: number }>();
  for (const p of log.purchases) {
    const k = sellerKey(p.market, p.seller);
    const a = perAgent.get(k) ?? { usd: 0, shops: 0 };
    a.usd += committedUsd(p);
    if (p.status !== "refused") a.shops += 1;
    perAgent.set(k, a);
  }
  for (const j of jobs) {
    const c = j.candidate;
    const name = c.name;
    if (only?.length && !only.includes(c.id) && !only.includes(c.seller.toLowerCase())) continue;
    const say = (reason: string) => refused.push({ name, reason });
    if (!BUY_MARKETS.includes(c.market)) {
      say(`buying on ${c.market} isn't built yet`);
      continue;
    }
    if (c.market === "virtuals" && !c.virtuals) {
      say("no Virtuals offering on the plan");
      continue;
    }
    if (log.purchases.some((p) => p.round === round && p.candidateId === c.id && p.status !== "refused")) {
      say(`already bought in round ${round}`);
      continue;
    }
    if (!(c.priceUsd > 0) || c.priceUsd > JOB_MAX_USD) {
      say(`price $${c.priceUsd} is outside $0 to $${JOB_MAX_USD}`);
      continue;
    }
    const problem = jobProblem(j.prompt);
    if (problem) {
      say(`job wording: ${problem}`);
      continue;
    }
    const k = sellerKey(c.market, c.seller);
    const a = perAgent.get(k) ?? { usd: 0, shops: 0 };
    if (a.shops >= SHOPS_PER_AGENT) {
      say(`already shopped ${a.shops} times`);
      continue;
    }
    if (round2(a.usd + c.priceUsd) > AGENT_MAX_USD) {
      say(`would pass the $${AGENT_MAX_USD} limit for one agent`);
      continue;
    }
    if (round2(total + c.priceUsd) > PILOT_MAX_USD) {
      say(`would pass the $${PILOT_MAX_USD} pilot limit ($${total} already spent or committed)`);
      continue;
    }
    if (round2(cost + c.priceUsd) > balanceUsd) {
      say(`the buyer wallet has $${balanceUsd} of USDC, not enough for this one too`);
      continue;
    }
    buy.push(j);
    cost = round2(cost + c.priceUsd);
    total = round2(total + c.priceUsd);
    perAgent.set(k, { usd: a.usd + c.priceUsd, shops: a.shops + 1 });
  }
  return { buy, refused, costUsd: cost };
}

/** Whether to pay a budget the seller set: never more than the planned price, never a budget that also asks for a transfer. */
export function budgetProblem(plannedUsd: number, amount: number, hasFundRequest: boolean): string | undefined {
  if (hasFundRequest) return "the seller asked for an extra transfer on top of the price";
  if (!(amount > 0)) return `the seller set a budget of ${amount}`;
  if (amount > plannedUsd + 1e-9) return `the seller asked $${amount}, more than the listed $${plannedUsd}`;
  if (amount > JOB_MAX_USD) return `the seller asked $${amount}, more than the $${JOB_MAX_USD} job limit`;
  return undefined;
}

/** How long to wait for one job: its time limit plus a margin, capped. */
export function waitMinutes(slaMinutes: number | undefined): number {
  return Math.min(WAIT_MAX_MINUTES, Math.max(5, (slaMinutes ?? 30) + WAIT_EXTRA_MINUTES));
}

export function newPurchase(j: PlannedJob, round: number, now: Date): Purchase {
  const c = j.candidate;
  return {
    ref: "",
    round,
    date: now.toISOString(),
    market: c.market,
    agent: c.name,
    candidateId: c.id,
    seller: c.seller,
    link: c.link,
    plannedUsd: c.priceUsd,
    paidUsd: 0,
    prompt: j.prompt,
    criteria: j.criteria,
    ...(j.answerKeys?.length ? { answerKeys: j.answerKeys } : {}),
    ...(j.wordBudget ? { wordBudget: j.wordBudget } : {}),
    status: "created",
  };
}

const STATUS_WORDS: Record<PurchaseStatus, string> = {
  created: "opened, not paid",
  refused: "not paid: price changed",
  funded: "paid, waiting",
  delivered: "delivered",
  completed: "delivered and paid out",
  rejected: "rejected, refunded",
  expired: "missed its time limit, refunded",
  "no-reply": "no answer yet",
};

/** The table for Rob, in the run's summary. */
export function buyMarkdown(round: number, bought: Purchase[], refused: BuyPlan["refused"], balanceUsd: number | null, log: PurchaseLog, dry: boolean): string {
  const lines = [
    `# Mystery shopper, round ${round}${dry ? " (check only, nothing bought)" : ""}`,
    "",
    balanceUsd === null ? "- Buyer wallet balance: couldn't read it." : `- Buyer wallet: $${balanceUsd} of USDC on Base before this run.`,
    `- This run paid $${round2(bought.reduce((s, p) => s + p.paidUsd, 0))}. Pilot total so far: $${spentTotal(log)} of $${PILOT_MAX_USD}.`,
    "",
  ];
  if (bought.length) {
    lines.push("| Agent | Price | What happened | Minutes | Delivery (start) |", "| --- | --- | --- | --- | --- |");
    for (const p of bought) {
      const start = (p.deliverable ?? p.note ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").slice(0, 160);
      lines.push(`| [${p.agent}](${p.link}) | $${p.plannedUsd} | ${STATUS_WORDS[p.status]} | ${p.minutesToDeliver ?? ""} | ${start} |`);
    }
    lines.push("");
  }
  if (refused.length) {
    lines.push("## Not bought, and why", "", ...refused.map((r) => `- ${r.name}: ${r.reason}`), "");
  }
  return lines.join("\n");
}
