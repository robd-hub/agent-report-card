/**
 * Checks that a grade request was paid, one of two ways:
 *   - a USDC transfer on Base, to our address, of at least the price. Reads
 *     the public Base chain over JSON-RPC, so no key is needed.
 *   - a card payment through a Stripe Payment Link, identified by its
 *     checkout id (cs_live_...). Needs STRIPE_SECRET_KEY. Test-mode
 *     payments (cs_test_...) count only with STRIPE_ALLOW_TEST, and the bot
 *     never grades on them.
 *   - a Kite payment (kite:<tx>, or kite-testnet:<tx> which is never graded),
 *     read from the Kite chain the same way (checkKitePayment, src/lib/kite.ts).
 * Either way it must be recent and not already used for another request.
 */
import fs from "node:fs";
import path from "node:path";
import { amount, PAY_ADDRESS, usd } from "./links";
import { getSession, isTestSession, testAllowed } from "./stripe";
import { findKiteRef, kiteConfig } from "./kite";

/** Circle's native USDC on Base. */
export const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
/** keccak256("Transfer(address,address,uint256)") */
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** A payment must be no older than this when the request is checked. */
export const MAX_PAYMENT_AGE_DAYS = 14;

const PAYMENTS_FILE = path.join(process.cwd(), "data", "payments.json");

export interface PaymentRecord {
  tx: string;
  issue: number;
  agentId: string;
  amountUsd: number;
  from: string;
  date: string;
  /** GitHub login of whoever opened the request. */
  requester?: string;
  /** Set for payments in CCD on Concordium (amountUsd is then 0). */
  currency?: "CCD";
  amountCcd?: number;
  /** The agent's Concordium badge, when the request gave one. */
  badge?: string;
}

export function loadPayments(): PaymentRecord[] {
  if (!fs.existsSync(PAYMENTS_FILE)) return [];
  return JSON.parse(fs.readFileSync(PAYMENTS_FILE, "utf8")) as PaymentRecord[];
}

export function savePayment(record: PaymentRecord): void {
  const all = loadPayments();
  all.push(record);
  fs.writeFileSync(PAYMENTS_FILE, JSON.stringify(all, null, 2) + "\n");
}

/**
 * Pulls the payment out of whatever the requester pasted: a Base transaction
 * hash or Basescan link, or a Stripe checkout id from the card payment page.
 */
export function findTxHash(text: string): string | null {
  const m = text.match(/0x[0-9a-fA-F]{64}/);
  if (m) return m[0].toLowerCase();
  const card = text.match(/\bcs_(?:live|test)_[A-Za-z0-9]{10,200}\b/);
  return card ? card[0] : null;
}

export const isCardPayment = (ref: string) => ref.startsWith("cs_");

/** Confirms a Stripe checkout was paid, in US dollars, for at least the price. */
async function checkCardPayment(id: string, minUsd: number, now: Date): Promise<PaymentCheck> {
  if (!process.env.STRIPE_SECRET_KEY) return { ok: false, needsMaintainer: true, reason: "Card payments aren't switched on yet, so we couldn't check this one. The maintainer will look at it." };
  const test = isTestSession(id);
  if (test && !testAllowed()) return { ok: false, reason: "That's a Stripe test payment, not a real one." };
  const session = await getSession(id);
  if (!session) return { ok: false, reason: "Stripe doesn't know that payment code. Check you copied it in full." };
  if (session.payment_status !== "paid") return { ok: false, reason: "That card payment hasn't gone through yet." };
  if ((session.currency ?? "").toLowerCase() !== "usd") return { ok: false, reason: "That card payment wasn't in US dollars." };
  const amountUsd = (session.amount_total ?? 0) / 100;
  if (amountUsd + 1e-9 < minUsd) return { ok: false, reason: `That card payment was ${usd(amountUsd)}, but this request costs ${usd(minUsd)}.` };
  const paidAt = new Date((session.created ?? 0) * 1000);
  if ((now.getTime() - paidAt.getTime()) / 86_400_000 > MAX_PAYMENT_AGE_DAYS) return { ok: false, reason: `That payment is more than ${MAX_PAYMENT_AGE_DAYS} days old.` };
  return { ok: true, amountUsd, from: "card", paidAt, ...(test ? { test: true } : {}) };
}

export type PaymentCheck =
  | { ok: true; amountUsd: number; from: string; paidAt: Date; test?: boolean }
  | { ok: false; reason: string; alreadyUsed?: boolean; needsMaintainer?: boolean };

interface Log {
  address: string;
  topics: string[];
  data: string;
}
interface Receipt {
  status: string;
  blockNumber: string;
  logs: Log[];
}

type Rpc = (method: string, params: unknown[]) => Promise<unknown>;

export function baseRpc(url = process.env.BASE_RPC_URL || "https://mainnet.base.org"): Rpc {
  return async (method, params) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) throw new Error(`RPC returned ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(`RPC error: ${body.error.message}`);
    return body.result;
  };
}

const topicAddress = (topic: string) => "0x" + topic.slice(-40).toLowerCase();

/** Verifies the payment. `minUsd` is the price for this request. */
export async function checkPayment(tx: string, minUsd: number, rpc: Rpc = baseRpc(), now = new Date()): Promise<PaymentCheck> {
  const used = loadPayments().find((p) => p.tx === tx);
  if (used) return { ok: false, alreadyUsed: true, reason: `This payment was already used for request #${used.issue}.` };
  if (isCardPayment(tx)) return checkCardPayment(tx, minUsd, now);

  return checkTokenPayment(tx, minUsd, rpc, now, { chain: "Base", token: USDC_BASE, symbol: "USDC", decimals: 6, payTo: PAY_ADDRESS });
}

/** A stablecoin on one chain, paid to one address. */
export interface TokenRoute {
  /** Shown in messages, e.g. "Base" or "the Kite test network". */
  chain: string;
  token: string;
  symbol: string;
  decimals: number;
  payTo: string;
}

/** Reads a transaction's receipt and checks it sent `route`'s token to its address, recently, for at least `minUsd`. */
async function checkTokenPayment(tx: string, minUsd: number, rpc: Rpc, now: Date, route: TokenRoute): Promise<PaymentCheck> {
  const receipt = (await rpc("eth_getTransactionReceipt", [tx])) as Receipt | null;
  if (!receipt) return { ok: false, reason: `That transaction wasn't found on ${route.chain}. Check it's a ${route.chain} transaction and that it has confirmed.` };
  if (receipt.status !== "0x1") return { ok: false, reason: `That transaction failed on ${route.chain}, so no ${route.symbol} was sent.` };

  const to = route.payTo.toLowerCase();
  const token = route.token.toLowerCase();
  const transfers = receipt.logs.filter(
    (l) => l.address.toLowerCase() === token && l.topics[0]?.toLowerCase() === TRANSFER_TOPIC && l.topics[2] && topicAddress(l.topics[2]) === to,
  );
  if (transfers.length === 0) return { ok: false, reason: `That transaction doesn't send ${route.symbol} on ${route.chain} to ${route.payTo}.` };

  const units = transfers.reduce((sum, l) => sum + BigInt(l.data), 0n);
  // Whole cents are enough to compare with a price, without floating point on 18-decimal amounts.
  const cents = route.decimals >= 2 ? units / 10n ** BigInt(route.decimals - 2) : units * 10n ** BigInt(2 - route.decimals);
  const amountUsd = Number(cents) / 100;
  if (amountUsd + 1e-9 < minUsd) return { ok: false, reason: `That transaction sent ${amountUsd} ${route.symbol}, but this request costs ${amount(minUsd)} ${route.symbol}.` };

  const block = (await rpc("eth_getBlockByNumber", [receipt.blockNumber, false])) as { timestamp: string } | null;
  if (!block) return { ok: false, reason: "Couldn't read the block for that transaction. Please try again later." };
  const paidAt = new Date(Number(BigInt(block.timestamp)) * 1000);
  const ageDays = (now.getTime() - paidAt.getTime()) / 86_400_000;
  if (ageDays > MAX_PAYMENT_AGE_DAYS) return { ok: false, reason: `That payment is more than ${MAX_PAYMENT_AGE_DAYS} days old. Please send a new one.` };

  return { ok: true, amountUsd, from: topicAddress(transfers[0].topics[1]), paidAt };
}

/**
 * Checks a Kite payment written as `kite:<tx>` or `kite-testnet:<tx>` (what
 * POST /api/grade puts in the request after Pieverse settles it). Needs
 * KITE_PAY_TO, the address it must reach. A testnet payment comes back with
 * `test: true`: it is checked, never graded.
 */
export async function checkKitePayment(ref: string, minUsd: number, rpc?: Rpc, now = new Date(), env: Record<string, string | undefined> = process.env): Promise<PaymentCheck> {
  const found = findKiteRef(ref);
  if (!found) return { ok: false, reason: "That isn't a Kite payment reference (kite:0x… or kite-testnet:0x…)." };
  const used = loadPayments().find((p) => p.tx === found.ref);
  if (used) return { ok: false, alreadyUsed: true, reason: `This payment was already used for request #${used.issue}.` };
  const cfg = kiteConfig(env);
  if (!cfg) return { ok: false, needsMaintainer: true, reason: "Kite payments aren't switched on for the grading bot yet, so we couldn't check this one. The maintainer will look at it." };
  const { chain } = found;
  const check = await checkTokenPayment(found.tx, minUsd, rpc ?? baseRpc(chain.rpc), now, {
    chain: chain.name === "mainnet" ? "the Kite chain" : "the Kite test network",
    token: chain.asset,
    symbol: chain.symbol,
    decimals: chain.decimals,
    payTo: cfg.payTo,
  });
  return check.ok && chain.name === "testnet" ? { ...check, test: true } : check;
}
