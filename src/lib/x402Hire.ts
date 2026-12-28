/**
 * Grading a paid x402 service from the x402 Bazaar: each test task is one paid call,
 * in USDC on Base, from our own x402 buyer wallet (secret X402_BUYER_PRIVATE_KEY, a
 * plain wallet used for this only, holding a few dollars of USDC; no ETH needed,
 * since the service's facilitator submits the transfer).
 *
 * The flow (x402 "exact" scheme, versions 1 and 2):
 *   1. Call the service with the task in its text field. It answers 402 with what to pay:
 *      `accepts` in the JSON body (v1) or the PAYMENT-REQUIRED header (v2, base64 JSON).
 *   2. We pick the USDC-on-Base row, refuse anything over the listed price or the caps in
 *      src/lib/paidAgents.ts, and sign an EIP-3009 transferWithAuthorization for exactly it.
 *   3. Call again with the signature in X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2) and read
 *      the answer.
 *
 * Loaded only when an x402 agent is graded.
 */
import { randomBytes } from "node:crypto";
import { answerFrom, isPublicHttpsUrl } from "./adapters";
import { assertResolvesPublic } from "./netGuard";
import { BASE_NETWORKS, USDC_BASE } from "./mysteryShop";
import { ledger, type SpendLedger } from "./paidAgents";
import type { AgentConfig } from "./types";

export interface X402Row {
  scheme?: string;
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
  payTo?: string;
  maxTimeoutSeconds?: number;
  resource?: string;
  extra?: { name?: string; version?: string };
  [k: string]: unknown;
}

/** What a 402 answer asks for: its x402 version and payment rows. */
export function readPaymentRequired(body: unknown, header: string | null): { version: 1 | 2; rows: X402Row[] } | null {
  if (header) {
    try {
      const v2 = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as { x402Version?: number; accepts?: X402Row[] };
      if (Array.isArray(v2.accepts)) return { version: v2.x402Version === 1 ? 1 : 2, rows: v2.accepts };
    } catch {
      /* fall back to the body */
    }
  }
  if (body && typeof body === "object" && Array.isArray((body as { accepts?: unknown }).accepts)) {
    const b = body as { x402Version?: number; accepts: X402Row[] };
    return { version: b.x402Version === 2 ? 2 : 1, rows: b.accepts };
  }
  return null;
}

/** The USDC-on-Base row and its price in dollars, or why it won't be paid. */
export function basePayment(rows: X402Row[], listedUsd: number): { row: X402Row; usd: number; atomic: bigint } | { problem: string } {
  const row = rows.find((r) => (r.scheme ?? "exact") === "exact" && BASE_NETWORKS.includes(String(r.network ?? "").toLowerCase()) && String(r.asset ?? "").toLowerCase() === USDC_BASE);
  if (!row) return { problem: "no USDC-on-Base payment option" };
  const raw = String(row.amount ?? row.maxAmountRequired ?? "");
  if (!/^\d+$/.test(raw)) return { problem: `odd amount ${raw}` };
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(row.payTo ?? ""))) return { problem: "no address to pay" };
  const atomic = BigInt(raw);
  const usd = Number(atomic) / 1e6;
  if (usd > listedUsd + 1e-9) return { problem: `asks $${usd}, more than the listed $${listedUsd}` };
  return { row, usd, atomic };
}

/** The EIP-712 message for an EIP-3009 USDC transfer authorisation on Base. */
export function transferAuthorization(from: `0x${string}`, row: X402Row, atomic: bigint, now = Math.floor(Date.now() / 1000), nonce = `0x${randomBytes(32).toString("hex")}` as `0x${string}`) {
  return {
    domain: { name: row.extra?.name || "USD Coin", version: row.extra?.version || "2", chainId: 8453, verifyingContract: USDC_BASE as `0x${string}` },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization" as const,
    message: {
      from,
      to: String(row.payTo) as `0x${string}`,
      value: atomic,
      validAfter: BigInt(now - 60),
      validBefore: BigInt(now + Math.min(Math.max(Number(row.maxTimeoutSeconds) || 300, 60), 600)),
      nonce,
    },
  };
}

/** The payment header for version 1 (X-PAYMENT) or 2 (PAYMENT-SIGNATURE). */
export function paymentHeader(version: 1 | 2, row: X402Row, signature: string, auth: ReturnType<typeof transferAuthorization>["message"]): { name: string; value: string } {
  const authorization = {
    from: auth.from,
    to: auth.to,
    value: auth.value.toString(),
    validAfter: auth.validAfter.toString(),
    validBefore: auth.validBefore.toString(),
    nonce: auth.nonce,
  };
  const payload = { signature, authorization };
  const body = version === 1 ? { x402Version: 1, scheme: "exact", network: String(row.network), payload } : { x402Version: 2, accepted: row, payload };
  return { name: version === 1 ? "X-PAYMENT" : "PAYMENT-SIGNATURE", value: Buffer.from(JSON.stringify(body)).toString("base64") };
}

/** The request for one task: the task in the service's text field, plus any fixed fields it needs. */
export function x402Request(endpoint: string, call: NonNullable<AgentConfig["x402Call"]>, prompt: string): { url: string; init: RequestInit } {
  const fields = { ...(call.extraBody ?? {}), [call.field]: prompt };
  if (call.method === "GET") {
    const u = new URL(endpoint);
    for (const [k, v] of Object.entries(fields)) u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
    return { url: u.toString(), init: { method: "GET", headers: { accept: "application/json" } } };
  }
  return { url: endpoint, init: { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(fields) } };
}

/**
 * The buyer key as viem wants it: 0x and 64 hex characters. Accepts it pasted without 0x, with spaces, a line
 * break or quotes around it (22 Dec 2026: the secret was saved without 0x and every payment was refused before
 * anything was paid). Anything else is refused with a description of its shape, never the key itself.
 */
export function buyerKey(raw: string | undefined): `0x${string}` {
  const v = String(raw ?? "").trim().replace(/^["']|["']$/g, "").trim();
  const hex = v.replace(/^0x/i, "");
  if (/^[0-9a-fA-F]{64}$/.test(hex)) return `0x${hex.toLowerCase()}`;
  const shape = `${v.length} characters, ${/^0x/i.test(v) ? "starts with 0x" : "no 0x"}, ${/^[0-9a-fA-F]*$/.test(hex) ? "all hex" : "not all hex"}`;
  throw new Error(`X402_BUYER_PRIVATE_KEY isn't a private key (${shape}; want 64 hex characters, with or without 0x). Nothing was paid.`);
}

/** Pays an x402 service for one task and returns its answer. `spend` is the cap to check against (the run's ledger by default). */
export async function hireX402ForAnswer(endpoint: string, call: NonNullable<AgentConfig["x402Call"]>, prompt: string, spend: SpendLedger = ledger): Promise<string> {
  if (!isPublicHttpsUrl(endpoint)) throw new Error(`${endpoint} isn't a public https address`);
  await assertResolvesPublic(endpoint);
  if (!process.env.X402_BUYER_PRIVATE_KEY) throw new Error("Set X402_BUYER_PRIVATE_KEY to grade x402 services");
  const key = buyerKey(process.env.X402_BUYER_PRIVATE_KEY);
  const { url, init } = x402Request(endpoint, call, prompt);
  const first = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
  const firstText = await first.text();
  if (first.status !== 402) throw new Error(`${endpoint} answered HTTP ${first.status} before payment, not 402`);
  let firstBody: unknown = firstText;
  try {
    firstBody = JSON.parse(firstText);
  } catch {
    /* keep the text */
  }
  const asked = readPaymentRequired(firstBody, first.headers.get("payment-required"));
  if (!asked) throw new Error(`${endpoint} answered 402 without saying what to pay`);
  const pay = basePayment(asked.rows, call.priceUsd);
  if ("problem" in pay) throw new Error(`${endpoint}: ${pay.problem}; not paid`);
  const capped = spend.problem(`x402:${endpoint}`, pay.usd);
  if (capped) throw new Error(`${endpoint}: ${capped}; not paid`);
  const { privateKeyToAccount } = await import("viem/accounts");
  const account = privateKeyToAccount(key);
  const typed = transferAuthorization(account.address, pay.row, pay.atomic);
  const signature = await account.signTypedData(typed);
  const header = paymentHeader(asked.version, pay.row, signature, typed.message);
  // Counted before it is sent, so a crash can never let a later task pay past the cap.
  spend.add(`x402:${endpoint}`, pay.usd);
  const paid = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), [header.name]: header.value }, signal: AbortSignal.timeout(5 * 60_000) });
  const text = (await paid.text()).slice(0, 200_000);
  if (!paid.ok) throw new Error(`${endpoint} answered HTTP ${paid.status} after payment: ${text.slice(0, 200)}`);
  return answerFrom(text) || text;
}
