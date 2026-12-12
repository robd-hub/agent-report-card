/**
 * Polly Mystery Shopper, round 1 buying (src/lib/mysteryBuy.ts). Workflow: mystery-buy.yml.
 *
 *   npx tsx scripts/mystery-buy.ts                  # check only: wallet balance and what would be bought
 *   MYSTERY_SHOP=1 CONFIRM=buy npx tsx scripts/mystery-buy.ts   # buys (only from the workflow, by hand)
 *
 * It takes the jobs Rob reviewed in data/mystery-shop/dry-run.json, keeps the
 * Virtuals ACP ones (NEAR buying comes later), checks every pilot limit against
 * data/mystery-shop/purchases.json and the buyer wallet's USDC balance, and then,
 * only with both switches on, hires each agent from our own Virtuals buyer agent:
 * it opens the job, pays the budget into escrow only if it is no more than the
 * listed price, waits for the delivery and records it. The job has no evaluator,
 * so the market releases the escrow on delivery; the shopper never rejects or
 * disputes a job. Judging the deliveries comes in a later step and never touches
 * a grade.
 *
 * Without both MYSTERY_SHOP=1 and CONFIRM=buy it never creates a job or pays.
 */
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, erc20Abi, formatUnits, http } from "viem";
import { base } from "viem/chains";
import { USDC_BASE, type DryRun } from "../src/lib/mysteryShop";
import {
  DELIVERY_KEEP_CHARS,
  budgetProblem,
  buyMarkdown,
  newPurchase,
  planBuys,
  waitMinutes,
  type Purchase,
  type PurchaseLog,
} from "../src/lib/mysteryBuy";

const OUT_DIR = path.join(process.cwd(), "data", "mystery-shop");
const LOG_FILE = path.join(OUT_DIR, "purchases.json");

function readLog(): PurchaseLog {
  try {
    return JSON.parse(fs.readFileSync(LOG_FILE, "utf8")) as PurchaseLog;
  } catch {
    return { purchases: [] };
  }
}

function saveLog(log: PurchaseLog) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2) + "\n");
}

async function usdcBalance(address: string): Promise<number> {
  const client = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL || undefined) });
  const raw = await client.readContract({ address: USDC_BASE as `0x${string}`, abi: erc20Abi, functionName: "balanceOf", args: [address as `0x${string}`] });
  return Math.floor(Number(formatUnits(raw, 6)) * 100) / 100;
}

function report(md: string) {
  console.log("\n" + md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

async function buy(jobs: DryRun["jobs"], round: number, log: PurchaseLog): Promise<Purchase[]> {
  const { ACP_BUYER_WALLET_ADDRESS, ACP_BUYER_WALLET_ID, ACP_BUYER_SIGNER_PRIVATE_KEY } = process.env;
  if (!ACP_BUYER_WALLET_ADDRESS || !ACP_BUYER_WALLET_ID || !ACP_BUYER_SIGNER_PRIVATE_KEY) {
    throw new Error("Set ACP_BUYER_WALLET_ADDRESS, ACP_BUYER_WALLET_ID and ACP_BUYER_SIGNER_PRIVATE_KEY");
  }
  // Loaded only when buying, so the check needs no Virtuals packages at run time.
  const { AcpAgent, AssetToken, PrivyAlchemyEvmProviderAdapter } = await import("@virtuals-protocol/acp-node-v2");
  const { base: acpBase } = await import("@account-kit/infra");
  const buyer = await AcpAgent.create({
    evmProvider: await PrivyAlchemyEvmProviderAdapter.create({
      walletAddress: ACP_BUYER_WALLET_ADDRESS as `0x${string}`,
      walletId: ACP_BUYER_WALLET_ID,
      signerPrivateKey: ACP_BUYER_SIGNER_PRIVATE_KEY,
      chains: [acpBase],
    }),
  });

  const open = new Map<string, { p: Purchase; done: () => void; started: number }>();
  const settle = (key: string) => {
    const o = open.get(key);
    if (!o) return;
    open.delete(key);
    o.done();
  };

  buyer.on("entry", async (session, entry) => {
    const key = `${session.chainId}-${session.jobId}`;
    const o = open.get(key);
    if (!o) return;
    const { p } = o;
    try {
      if (entry.kind === "message") {
        if (entry.contentType === "deliverable" && !p.deliverable) p.deliverable = entry.content.slice(0, DELIVERY_KEEP_CHARS);
        return;
      }
      const ev = entry.event;
      if (ev.type === "budget.set") {
        p.budgetUsd = ev.amount;
        const problem = budgetProblem(p.plannedUsd, ev.amount, !!ev.fundRequest);
        if (problem) {
          p.status = "refused";
          p.note = `${problem}; not paid, the job will lapse`;
          saveLog(log);
          settle(key);
          return;
        }
        await session.fund(AssetToken.usdc(ev.amount, session.chainId));
        p.paidUsd = ev.amount;
        p.status = "funded";
        saveLog(log);
        console.log(`${p.agent}: paid $${ev.amount} into escrow.`);
      } else if (ev.type === "job.submitted") {
        p.status = "delivered";
        p.deliverable = (ev.deliverable || p.deliverable || "").slice(0, DELIVERY_KEEP_CHARS);
        p.deliveredAt = new Date().toISOString();
        p.minutesToDeliver = Math.round((Date.now() - o.started) / 6000) / 10;
        saveLog(log);
        console.log(`${p.agent}: delivered after ${p.minutesToDeliver} minutes.`);
      } else if (ev.type === "job.completed") {
        p.status = "completed";
        saveLog(log);
        settle(key);
      } else if (ev.type === "job.rejected" || ev.type === "job.expired") {
        p.status = ev.type === "job.rejected" ? "rejected" : "expired";
        if (ev.type === "job.rejected") p.note = ev.reason.slice(0, 500);
        saveLog(log);
        settle(key);
      }
    } catch (e) {
      p.note = `error: ${(e as Error).message.slice(0, 300)}`;
      saveLog(log);
      console.error(`${p.agent}: ${p.note}`);
      settle(key);
    }
  });
  await buyer.start();

  const bought: Purchase[] = [];
  const waits: Promise<void>[] = [];
  for (const j of jobs) {
    const v = j.candidate.virtuals!;
    const p = newPurchase(j, round, new Date());
    // Recorded before the job exists, so it counts against the limits even if the run stops here.
    log.purchases.push(p);
    bought.push(p);
    saveLog(log);
    try {
      const jobId = await buyer.createJobByOfferingName(acpBase.id, v.offering, v.wallet, j.body);
      const key = `${acpBase.id}-${jobId}`;
      p.ref = `virtuals-${key}`;
      saveLog(log);
      console.log(`${p.agent}: opened job ${key}.`);
      const minutes = waitMinutes(v.slaMinutes);
      waits.push(
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (open.has(key)) {
              if (p.status === "created" || p.status === "funded") {
                p.note = `no ${p.status === "created" ? "price" : "delivery"} within ${minutes} minutes`;
                if (p.status === "created") p.status = "no-reply";
              }
              saveLog(log);
              settle(key);
            }
          }, minutes * 60_000);
          open.set(key, { p, started: Date.now(), done: () => (clearTimeout(timer), resolve()) });
        }),
      );
    } catch (e) {
      p.status = "refused";
      p.note = `couldn't open the job: ${(e as Error).message.slice(0, 300)}`;
      saveLog(log);
      console.error(`${p.agent}: ${p.note}`);
    }
  }
  await Promise.all(waits);
  await buyer.stop();
  return bought;
}

async function main() {
  const round = Number(process.env.ROUND || 1);
  if (round !== 1) throw new Error("Only round 1 is built: round 2 gets its own jobs later.");
  const live = process.env.MYSTERY_SHOP === "1" && process.env.CONFIRM === "buy";
  const only = process.env.ONLY?.split(",").map((s) => s.trim()).filter(Boolean);
  const plan = JSON.parse(fs.readFileSync(path.join(OUT_DIR, "dry-run.json"), "utf8")) as DryRun;
  const log = readLog();

  const wallet = process.env.ACP_BUYER_WALLET_ADDRESS;
  let balance: number | null = null;
  if (wallet) {
    try {
      balance = await usdcBalance(wallet);
    } catch (e) {
      console.error(`Couldn't read the buyer wallet's balance: ${(e as Error).message.slice(0, 200)}`);
    }
  } else console.error("ACP_BUYER_WALLET_ADDRESS isn't set, so the balance can't be read.");

  const { buy: toBuy, refused, costUsd } = planBuys(plan.jobs, log, round, balance ?? (live ? 0 : Number.POSITIVE_INFINITY), only);
  console.log(`Planned on ${plan.date.slice(0, 10)}: ${plan.jobs.length} jobs. This round would buy ${toBuy.length} for $${costUsd}.`);

  if (!live) {
    const would = toBuy.map((j) => newPurchase(j, round, new Date()));
    for (const p of would) p.note = "would buy";
    report(buyMarkdown(round, [], refused, balance, log, true) + (would.length ? `\nWould buy: ${would.map((p) => `${p.agent} ($${p.plannedUsd})`).join(", ")}, $${costUsd} in all.\n` : "\nWould buy nothing.\n"));
    return;
  }
  if (balance === null) throw new Error("Not buying: the buyer wallet's balance couldn't be read.");
  if (!toBuy.length) {
    report(buyMarkdown(round, [], refused, balance, log, false));
    return;
  }
  const bought = await buy(toBuy, round, log);
  saveLog(log);
  report(buyMarkdown(round, bought, refused, balance, log, false));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
