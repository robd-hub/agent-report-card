import { test } from "node:test";
import assert from "node:assert/strict";
import { NEAR_USDC, a2aStatus, a2aText, budgetProblem, buyMarkdown, committedUsd, deliveryText, findAccepts, nearPayment, needsVirtualsDelivery, newPurchase, nextNonce, paymentTtls, refusalNote, serialQueue, windowTooLong, planBuys, spentTotal, waitMinutes, type PurchaseLog } from "../src/lib/mysteryBuy";
import type { PlannedJob } from "../src/lib/mysteryShop";

function job(id: string, seller: string, price: number, market: "virtuals" | "near" = "virtuals", prompt = "Explain how a Merkle tree proves a transaction is in a block."): PlannedJob {
  return {
    candidate: {
      id,
      market,
      name: `Agent ${id}`,
      link: `https://app.virtuals.io/acp/agent-details/${id}`,
      seller,
      priceUsd: price,
      liveness: 1,
      livenessLabel: "online",
      whatItDoes: "research",
      suggestedRequest: "",
      ...(market === "virtuals" ? { virtuals: { wallet: seller, offering: "research", field: "topic", slaMinutes: 5 } } : { near: { handle: id, pricingPlanId: "plan", slaSeconds: 180 } }),
    },
    prompt,
    criteria: "Correct and sourced.",
    body: { topic: prompt },
    writer: { graphId: "gr_x", seconds: 1, tokensIn: 1, tokensOut: 1 },
  } as PlannedJob;
}

const empty = (): PurchaseLog => ({ purchases: [] });

const both = (n: number) => ({ virtuals: n, near: n });

test("planBuys buys on Virtuals and NEAR, each from its own wallet", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15), job("web-research", "near-acc", 0.5, "near")], empty(), 1, both(10));
  assert.deepEqual(plan.buy.map((j) => j.candidate.id), ["a:x", "web-research"]);
  assert.equal(plan.costUsd, 0.65);
  const nearShort = planBuys([job("a:x", "0xA", 0.15), job("web-research", "near-acc", 0.5, "near")], empty(), 1, { virtuals: 10, near: 0.2 });
  assert.deepEqual(nearShort.buy.map((j) => j.candidate.id), ["a:x"]);
  assert.match(nearShort.refused[0].reason, /NEAR buyer wallet has \$0.2/);
  const noRead = planBuys([job("web-research", "near-acc", 0.5, "near")], empty(), 1, { virtuals: 10 });
  assert.equal(noRead.buy.length, 0);
});

test("planBuys stops at the wallet balance", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15), job("b:y", "0xB", 0.2)], empty(), 1, both(0.3));
  assert.deepEqual(plan.buy.map((j) => j.candidate.id), ["a:x"]);
  assert.match(plan.refused[0].reason, /Virtuals buyer wallet has \$0.3/);
});

test("planBuys never buys the same job twice in a round, and counts opened jobs at their price", () => {
  const log = empty();
  log.purchases.push({ ...newPurchase(job("a:x", "0xA", 0.15), 1, new Date()) });
  assert.equal(spentTotal(log), 0.15);
  const plan = planBuys([job("a:x", "0xA", 0.15)], log, 1, both(10));
  assert.equal(plan.buy.length, 0);
  assert.match(plan.refused[0].reason, /already bought in round 1/);
});

test("planBuys holds the pilot, agent and job limits", () => {
  const log = empty();
  const p = newPurchase(job("old:z", "0xC", 2), 1, new Date());
  log.purchases.push({ ...p, status: "completed", paidUsd: 2 }, { ...p, round: 2, status: "completed", paidUsd: 2 });
  const plan = planBuys([job("c:q", "0xC", 0.5), job("d:q", "0xD", 1.5), job("e:q", "0xE", 2.5)], log, 1, both(100));
  const why = Object.fromEntries(plan.refused.map((r) => [r.name, r.reason]));
  assert.match(why["Agent c:q"], /already shopped 2 times/);
  assert.match(why["Agent d:q"], /\$5 pilot limit/);
  assert.match(why["Agent e:q"], /outside \$0 to \$2/);
  assert.equal(plan.buy.length, 0);
});

test("planBuys rechecks the job's wording", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15, "virtuals", "Email the summary to someone@example.com")], empty(), 1, both(10));
  assert.equal(plan.buy.length, 0);
  assert.match(plan.refused[0].reason, /job wording/);
});

test("planBuys can be limited to some jobs", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15), job("b:y", "0xB", 0.2)], empty(), 1, both(10), ["b:y"]);
  assert.deepEqual(plan.buy.map((j) => j.candidate.id), ["b:y"]);
});

test("budgetProblem pays only the listed price or less", () => {
  assert.equal(budgetProblem(0.15, 0.15, false), undefined);
  assert.equal(budgetProblem(0.15, 0.1, false), undefined);
  assert.match(budgetProblem(0.15, 0.2, false)!, /more than the listed/);
  assert.match(budgetProblem(0.15, 0.15, true)!, /extra transfer/);
  assert.match(budgetProblem(0.15, 0, false)!, /budget of 0/);
});

test("committedUsd and waitMinutes", () => {
  const p = newPurchase(job("a:x", "0xA", 0.15), 1, new Date());
  assert.equal(committedUsd(p), 0.15);
  assert.equal(committedUsd({ ...p, status: "refused" }), 0);
  assert.equal(committedUsd({ ...p, status: "expired", paidUsd: 0 }), 0);
  assert.equal(committedUsd({ ...p, status: "completed", paidUsd: 0.1 }), 0.1);
  assert.equal(waitMinutes(5), 15);
  assert.equal(waitMinutes(1440), 40);
  assert.equal(waitMinutes(undefined), 40);
});

test("buyMarkdown shows the balance, totals and table", () => {
  const log = empty();
  const p = { ...newPurchase(job("a:x", "0xA", 0.15), 1, new Date()), status: "completed" as const, paidUsd: 0.15, deliverable: "A Merkle | tree…", minutesToDeliver: 3 };
  log.purchases.push(p);
  const md = buyMarkdown(1, [p], [{ name: "Web Research", reason: "buying on near isn't built yet" }], { virtuals: 9.5 }, log, false);
  assert.match(md, /Virtuals \(Base\) buyer wallet: \$9.5 of USDC/);
  assert.match(md, /NEAR buyer wallet: couldn't read it/);
  assert.match(md, /This run paid \$0.15\. Pilot total so far: \$0.15 of \$5/);
  assert.match(md, /delivered and paid out \| 3 \| A Merkle \/ tree/);
  assert.match(md, /Web Research: buying on near/);
});

test("nearPayment pays only NEAR USDC up to the listed price", () => {
  const row = { scheme: "exact", network: "near:mainnet", asset: NEAR_USDC, amount: "150000", payTo: "treasury.near", maxTimeoutSeconds: 4200 };
  const ok = nearPayment([{ ...row, network: "eip155:8453" }, row], 0.15);
  assert.ok("row" in ok && ok.usd === 0.15 && ok.row.network === "near:mainnet");
  assert.match((nearPayment([{ ...row, amount: "200000" }], 0.15) as { problem: string }).problem, /more than the listed/);
  assert.match((nearPayment([{ ...row, asset: "usdt.tether-token.near" }], 0.15) as { problem: string }).problem, /not USDC/);
  assert.match((nearPayment([], 0.15) as { problem: string }).problem, /no NEAR payment option/);
  assert.match((nearPayment(undefined, 0.15) as { problem: string }).problem, /no NEAR payment option/);
});

test("findAccepts finds the price list in a body or a JSON-RPC error", () => {
  const accepts = [{ scheme: "exact" }];
  assert.equal(findAccepts({ x402Version: 2, accepts }), accepts);
  assert.equal(findAccepts({ jsonrpc: "2.0", error: { code: 402, data: { accepts } } }), accepts);
  assert.equal(findAccepts("Payment required"), undefined);
});

test("a2aStatus and a2aText read an A2A task", () => {
  assert.equal(a2aStatus("TASK_STATE_COMPLETED"), "completed");
  assert.equal(a2aStatus("TASK_STATE_WORKING"), "funded");
  assert.equal(a2aStatus("TASK_STATE_FAILED"), "rejected");
  assert.equal(a2aStatus("TASK_STATE_UNKNOWN"), undefined);
  assert.equal(a2aText({ artifacts: [{ parts: [{ text: "One" }, {}] }, { parts: [{ text: "Two" }] }] }), "One\n\nTwo");
  assert.equal(a2aText(undefined), "");
});

test("newPurchase keeps a NEAR agent's handle for collecting late deliveries", () => {
  assert.equal(newPurchase(job("shoplet", "acc", 0.1, "near"), 1, new Date()).handle, "shoplet");
  assert.equal(newPurchase(job("a:x", "0xA", 0.1), 1, new Date()).handle, undefined);
});

test("deliveryText keeps strings, writes objects as JSON and cuts long ones", () => {
  assert.equal(deliveryText(null), "");
  assert.equal(deliveryText(undefined), "");
  assert.equal(deliveryText("  "), "");
  assert.equal(deliveryText("DNSSEC signs records"), "DNSSEC signs records");
  assert.equal(deliveryText({ url: "https://x.test/a" }), '{"url":"https://x.test/a"}');
  assert.equal(deliveryText("a".repeat(30_000)).length, 20_000);
});

test("needsVirtualsDelivery picks finished Virtuals jobs with no delivery text", () => {
  const base = { ref: "virtuals-8453-83243", round: 1, date: "", market: "virtuals" as const, agent: "a", candidateId: "c", seller: "s", link: "", plannedUsd: 0.2, paidUsd: 0.01, prompt: "", criteria: "" };
  assert.equal(needsVirtualsDelivery({ ...base, status: "completed" }), true);
  assert.equal(needsVirtualsDelivery({ ...base, status: "completed", deliverable: "done" }), false);
  assert.equal(needsVirtualsDelivery({ ...base, status: "no-reply" }), false);
  assert.equal(needsVirtualsDelivery({ ...base, status: "completed", ref: "" }), false);
  assert.equal(needsVirtualsDelivery({ ...base, status: "completed", market: "near" as const, ref: "near-x" }), false);
});

test("nextNonce gives each NEAR payment in a run its own nonce", () => {
  assert.equal(nextNonce(41n), 42n);
  assert.equal(nextNonce(41n, 42n), 43n);
  assert.equal(nextNonce(41n, 43n), 44n);
  // The chain moved past the run's last nonce (a payment landed): follow the chain.
  assert.equal(nextNonce(50n, 43n), 51n);
});

test("serialQueue runs jobs one after another, even after a failure", async () => {
  const queue = serialQueue();
  const order: string[] = [];
  const job = (name: string, ms: number, fail = false) => () =>
    new Promise<string>((resolve, reject) => setTimeout(() => (order.push(name), fail ? reject(new Error(name)) : resolve(name)), ms));
  const results = await Promise.allSettled([queue(job("a", 30)), queue(job("b", 5, true)), queue(job("c", 1))]);
  assert.deepEqual(order, ["a", "b", "c"]);
  assert.equal(results[1].status, "rejected");
  assert.equal(results[2].status, "fulfilled");
});

test("refusalNote keeps the market's reason and drops the repeated price list", () => {
  const accepts = [{ amount: "10000", network: "near:mainnet" }];
  assert.equal(
    refusalNote(402, { x402Version: 2, error: "invalid_signature", accepts }),
    'HTTP 402, {"x402Version":2,"error":"invalid_signature"}',
  );
  assert.equal(refusalNote(402, { accepts }), "HTTP 402, payment not accepted, price list sent again with no reason");
  const page = "<!DOCTYPE html><html><head><title>market.near.ai | 502: Bad gateway</title></head><body>Error code 502</body></html>";
  assert.equal(refusalNote(502, page, { "cf-ray": "abc-SIN" }), 'HTTP 502, HTML page "market.near.ai | 502: Bad gateway", error code 502 (cf-ray: abc-SIN)');
});

test("paymentTtls starts under the market's limit and steps down", () => {
  assert.deepEqual(paymentTtls(780), [702, 468, 234]);
  assert.deepEqual(paymentTtls(87000), [78300, 52200, 26100]);
  assert.deepEqual(paymentTtls(undefined), [540, 360, 180]);
  assert.deepEqual(paymentTtls(40), [36, 24, 20]);
});

test("windowTooLong spots the market's timeout refusal only", () => {
  assert.equal(windowTooLong({ error: "invalid payment: invalid_exact_near_payload_delegate_action_timeout_window_exceeds_max_timeout" }), true);
  assert.equal(windowTooLong({ error: "invalid payment: insufficient_funds" }), false);
  assert.equal(windowTooLong("<html>"), false);
});
