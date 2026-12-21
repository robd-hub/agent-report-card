/**
 * Polly Mystery Shopper, round 1 buying (Virtuals ACP and NEAR AI Agent Market). Pure logic:
 * which planned jobs may be bought, the purchase record, and the summary.
 * The network side is scripts/mystery-buy.ts (workflow mystery-buy.yml).
 *
 * Every limit is checked against the purchase record, data/mystery-shop/purchases.json,
 * before a job is created: a job counts at its planned price from the moment it
 * is created, so a crash can never let a later run spend past the limits.
 */
import type { MysteryVerdict } from "./mysteryJudge";
import { AGENT_MAX_USD, JOB_MAX_USD, PILOT_MAX_USD, SHOPS_PER_AGENT, jobProblem, type Market, type PlannedJob } from "./mysteryShop";

/** Markets this version can buy on. */
export const BUY_MARKETS: Market[] = ["virtuals", "near"];

/** Native USDC on NEAR (6 decimals); a NEAR x402 payment must be in it. */
export const NEAR_USDC = "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";

/** USDC each market's buyer wallet holds, as far as the run could read it. */
export type Balances = Partial<Record<Market, number>>;

/** Most of a delivery kept in the record. */
export const DELIVERY_KEEP_CHARS = 20_000;

/** A delivery as text for the record: objects as JSON, cut to DELIVERY_KEEP_CHARS; "" when there is none. */
export function deliveryText(d: unknown): string {
  if (d === null || d === undefined) return "";
  const text = typeof d === "string" ? d : JSON.stringify(d);
  return text.trim() ? text.slice(0, DELIVERY_KEEP_CHARS) : "";
}

/** A finished Virtuals purchase whose delivery text is still missing (read it from the market). */
export function needsVirtualsDelivery(p: Purchase): boolean {
  return p.market === "virtuals" && /^virtuals-\d+-\d+$/.test(p.ref) && (p.status === "completed" || p.status === "delivered") && !p.deliverable;
}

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
  /** "virtuals-8453-<jobId>" or "near-a2a-<taskId>" once the job exists. */
  ref: string;
  /** NEAR only: the agent's handle, to collect a late delivery with GetTask. */
  handle?: string;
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
  /** The judge pair's answer on the delivery (src/lib/mysteryJudge.ts), once judged. */
  verdict?: MysteryVerdict;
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
 * `balances` is each market's buyer wallet USDC; a market stops where its wallet runs out.
 */
export function planBuys(jobs: PlannedJob[], log: PurchaseLog, round: number, balances: Balances, only?: string[]): BuyPlan {
  const buy: PlannedJob[] = [];
  const refused: BuyPlan["refused"] = [];
  let total = spentTotal(log);
  let cost = 0;
  const costBy: Balances = {};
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
    if (c.market === "near" && !c.near?.handle) {
      say("no NEAR handle on the plan");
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
    const wallet = balances[c.market] ?? 0;
    if (round2((costBy[c.market] ?? 0) + c.priceUsd) > wallet) {
      say(`the ${c.market === "near" ? "NEAR" : "Virtuals"} buyer wallet has $${wallet} of USDC, not enough for this one too`);
      continue;
    }
    buy.push(j);
    cost = round2(cost + c.priceUsd);
    costBy[c.market] = round2((costBy[c.market] ?? 0) + c.priceUsd);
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

/** One payment option from a NEAR x402 "402 Payment Required" answer. */
export interface X402Row {
  scheme: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  [k: string]: unknown;
}

/** Finds the `accepts` list in a 402 answer, wherever the server put it (body, or a JSON-RPC error's data). */
export function findAccepts(body: unknown, depth = 0): X402Row[] | undefined {
  if (!body || typeof body !== "object" || depth > 4) return undefined;
  const o = body as Record<string, unknown>;
  if (Array.isArray(o.accepts)) return o.accepts as X402Row[];
  for (const v of Object.values(o)) {
    const found = findAccepts(v, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Picks the NEAR USDC row and says what it costs, or why it won't be paid. */
export function nearPayment(rows: X402Row[] | undefined, plannedUsd: number): { row: X402Row; usd: number } | { problem: string } {
  const row = rows?.find((r) => r.scheme === "exact" && String(r.network).startsWith("near:"));
  if (!row) return { problem: "no NEAR payment option in the agent's price answer" };
  if (row.asset !== NEAR_USDC) return { problem: `asks for payment in ${row.asset}, not USDC` };
  if (!/^\d+$/.test(String(row.amount))) return { problem: `odd amount ${row.amount}` };
  const usd = Number(row.amount) / 1e6;
  const problem = budgetProblem(plannedUsd, usd, false);
  return problem ? { problem } : { row, usd };
}

/** What a NEAR A2A task state means for the purchase. */
export function a2aStatus(state: string | undefined): PurchaseStatus | undefined {
  switch (state) {
    case "TASK_STATE_COMPLETED":
      return "completed";
    case "TASK_STATE_REJECTED":
    case "TASK_STATE_FAILED":
    case "TASK_STATE_CANCELED":
      return "rejected";
    case "TASK_STATE_SUBMITTED":
    case "TASK_STATE_WORKING":
      return "funded";
    default:
      return undefined;
  }
}

/** The text of a finished A2A task's artifacts. */
export function a2aText(task: { artifacts?: { parts?: { text?: string }[] }[] } | undefined): string {
  return (task?.artifacts ?? []).flatMap((a) => a.parts ?? []).map((p) => p.text ?? "").filter(Boolean).join("\n\n");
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
    ...(c.near?.handle ? { handle: c.near.handle } : {}),
    status: "created",
  };
}

const STATUS_WORDS: Record<PurchaseStatus, string> = {
  created: "opened, not paid",
  refused: "not bought",
  funded: "paid, waiting",
  delivered: "delivered",
  completed: "delivered and paid out",
  rejected: "rejected, refunded",
  expired: "missed its time limit, refunded",
  "no-reply": "no answer yet",
};

/** The table for Rob, in the run's summary. */
export function buyMarkdown(round: number, bought: Purchase[], refused: BuyPlan["refused"], balances: Balances, log: PurchaseLog, dry: boolean): string {
  const wallet = (m: Market, where: string) =>
    balances[m] === undefined ? `- ${where} buyer wallet: couldn't read it.` : `- ${where} buyer wallet: $${balances[m]} of USDC before this run.`;
  const lines = [
    `# Mystery shopper, round ${round}${dry ? " (check only, nothing bought)" : ""}`,
    "",
    wallet("virtuals", "Virtuals (Base)"),
    wallet("near", "NEAR"),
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

/**
 * The nonce for the next delegated NEAR payment: above the key's nonce on chain and above the last one
 * this run signed. Gaps are allowed, so a payment the market refused does not block the next one.
 */
export function nextNonce(chainNonce: bigint, last?: bigint): bigint {
  const fromChain = chainNonce + 1n;
  return last !== undefined && last >= fromChain ? last + 1n : fromChain;
}

/** Runs the jobs given to it one after another, in the order they arrive. */
export function serialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>) => {
    const run = tail.then(job, job);
    tail = run.catch(() => undefined);
    return run;
  };
}

const NOTE_HEADERS = ["x-payment-response", "payment-response", "www-authenticate", "x-payment-error", "cf-ray", "server"];

/**
 * Why the market refused a paid job, in a few hundred characters. A 402 answer repeats the price list
 * (`accepts`), which hid the real reason when the note was cut at 300 characters, so the list is dropped and
 * any other field (an `error`, a `reason`) is kept. An HTML error page is cut to its title and error code.
 */
export function refusalNote(status: number, body: unknown, headers: Record<string, string> = {}): string {
  let detail: string;
  if (typeof body === "string") {
    const title = /<title>([^<]*)<\/title>/i.exec(body)?.[1]?.trim();
    const code = /Error code\s*(\d+)/i.exec(body)?.[1];
    detail = title || code ? `HTML page${title ? ` "${title}"` : ""}${code ? `, error code ${code}` : ""}` : body.replace(/\s+/g, " ").slice(0, 300);
  } else if (body && typeof body === "object") {
    const { accepts, ...rest } = body as Record<string, unknown>;
    const extra = JSON.stringify(rest);
    detail = extra === "{}" ? (accepts ? "payment not accepted, price list sent again with no reason" : "empty answer") : extra.slice(0, 400);
  } else {
    detail = String(body).slice(0, 300);
  }
  const head = NOTE_HEADERS.filter((h) => headers[h]).map((h) => `${h}: ${headers[h].slice(0, 200)}`);
  return `HTTP ${status}, ${detail}${head.length ? ` (${head.join("; ")})` : ""}`;
}

/**
 * How long (in blocks) a delegated NEAR payment is signed to stay valid, longest first. The market's guide says
 * to use the row's `maxTimeoutSeconds`, but on 20 Dec 2026 it refused that as "timeout window exceeds max
 * timeout", so the shopper starts a little under it and steps down. The window should stay as long as the market
 * allows, in case the payment settles only when the task is done.
 */
export function paymentTtls(maxTimeoutSeconds?: number): number[] {
  const max = Math.max(30, Math.floor(maxTimeoutSeconds ?? 600));
  return [...new Set([0.9, 0.6, 0.3].map((f) => Math.max(20, Math.floor(max * f))))];
}

/** True when the market refused a NEAR payment because its window is longer than the row allows. */
export function windowTooLong(body: unknown): boolean {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.includes("timeout_window_exceeds_max_timeout");
}
