import assert from "node:assert/strict";
import test from "node:test";
import { findKiteRef, KITE_MAINNET, KITE_TESTNET, kiteAmount, kiteConfig, kiteNetworkOf, kiteRef, kiteRequirements } from "../src/lib/kite";
import { checkKitePayment } from "../src/lib/payment";
import { encodeHeader, paymentRequiredV2, requirements } from "../src/lib/x402";
import { offer, POST } from "../src/server/grade";

const WALLET = "0x1111111111111111111111111111111111111111";
const TX = "0x" + "ab".repeat(32);
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const topic = (addr: string) => "0x" + addr.slice(2).toLowerCase().padStart(64, "0");

/** Runs `fn` with Kite payments switched on (or off, with null), then puts the environment back. */
async function withKite<T>(env: { KITE_PAY_TO?: string; KITE_NETWORK?: string } | null, fn: () => Promise<T> | T): Promise<T> {
  const saved = { KITE_PAY_TO: process.env.KITE_PAY_TO, KITE_NETWORK: process.env.KITE_NETWORK };
  delete process.env.KITE_PAY_TO;
  delete process.env.KITE_NETWORK;
  if (env) Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("Kite payments stay off until KITE_PAY_TO is a wallet address", () => {
  assert.equal(kiteConfig({}), null);
  assert.equal(kiteConfig({ KITE_PAY_TO: "not-an-address" }), null);
  const cfg = kiteConfig({ KITE_PAY_TO: WALLET });
  assert.equal(cfg?.chain, KITE_TESTNET, "testnet is the default");
  assert.equal(cfg?.facilitator, "https://facilitator.pieverse.io/v2");
  assert.equal(kiteConfig({ KITE_PAY_TO: WALLET, KITE_NETWORK: "mainnet" })?.chain, KITE_MAINNET);
});

test("prices convert to whole token units without rounding", () => {
  assert.equal(kiteAmount("10000000", KITE_MAINNET), "10000000"); // $10, 6 decimals
  assert.equal(kiteAmount("10000000", KITE_TESTNET), "10000000000000000000"); // $10, 18 decimals
  const req = kiteRequirements("10000000", kiteConfig({ KITE_PAY_TO: WALLET })!);
  assert.deepEqual(req, {
    scheme: "exact",
    network: "eip155:2368",
    amount: "10000000000000000000",
    asset: KITE_TESTNET.asset,
    payTo: WALLET,
    maxTimeoutSeconds: 300,
    extra: { name: "pieUSD", version: "1" },
  });
});

test("the 402 lists Kite next to Base only while switched on", async () => {
  const o = offer(10);
  const resource = "https://grader.designimp.com/api/grade";
  await withKite(null, () => {
    const off = paymentRequiredV2(resource, "pay", o, requirements(resource, o));
    assert.deepEqual(off.accepts.map((a) => a.network), ["eip155:8453"]);
  });
  await withKite({ KITE_PAY_TO: WALLET }, () => {
    const on = paymentRequiredV2(resource, "pay", o, requirements(resource, o));
    assert.deepEqual(on.accepts.map((a) => a.network), ["eip155:8453", "eip155:2368"]);
  });
});

test("Kite payments are recognised by network and by reference", () => {
  assert.equal(kiteNetworkOf({ accepted: { network: "eip155:2368" } }), "eip155:2368");
  assert.equal(kiteNetworkOf({ accepted: { network: "eip155:8453" } }), null);
  assert.equal(kiteNetworkOf(null), null);
  assert.equal(kiteRef(KITE_TESTNET, TX.toUpperCase().replace("0X", "0x")), `kite-testnet:${TX}`);
  assert.deepEqual(findKiteRef(`paid: kite-testnet:${TX}`), { ref: `kite-testnet:${TX}`, tx: TX, chain: KITE_TESTNET });
  assert.equal(findKiteRef(`kite:${TX}`)?.chain, KITE_MAINNET);
  assert.equal(findKiteRef(`https://basescan.org/tx/${TX}`), null);
});

/** A fake Kite RPC: one receipt sending `units` of `asset` to `to`, `ageDays` ago. */
function rpc(units: bigint, to = WALLET, asset = KITE_TESTNET.asset, ageDays = 1) {
  return async (method: string) => {
    if (method === "eth_getTransactionReceipt") {
      return { status: "0x1", blockNumber: "0x10", logs: [{ address: asset, topics: [TRANSFER, topic("0x2222222222222222222222222222222222222222"), topic(to)], data: "0x" + units.toString(16) }] };
    }
    return { timestamp: "0x" + Math.floor(Date.now() / 1000 - ageDays * 86400).toString(16) };
  };
}

test("the grading bot checks a Kite testnet payment and marks it as a test", async () => {
  const env = { KITE_PAY_TO: WALLET };
  const ok = await checkKitePayment(`kite-testnet:${TX}`, 10, rpc(10n * 10n ** 18n), new Date(), env);
  assert.deepEqual(ok.ok && { amountUsd: ok.amountUsd, test: ok.test }, { amountUsd: 10, test: true });

  const short = await checkKitePayment(`kite-testnet:${TX}`, 10, rpc(9n * 10n ** 18n), new Date(), env);
  assert.equal(short.ok, false);

  const elsewhere = await checkKitePayment(`kite-testnet:${TX}`, 10, rpc(10n * 10n ** 18n, "0x3333333333333333333333333333333333333333"), new Date(), env);
  assert.match(!elsewhere.ok ? elsewhere.reason : "", /doesn't send pieUSD/);

  const off = await checkKitePayment(`kite-testnet:${TX}`, 10, rpc(10n * 10n ** 18n), new Date(), {});
  assert.equal(!off.ok && off.needsMaintainer, true);
});

test("a Kite mainnet payment counts as real", async () => {
  const check = await checkKitePayment(`kite:${TX}`, 10, rpc(10_000_000n, WALLET, KITE_MAINNET.asset), new Date(), { KITE_PAY_TO: WALLET, KITE_NETWORK: "mainnet" });
  assert.equal(check.ok, true);
  assert.equal(check.ok && check.test, undefined);
});

test("POST /api/grade settles a Kite payment with Kite's facilitator and opens the request", async () => {
  const calls: string[] = [];
  let issueBody = "";
  const real = globalThis.fetch;
  const savedToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "test-token";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/verify")) return new Response(JSON.stringify({ isValid: true, payer: "0x2222" }));
    if (url.endsWith("/settle")) return new Response(JSON.stringify({ success: true, transaction: TX, network: "eip155:2368" }));
    if (url.includes("api.github.com")) {
      issueBody = JSON.parse(String(init?.body)).body;
      return new Response(JSON.stringify({ html_url: "https://github.com/robd-hub/agent-report-card/issues/999", number: 999 }), { status: 201 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  try {
    await withKite({ KITE_PAY_TO: WALLET }, async () => {
      const payment = { x402Version: 2, accepted: { network: "eip155:2368" }, payload: { signature: "0x00", authorization: {} } };
      const res = await POST(
        new Request("https://grader.designimp.com/api/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": encodeHeader(payment) },
          body: JSON.stringify({ agent: "https://example-kite-agent.com/ask", whatItDoes: "Answers questions about travel bookings." }),
        }),
      );
      assert.equal(res.status, 202);
      assert.ok(res.headers.get("PAYMENT-RESPONSE"));
    });
    assert.deepEqual(calls.slice(0, 2), ["https://facilitator.pieverse.io/v2/verify", "https://facilitator.pieverse.io/v2/settle"]);
    assert.match(issueBody, new RegExp(`kite-testnet:${TX}`));
  } finally {
    globalThis.fetch = real;
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

test("POST /api/grade refuses a Kite payment while Kite is off", async () => {
  const savedToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "test-token";
  try {
    await withKite(null, async () => {
      const payment = { x402Version: 2, accepted: { network: "eip155:2368" }, payload: {} };
      const res = await POST(
        new Request("https://grader.designimp.com/api/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": encodeHeader(payment) },
          body: JSON.stringify({ agent: "https://example-kite-agent.com/ask", whatItDoes: "Answers questions about travel bookings." }),
        }),
      );
      assert.equal(res.status, 402);
    });
  } finally {
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});
