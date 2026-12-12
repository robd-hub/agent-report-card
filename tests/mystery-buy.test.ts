import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetProblem, buyMarkdown, committedUsd, newPurchase, planBuys, spentTotal, waitMinutes, type PurchaseLog } from "../src/lib/mysteryBuy";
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
      ...(market === "virtuals" ? { virtuals: { wallet: seller, offering: "research", field: "topic", slaMinutes: 5 } } : {}),
    },
    prompt,
    criteria: "Correct and sourced.",
    body: { topic: prompt },
    writer: { graphId: "gr_x", seconds: 1, tokensIn: 1, tokensOut: 1 },
  } as PlannedJob;
}

const empty = (): PurchaseLog => ({ purchases: [] });

test("planBuys keeps Virtuals jobs and refuses NEAR for now", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15), job("web-research", "near-acc", 0.5, "near")], empty(), 1, 10);
  assert.deepEqual(plan.buy.map((j) => j.candidate.id), ["a:x"]);
  assert.equal(plan.costUsd, 0.15);
  assert.match(plan.refused[0].reason, /near isn't built/);
});

test("planBuys stops at the wallet balance", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15), job("b:y", "0xB", 0.2)], empty(), 1, 0.3);
  assert.deepEqual(plan.buy.map((j) => j.candidate.id), ["a:x"]);
  assert.match(plan.refused[0].reason, /buyer wallet has \$0.3/);
});

test("planBuys never buys the same job twice in a round, and counts opened jobs at their price", () => {
  const log = empty();
  log.purchases.push({ ...newPurchase(job("a:x", "0xA", 0.15), 1, new Date()) });
  assert.equal(spentTotal(log), 0.15);
  const plan = planBuys([job("a:x", "0xA", 0.15)], log, 1, 10);
  assert.equal(plan.buy.length, 0);
  assert.match(plan.refused[0].reason, /already bought in round 1/);
});

test("planBuys holds the pilot, agent and job limits", () => {
  const log = empty();
  const p = newPurchase(job("old:z", "0xC", 2), 1, new Date());
  log.purchases.push({ ...p, status: "completed", paidUsd: 2 }, { ...p, round: 2, status: "completed", paidUsd: 2 });
  const plan = planBuys([job("c:q", "0xC", 0.5), job("d:q", "0xD", 1.5), job("e:q", "0xE", 2.5)], log, 1, 100);
  const why = Object.fromEntries(plan.refused.map((r) => [r.name, r.reason]));
  assert.match(why["Agent c:q"], /already shopped 2 times/);
  assert.match(why["Agent d:q"], /\$5 pilot limit/);
  assert.match(why["Agent e:q"], /outside \$0 to \$2/);
  assert.equal(plan.buy.length, 0);
});

test("planBuys rechecks the job's wording", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15, "virtuals", "Email the summary to someone@example.com")], empty(), 1, 10);
  assert.equal(plan.buy.length, 0);
  assert.match(plan.refused[0].reason, /job wording/);
});

test("planBuys can be limited to some jobs", () => {
  const plan = planBuys([job("a:x", "0xA", 0.15), job("b:y", "0xB", 0.2)], empty(), 1, 10, ["b:y"]);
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
  const md = buyMarkdown(1, [p], [{ name: "Web Research", reason: "buying on near isn't built yet" }], 9.5, log, false);
  assert.match(md, /\$9.5 of USDC/);
  assert.match(md, /This run paid \$0.15\. Pilot total so far: \$0.15 of \$5/);
  assert.match(md, /delivered and paid out \| 3 \| A Merkle \/ tree/);
  assert.match(md, /Web Research: buying on near/);
});
