/**
 * Polly Mystery Shopper, round 1 buying (src/lib/mysteryBuy.ts). Workflow: mystery-buy.yml.
 *
 *   npx tsx scripts/mystery-buy.ts                  # check only: wallet balance and what would be bought
 *   MYSTERY_SHOP=1 CONFIRM=buy npx tsx scripts/mystery-buy.ts   # buys (only from the workflow, by hand)
 *
 * It takes the jobs Rob reviewed in data/mystery-shop/dry-run.json, checks every
 * pilot limit against data/mystery-shop/purchases.json and each market's buyer
 * wallet, and then, only with both switches on, buys:
 *
 * - Virtuals ACP, from our own Virtuals buyer agent: it opens the job, pays the
 *   budget into escrow only if it is no more than the listed price, waits for
 *   the delivery and records it. The job has no evaluator, so the market
 *   releases the escrow on delivery.
 * - NEAR AI Agent Market, by x402 over A2A (docs.market.near.ai/a2a/hire-agent-using-x402):
 *   it sends the job to <handle>.market.near.ai/a2a/v1, reads the 402 price, pays
 *   only USDC on NEAR and only up to the listed price, signing one delegated
 *   ft_transfer with our NEAR buyer account (a relayer pays gas; nothing is
 *   charged if the agent rejects or fails the task), then polls GetTask. A task
 *   still running when the run stops waiting is collected by later runs, which
 *   need no key. The brief is the job alone: it never names or links Agent
 *   Parrot (NEAR terms 9.2(k)).
 *
 * The shopper never rejects or disputes a job. Judging the deliveries comes in
 * a later step and never touches a grade.
 *
 * Without both MYSTERY_SHOP=1 and CONFIRM=buy it never creates a job or pays.
 * MARKETS (default "virtuals,near") limits which markets a buying run uses.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createPublicClient, erc20Abi, formatUnits, http } from "viem";
import { base } from "viem/chains";
import { USDC_BASE, type DryRun, type Market } from "../src/lib/mysteryShop";
import {
  BUY_MARKETS,
  DELIVERY_KEEP_CHARS,
  NEAR_USDC,
  a2aStatus,
  a2aText,
  budgetProblem,
  buyMarkdown,
  deliveryText,
  findAccepts,
  nearPayment,
  nextNonce,
  paymentTtls,
  refusalNote,
  windowTooLong,
  serialQueue,
  needsVirtualsDelivery,
  newPurchase,
  planBuys,
  waitMinutes,
  type Balances,
  type Purchase,
  type PurchaseLog,
} from "../src/lib/mysteryBuy";

const NEAR_RPC = process.env.NEAR_RPC_URL || "https://rpc.mainnet.fastnear.com";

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

async function nearUsdcBalance(accountId: string): Promise<number> {
  const { JsonRpcProvider } = await import("near-api-js");
  const provider = new JsonRpcProvider({ url: NEAR_RPC });
  const raw = await provider.callFunction({ contractId: NEAR_USDC, method: "ft_balance_of", args: { account_id: accountId } });
  return Math.floor((Number(raw ?? 0) / 1e6) * 100) / 100;
}

/**
 * Prints the NEAR buyer's last token transfers from the NearBlocks explorer, so a run log shows whether a
 * "paid" job's USDC really left the wallet. Reads only; a failure is printed and ignored.
 */
async function nearTransfers(accountId: string) {
  try {
    const res = await fetch(`https://api.nearblocks.io/v1/account/${encodeURIComponent(accountId)}/ft-txns?per_page=10`, {
      signal: AbortSignal.timeout(20_000),
    });
    const body: any = await res.json();
    const rows: any[] = body?.txns ?? [];
    console.log(`NEAR buyer's last ${rows.length} token transfers (NearBlocks):`);
    for (const t of rows) {
      const ft = t.ft ?? {};
      const amount = Number(t.delta_amount ?? t.amount ?? 0) / 10 ** Number(ft.decimals ?? 6);
      console.log(`- ${t.block_timestamp ? new Date(Number(BigInt(t.block_timestamp) / 1_000_000n)).toISOString() : "?"} ${ft.symbol ?? "?"} ${amount} ${t.cause ?? ""} with ${t.involved_account_id ?? "?"} (tx ${t.transaction_hash ?? "?"})`);
    }
  } catch (e) {
    console.error(`Couldn't read the NEAR buyer's transfers: ${(e as Error).message.slice(0, 200)}`);
  }
}

const a2aUrl = (handle: string) => `https://${handle}.market.near.ai/a2a/v1`;

async function a2a(
  handle: string,
  method: string,
  params: unknown,
  payment?: string,
): Promise<{ status: number; body: any; headers: Record<string, string> }> {
  const res = await fetch(a2aUrl(handle), {
    method: "POST",
    headers: { "content-type": "application/json", ...(payment ? { "X-PAYMENT": payment } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method, params }),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep the text */
  }
  return { status: res.status, body, headers: Object.fromEntries(res.headers.entries()) };
}

/** Applies a GetTask or SendMessage answer to the purchase. */
function applyTask(p: Purchase, task: any) {
  const status = a2aStatus(task?.status?.state);
  if (!status) return;
  p.status = status;
  if (status === "completed") {
    p.deliverable = a2aText(task).slice(0, DELIVERY_KEEP_CHARS);
    p.deliveredAt = new Date().toISOString();
    p.minutesToDeliver = Math.round((Date.now() - Date.parse(p.date)) / 6000) / 10;
  }
  if (status === "rejected") {
    // Nothing is charged when the task is rejected, fails or is cancelled.
    p.paidUsd = 0;
    p.note = `agent ended the task: ${task?.status?.state}`;
  }
}

/** Collects NEAR tasks a run stopped waiting for. Free, and needs no key. */
async function collectNear(log: PurchaseLog): Promise<Purchase[]> {
  const pending = log.purchases.filter((p) => p.market === "near" && p.status === "funded" && p.ref.startsWith("near-a2a-") && p.handle);
  for (const p of pending) {
    try {
      const { body } = await a2a(p.handle!, "GetTask", { id: p.ref.slice("near-a2a-".length) });
      applyTask(p, body?.result?.task ?? body?.result);
      console.log(`${p.agent}: ${p.status}.`);
    } catch (e) {
      console.error(`${p.agent}: couldn't check the task: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  if (pending.length) saveLog(log);
  return pending;
}

async function buyNear(jobs: DryRun["jobs"], round: number, log: PurchaseLog): Promise<Purchase[]> {
  const { NEAR_BUYER_ACCOUNT_ID, NEAR_BUYER_PRIVATE_KEY } = process.env;
  if (!NEAR_BUYER_ACCOUNT_ID || !NEAR_BUYER_PRIVATE_KEY) throw new Error("Set NEAR_BUYER_ACCOUNT_ID and NEAR_BUYER_PRIVATE_KEY");
  const { Account, KeyPairSigner, actions, buildDelegateAction, encodeSignedDelegate, teraToGas } = await import("near-api-js");
  const account = new Account(NEAR_BUYER_ACCOUNT_ID, NEAR_RPC, NEAR_BUYER_PRIVATE_KEY as `ed25519:${string}`);
  const signer = KeyPairSigner.fromSecretKey(NEAR_BUYER_PRIVATE_KEY as `ed25519:${string}`);
  // Payments go one at a time, each with its own nonce. On 20 Dec 2026 nine jobs paid side by side all
  // signed the same nonce (chain nonce + 1), so the market refused every payment (HTTP 402).
  const oneAtATime = serialQueue();
  let lastNonce: bigint | undefined;
  const bought: Purchase[] = [];
  const waits = jobs.map(async (j) => {
    const handle = j.candidate.near!.handle;
    const p = newPurchase(j, round, new Date());
    // Recorded before anything is sent, so it counts against the limits even if the run stops here.
    log.purchases.push(p);
    bought.push(p);
    saveLog(log);
    const message = { message: { messageId: randomUUID(), role: "ROLE_USER", parts: [{ text: j.prompt }] } };
    try {
      const ask = await a2a(handle, "SendMessage", message);
      const pay = nearPayment(findAccepts(ask.body), p.plannedUsd);
      if ("problem" in pay) {
        p.status = "refused";
        p.note = `${pay.problem} (HTTP ${ask.status}); not paid`;
        saveLog(log);
        return;
      }
      p.budgetUsd = pay.usd;
      let paidNonce = "";
      // The market refuses a delegate valid for longer than it allows ("timeout window exceeds max timeout",
      // 20 Dec 2026), so a refused window is tried again shorter; an agent whose server is down (HTTP 502 with
      // retry-after) is tried once more after the wait. A refused payment is never charged.
      const send = (ttl: number) =>
        oneAtATime(async () => {
          const draft = await account.createMetaTransaction({
            receiverId: pay.row.asset,
            actions: [actions.functionCall("ft_transfer", { receiver_id: pay.row.payTo, amount: pay.row.amount }, teraToGas(30), 1n)],
            blockHeightTtl: ttl,
            publicKey: await signer.getPublicKey(),
          });
          const nonce = nextNonce(BigInt(draft.nonce) - 1n, lastNonce);
          lastNonce = nonce;
          paidNonce = `${nonce} (chain ${BigInt(draft.nonce) - 1n}, ttl ${ttl} blocks)`;
          const { signedDelegate } = await signer.signDelegateAction(buildDelegateAction({ ...draft, nonce }));
          const header = Buffer.from(
            JSON.stringify({ x402Version: 2, accepted: pay.row, payload: { signedDelegateAction: Buffer.from(encodeSignedDelegate(signedDelegate)).toString("base64") } }),
          ).toString("base64");
          return a2a(handle, "SendMessage", message, header);
        });
      let paid!: Awaited<ReturnType<typeof a2a>>;
      let downRetried = false;
      for (const ttl of paymentTtls(pay.row.maxTimeoutSeconds)) {
        paid = await send(ttl);
        if (paid.status === 502 && !downRetried) {
          downRetried = true;
          const wait = Math.min(Number(paid.headers["retry-after"]) || 60, 120);
          console.log(`${p.agent}: the agent's server answered 502, trying once more in ${wait} seconds.`);
          await new Promise((r) => setTimeout(r, wait * 1000));
          paid = await send(ttl);
        }
        if (!windowTooLong(paid.body)) break;
        console.log(`${p.agent}: payment window of ${ttl} blocks refused as too long; trying a shorter one.`);
      }
      const task = paid.body?.result?.task ?? paid.body?.result;
      if (!task?.id) {
        p.status = "refused";
        p.note = `the agent didn't take the paid job: ${refusalNote(paid.status, paid.body, paid.headers)}`;
        saveLog(log);
        // The whole answer goes to the run log (no keys in it: only the market's reply and the nonce we used).
        console.error(`${p.agent}: paid job refused, nonce ${paidNonce}. HTTP ${paid.status}, headers ${JSON.stringify(paid.headers)}`);
        console.error(`${p.agent}: body ${typeof paid.body === "string" ? paid.body.slice(0, 3000) : JSON.stringify(paid.body).slice(0, 3000)}`);
        return;
      }
      p.ref = `near-a2a-${task.id}`;
      p.status = "funded";
      p.paidUsd = pay.usd;
      applyTask(p, task);
      saveLog(log);
      console.log(`${p.agent}: paid $${pay.usd}, task ${task.id} is ${p.status}.`);
      const until = Date.now() + waitMinutes(j.candidate.near!.slaSeconds ? j.candidate.near!.slaSeconds / 60 : undefined) * 60_000;
      while (p.status === "funded" && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 10_000));
        const { body } = await a2a(handle, "GetTask", { id: task.id });
        applyTask(p, body?.result?.task ?? body?.result);
      }
      if (p.status === "funded") p.note = "still working when this run stopped waiting; a later run collects it";
      saveLog(log);
    } catch (e) {
      if (p.status === "created") p.status = "refused";
      p.note = `error: ${(e as Error).message.slice(0, 300)}`;
      saveLog(log);
      console.error(`${p.agent}: ${p.note}`);
    }
  });
  await Promise.all(waits);
  return bought;
}

/**
 * An error's message without the long signed request body, plus the server's
 * own details and causes (viem keeps the RPC server's reason in `details`).
 */
function errorText(e: unknown, full = false): string {
  const parts: string[] = [];
  let cur: any = e;
  for (let i = 0; cur && i < 5; i++, cur = cur.cause) {
    const msg = String(cur.shortMessage ?? cur.message ?? cur)
      .split("\n")
      .filter((l) => !/^\s*Request body:/.test(l))
      .join(full ? "\n" : " ");
    parts.push(msg.replace(/\s+$/, ""));
    if (cur.details) parts.push(`details: ${cur.details}`);
    if (cur.code !== undefined) parts.push(`code: ${cur.code}`);
  }
  return [...new Set(parts)].join(full ? "\n" : " | ");
}

function report(md: string) {
  console.log("\n" + md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

function virtualsKeysSet(): boolean {
  const { ACP_BUYER_WALLET_ADDRESS, ACP_BUYER_WALLET_ID, ACP_BUYER_SIGNER_PRIVATE_KEY } = process.env;
  return !!(ACP_BUYER_WALLET_ADDRESS && ACP_BUYER_WALLET_ID && ACP_BUYER_SIGNER_PRIVATE_KEY);
}

/** Our Virtuals buyer agent. Loaded only when needed, so a check needs no Virtuals packages at run time. */
async function virtualsBuyer() {
  if (!virtualsKeysSet()) throw new Error("Set ACP_BUYER_WALLET_ADDRESS, ACP_BUYER_WALLET_ID and ACP_BUYER_SIGNER_PRIVATE_KEY");
  const { AcpAgent, AssetToken, PrivyAlchemyEvmProviderAdapter } = await import("@virtuals-protocol/acp-node-v2");
  const { base: acpBase } = await import("@account-kit/infra");
  const buyer = await AcpAgent.create({
    evmProvider: await PrivyAlchemyEvmProviderAdapter.create({
      walletAddress: process.env.ACP_BUYER_WALLET_ADDRESS as `0x${string}`,
      walletId: process.env.ACP_BUYER_WALLET_ID!,
      signerPrivateKey: process.env.ACP_BUYER_SIGNER_PRIVATE_KEY!,
      chains: [acpBase],
    }),
  });
  return { buyer, AssetToken, acpBase };
}

/**
 * A job with no evaluator completes on delivery and never sends job.submitted,
 * so the delivery has to be read from the market. Fills in finished Virtuals
 * purchases that have no delivery text yet. Reads only: it never pays.
 */
async function collectVirtuals(log: PurchaseLog): Promise<Purchase[]> {
  const todo = log.purchases.filter(needsVirtualsDelivery);
  if (!todo.length) return [];
  if (!virtualsKeysSet()) {
    console.error(`${todo.length} Virtuals purchase(s) have no delivery text yet; the buyer keys aren't set, so they can't be read.`);
    return [];
  }
  const { buyer } = await virtualsBuyer();
  const got: Purchase[] = [];
  for (const p of todo) {
    const [, chainId, jobId] = p.ref.split("-");
    try {
      const job = await buyer.getApi().getJob(Number(chainId), jobId);
      const text = deliveryText(job?.deliverable);
      if (!text) {
        console.log(`${p.agent}: the market has no delivery for job ${chainId}-${jobId}.`);
        continue;
      }
      p.deliverable = text;
      p.deliveredAt ??= new Date().toISOString();
      saveLog(log);
      got.push(p);
      console.log(`${p.agent}: read the delivery for job ${chainId}-${jobId} (${text.length} characters).`);
    } catch (e) {
      console.error(`${p.agent}: couldn't read job ${chainId}-${jobId}: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return got;
}

async function buyVirtuals(jobs: DryRun["jobs"], round: number, log: PurchaseLog): Promise<Purchase[]> {
  const { buyer, AssetToken, acpBase } = await virtualsBuyer();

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
        if (entry.contentType === "deliverable" && !p.deliverable) p.deliverable = deliveryText(entry.content);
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
        p.deliverable = deliveryText(ev.deliverable) || p.deliverable || "";
        p.deliveredAt = new Date().toISOString();
        p.minutesToDeliver = Math.round((Date.now() - o.started) / 6000) / 10;
        saveLog(log);
        console.log(`${p.agent}: delivered after ${p.minutesToDeliver} minutes.`);
      } else if (ev.type === "job.completed") {
        p.status = "completed";
        // With no evaluator the job completes on delivery and job.submitted never fires: read the delivery from the market.
        if (!p.deliverable) {
          try {
            p.deliverable = deliveryText((await session.fetchJob()).deliverable) || undefined;
          } catch (e) {
            p.note = `delivered, but the delivery couldn't be read: ${(e as Error).message.slice(0, 200)}`;
          }
        }
        if (!p.deliveredAt) {
          p.deliveredAt = new Date().toISOString();
          p.minutesToDeliver = Math.round((Date.now() - o.started) / 6000) / 10;
        }
        if (p.deliverable) console.log(`${p.agent}: delivered after ${p.minutesToDeliver} minutes.`);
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
      p.note = `couldn't open the job: ${errorText(e).slice(0, 500)}`;
      saveLog(log);
      console.error(`${p.agent}: couldn't open the job. Full error:\n${errorText(e, true)}`);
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

  const markets = (process.env.MARKETS?.split(",").map((m) => m.trim()).filter(Boolean) as Market[] | undefined) ?? BUY_MARKETS;

  // Deliveries a run stopped waiting for come first, so the record is current before the limits are checked.
  const collected = [...(await collectVirtuals(log)), ...(await collectNear(log))];

  const balances: Balances = {};
  const read = async (m: Market, who: string | undefined, how: (a: string) => Promise<number>) => {
    if (!who) return console.error(`No ${m} buyer account is set, so its balance can't be read.`);
    try {
      balances[m] = await how(who);
    } catch (e) {
      console.error(`Couldn't read the ${m} buyer wallet's balance: ${(e as Error).message.slice(0, 200)}`);
    }
  };
  await Promise.all([
    read("virtuals", process.env.ACP_BUYER_WALLET_ADDRESS, usdcBalance),
    read("near", process.env.NEAR_BUYER_ACCOUNT_ID, nearUsdcBalance),
  ]);

  if (process.env.NEAR_BUYER_ACCOUNT_ID && markets.includes("near")) await nearTransfers(process.env.NEAR_BUYER_ACCOUNT_ID);

  const jobs = plan.jobs.filter((j) => markets.includes(j.candidate.market));
  // A check with an unreadable wallet still shows what it would buy; a real run never guesses a balance.
  const assumed: Balances = live ? balances : Object.fromEntries(BUY_MARKETS.map((m) => [m, balances[m] ?? Number.POSITIVE_INFINITY]));
  const { buy: toBuy, refused, costUsd } = planBuys(jobs, log, round, assumed, only);
  console.log(`Planned on ${plan.date.slice(0, 10)}: ${jobs.length} jobs on ${markets.join(", ")}. This round would buy ${toBuy.length} for $${costUsd}.`);

  if (!live) {
    const would = toBuy.map((j) => `${j.candidate.name} ($${j.candidate.priceUsd})`);
    report(buyMarkdown(round, collected, refused, balances, log, true) + (would.length ? `\nWould buy: ${would.join(", ")}, $${costUsd} in all.\n` : "\nWould buy nothing.\n"));
    return;
  }
  if (!toBuy.length) {
    report(buyMarkdown(round, collected, refused, balances, log, false));
    return;
  }
  const [v, n] = await Promise.all([
    toBuy.some((j) => j.candidate.market === "virtuals") ? buyVirtuals(toBuy.filter((j) => j.candidate.market === "virtuals"), round, log) : [],
    toBuy.some((j) => j.candidate.market === "near") ? buyNear(toBuy.filter((j) => j.candidate.market === "near"), round, log) : [],
  ]);
  saveLog(log);
  report(buyMarkdown(round, [...collected, ...v, ...n], refused, balances, log, false));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
