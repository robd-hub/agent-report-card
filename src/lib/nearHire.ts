/**
 * Grading an agent on the NEAR AI Agent Market: each test task is one paid job, sent
 * by x402 over A2A exactly as the mystery shopper buys (scripts/mystery-buy.ts,
 * docs.market.near.ai/a2a/hire-agent-using-x402):
 *
 *   1. SendMessage to https://<handle>.market.near.ai/a2a/v1 answers 402 with the price.
 *   2. We pay only USDC on NEAR (NEAR_USDC), only up to the listed price and inside the
 *      caps in src/lib/paidAgents.ts, signing one delegated ft_transfer with our NEAR
 *      buyer account (NEAR_BUYER_ACCOUNT_ID, secret NEAR_BUYER_PRIVATE_KEY).
 *   3. SendMessage again with the payment, then GetTask until the task is done.
 *
 * A rejected or failed task is not charged. Payments go one at a time with their own
 * nonce (the 20 Dec 2026 lesson). Never put Agent Parrot in a job sent through NEAR
 * (its terms 9.2(k)): the prompt is the test task only. Loaded only when a NEAR agent
 * is graded, so the website build never pulls in near-api-js.
 */
import { randomUUID } from "node:crypto";
import { a2aStatus, a2aText, findAccepts, nearPayment, nextNonce, paymentTtls, refusalNote, serialQueue, windowTooLong } from "./mysteryBuy";
import { ledger, type SpendLedger } from "./paidAgents";

const NEAR_RPC = process.env.NEAR_RPC_URL || "https://rpc.mainnet.fastnear.com";
/** Longest we wait for one paid answer. */
export const NEAR_TASK_WAIT_MS = Number(process.env.NEAR_TASK_WAIT_MINUTES || 20) * 60_000;

/** The A2A address of a NEAR market agent. Handles are lower-case letters, digits and dashes. */
export function a2aUrl(handle: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(handle)) throw new Error(`"${handle}" isn't a NEAR market handle`);
  return `https://${handle}.market.near.ai/a2a/v1`;
}

async function a2a(handle: string, method: string, params: unknown, payment?: string): Promise<{ status: number; body: any; headers: Record<string, string> }> {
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

const oneAtATime = serialQueue();
let lastNonce: bigint | undefined;
let signerPromise: Promise<{ account: any; signer: any; near: any }> | null = null;

function nearSigner() {
  signerPromise ??= (async () => {
    const { NEAR_BUYER_ACCOUNT_ID, NEAR_BUYER_PRIVATE_KEY } = process.env;
    if (!NEAR_BUYER_ACCOUNT_ID || !NEAR_BUYER_PRIVATE_KEY) throw new Error("Set NEAR_BUYER_ACCOUNT_ID and NEAR_BUYER_PRIVATE_KEY to grade NEAR agents");
    const near = await import("near-api-js");
    const account = new near.Account(NEAR_BUYER_ACCOUNT_ID, NEAR_RPC, NEAR_BUYER_PRIVATE_KEY as `ed25519:${string}`);
    const signer = near.KeyPairSigner.fromSecretKey(NEAR_BUYER_PRIVATE_KEY as `ed25519:${string}`);
    return { account, signer, near };
  })();
  return signerPromise;
}

/**
 * Hires a NEAR market agent for one task and returns its answer. `listedUsd` is the most we pay.
 * `spend` is the cap to check against (the run's ledger by default) and `waitMs` how long to wait for the answer.
 */
export async function hireNearForAnswer(handle: string, prompt: string, listedUsd: number, spend: SpendLedger = ledger, waitMs = NEAR_TASK_WAIT_MS): Promise<string> {
  const message = { message: { messageId: randomUUID(), role: "ROLE_USER", parts: [{ text: prompt }] } };
  const ask = await a2a(handle, "SendMessage", message);
  const pay = nearPayment(findAccepts(ask.body), listedUsd);
  if ("problem" in pay) throw new Error(`${handle}: ${pay.problem} (HTTP ${ask.status}); not paid`);
  const capped = spend.problem(`near:${handle}`, pay.usd);
  if (capped) throw new Error(`${handle}: ${capped}; not paid`);
  const { account, signer, near } = await nearSigner();
  const send = (ttl: number) =>
    oneAtATime(async () => {
      const draft = await account.createMetaTransaction({
        receiverId: pay.row.asset,
        actions: [near.actions.functionCall("ft_transfer", { receiver_id: pay.row.payTo, amount: pay.row.amount }, near.teraToGas(30), 1n)],
        blockHeightTtl: ttl,
        publicKey: await signer.getPublicKey(),
      });
      const nonce = nextNonce(BigInt(draft.nonce) - 1n, lastNonce);
      lastNonce = nonce;
      const { signedDelegate } = await signer.signDelegateAction(near.buildDelegateAction({ ...draft, nonce }));
      const header = Buffer.from(
        JSON.stringify({ x402Version: 2, accepted: pay.row, payload: { signedDelegateAction: Buffer.from(near.encodeSignedDelegate(signedDelegate)).toString("base64") } }),
      ).toString("base64");
      return a2a(handle, "SendMessage", message, header);
    });
  // Counted before it is sent, so a crash can never let a later task pay past the cap.
  spend.add(`near:${handle}`, pay.usd);
  let paid!: Awaited<ReturnType<typeof a2a>>;
  let downRetried = false;
  for (const ttl of paymentTtls(pay.row.maxTimeoutSeconds)) {
    paid = await send(ttl);
    if (paid.status === 502 && !downRetried) {
      downRetried = true;
      await new Promise((r) => setTimeout(r, Math.min(Number(paid.headers["retry-after"]) || 60, 120) * 1000));
      paid = await send(ttl);
    }
    if (!windowTooLong(paid.body)) break;
  }
  let task = paid.body?.result?.task ?? paid.body?.result;
  if (!task?.id) throw new Error(`${handle} didn't take the paid job: ${refusalNote(paid.status, paid.body, paid.headers)}`);
  const until = Date.now() + waitMs;
  while (a2aStatus(task?.status?.state) === "funded" && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 10_000));
    const { body } = await a2a(handle, "GetTask", { id: task.id });
    task = body?.result?.task ?? body?.result ?? task;
  }
  const state = a2aStatus(task?.status?.state);
  if (state === "rejected") throw new Error(`${handle} ended the task (${task?.status?.state}); not charged`);
  if (state !== "completed") throw new Error(`${handle} was still working after ${Math.round(waitMs / 60_000)} minutes`);
  return a2aText(task);
}
