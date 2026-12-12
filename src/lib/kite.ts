/**
 * Pay for a grade with Kite (Kite Agent Passport / x402 on the Kite chain).
 *
 * Off unless KITE_PAY_TO is set to a wallet address. When it is, the 402 that
 * POST /api/grade sends lists Kite as a second way to pay, next to USDC on
 * Base, in the x402 v2 PAYMENT-REQUIRED header. A Kite payment arrives in the
 * PAYMENT-SIGNATURE header (a signed EIP-3009 authorization) and is verified
 * and settled by Kite's facilitator partner Pieverse, not by our usual one.
 *
 * KITE_NETWORK picks the chain: "testnet" (the default; test pieUSD, no real
 * money) or "mainnet" (bridged USDC, USDC.e). Testnet payments are checked end
 * to end and never graded, like Stripe test payments.
 *
 * Chain constants come from the community kite-x402 templates (0xErnest/
 * kite-x402-rs, src/kite.rs), which mirror Kite's own TypeScript template.
 * Check them against Kite's Service Provider Guide before switching on mainnet.
 */

export interface KiteChain {
  name: "mainnet" | "testnet";
  /** CAIP-2 network id, as x402 v2 names networks. */
  network: string;
  rpc: string;
  asset: string;
  symbol: string;
  decimals: number;
  /** The token's EIP-712 domain; the facilitator checks signatures against it. */
  eip712: { name: string; version: string };
}

export const KITE_MAINNET: KiteChain = {
  name: "mainnet",
  network: "eip155:2366",
  rpc: "https://rpc.gokite.ai",
  asset: "0x7aB6f3ed87C42eF0aDb67Ed95090f8bF5240149e",
  symbol: "USDC.e",
  decimals: 6,
  eip712: { name: "Bridged USDC (Kite AI)", version: "2" },
};

export const KITE_TESTNET: KiteChain = {
  name: "testnet",
  network: "eip155:2368",
  rpc: "https://rpc-testnet.gokite.ai",
  asset: "0x38129cf4CE5E183eFF248F42A7D345Bb1B47621A",
  symbol: "pieUSD",
  decimals: 18,
  eip712: { name: "pieUSD", version: "1" },
};

/** Kite's facilitator. Keep the /v2: /verify and /settle are added to it. */
export const KITE_FACILITATOR_DEFAULT = "https://facilitator.pieverse.io/v2";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface KiteConfig {
  chain: KiteChain;
  payTo: string;
  facilitator: string;
}

/** Kite payments as configured now, or null while they're switched off. */
export function kiteConfig(env: Record<string, string | undefined> = process.env): KiteConfig | null {
  const payTo = (env.KITE_PAY_TO ?? "").trim();
  if (!ADDRESS.test(payTo)) return null;
  const chain = (env.KITE_NETWORK ?? "").trim().toLowerCase() === "mainnet" ? KITE_MAINNET : KITE_TESTNET;
  const facilitator = ((env.KITE_FACILITATOR_URL ?? "").trim() || KITE_FACILITATOR_DEFAULT).replace(/\/$/, "");
  return { chain, payTo, facilitator };
}

export const kiteChainByNetwork = (network: string): KiteChain | null =>
  network === KITE_MAINNET.network ? KITE_MAINNET : network === KITE_TESTNET.network ? KITE_TESTNET : null;

/** A USDC price in micro-units (6 decimals) as whole token units on `chain`, in exact integer maths. */
export function kiteAmount(priceMicro: string, chain: KiteChain): string {
  const micro = BigInt(priceMicro);
  return (chain.decimals >= 6 ? micro * 10n ** BigInt(chain.decimals - 6) : micro / 10n ** BigInt(6 - chain.decimals)).toString();
}

export interface KiteRequirements {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
}

/** The Kite entry for the x402 v2 `accepts` list. */
export function kiteRequirements(priceMicro: string, cfg: KiteConfig): KiteRequirements {
  return {
    scheme: "exact",
    network: cfg.chain.network,
    amount: kiteAmount(priceMicro, cfg.chain),
    asset: cfg.chain.asset,
    payTo: cfg.payTo,
    maxTimeoutSeconds: 300,
    extra: { ...cfg.chain.eip712 },
  };
}

/**
 * The Kite network a v2 payment is for, or null when it isn't a Kite payment.
 * x402 v2 clients echo the offer they chose in `accepted`.
 */
export function kiteNetworkOf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { accepted?: { network?: unknown }; network?: unknown };
  const network = typeof p.accepted?.network === "string" ? p.accepted.network : typeof p.network === "string" ? p.network : "";
  return kiteChainByNetwork(network) ? network : null;
}

async function kiteFacilitator<T>(cfg: KiteConfig, path: "verify" | "settle", paymentPayload: unknown, paymentRequirements: KiteRequirements): Promise<T> {
  const res = await fetch(`${cfg.facilitator}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }),
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`Kite facilitator ${path} returned ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!res.ok && !(body && typeof body === "object")) throw new Error(`Kite facilitator ${path} returned ${res.status}`);
  return body as T;
}

export const verifyKite = (cfg: KiteConfig, payload: unknown, req: KiteRequirements) =>
  kiteFacilitator<{ isValid: boolean; invalidReason?: string; payer?: string }>(cfg, "verify", payload, req);

export const settleKite = (cfg: KiteConfig, payload: unknown, req: KiteRequirements) =>
  kiteFacilitator<{ success: boolean; errorReason?: string; transaction?: string; network?: string; payer?: string }>(cfg, "settle", payload, req);

/** How a Kite payment is written in a grade request: `kite:<tx>` or `kite-testnet:<tx>`. */
export const kiteRef = (chain: KiteChain, tx: string) => `${chain.name === "mainnet" ? "kite" : "kite-testnet"}:${tx.toLowerCase()}`;

/** Finds a Kite payment written as `kite:0x…` or `kite-testnet:0x…` in what a requester pasted. */
export function findKiteRef(text: string): { ref: string; tx: string; chain: KiteChain } | null {
  const m = text.match(/\bkite(-testnet)?:(0x[0-9a-fA-F]{64})\b/i);
  if (!m) return null;
  const chain = m[1] ? KITE_TESTNET : KITE_MAINNET;
  return { ref: kiteRef(chain, m[2]), tx: m[2].toLowerCase(), chain };
}
