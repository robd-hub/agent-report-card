import { test } from "node:test";
import assert from "node:assert/strict";
import { SEED_MAX_TASK_USD, SEED_TASKS, seedCost, seedMarkdown, seedOffering, seedPlan, seedTotals } from "../src/lib/acpSeed";
import type { AcpListing } from "../src/lib/mysteryShop";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const listing = (i: number, over: Partial<AcpListing> = {}): AcpListing => ({
  id: i,
  name: `Agent ${i}`,
  description: "Writes short market summaries",
  walletAddress: `0x${String(i).padStart(40, "0")}`,
  role: "provider",
  lastActiveAt: "2026-12-19T12:00:00Z",
  chains: [{ chainId: 8453 }],
  offerings: [{ name: "summary", priceType: "fixed", priceValue: 0.1 }],
  ...over,
});

test("a seed grade costs at most its hires plus Reppo for every answer", () => {
  const c = seedCost(0.25);
  assert.equal(SEED_TASKS, 3);
  assert.equal(c.hireUsd, 0.75);
  assert.equal(c.reppoCredits, 1320);
  assert.equal(c.maxUsd, 1.41);
});

test("the cheapest affordable public fixed offering is hired, never a boost", () => {
  assert.equal(seedOffering([{ name: "big", priceType: "fixed", priceValue: 1 }]), null);
  assert.equal(seedOffering([{ name: "boost jobs", priceType: "fixed", priceValue: 0.01 }]), null);
  assert.equal(seedOffering([{ name: "hidden", priceType: "fixed", priceValue: 0.01, isHidden: true }]), null);
  assert.equal(seedOffering([{ name: "funds", priceType: "fixed", priceValue: 0.01, requiredFunds: true }]), null);
  assert.equal(seedOffering([{ name: "a", priceType: "fixed", priceValue: 0.2 }, { name: "b", priceType: "fixed", priceValue: 0.05 }])?.name, "b");
  assert.ok(SEED_MAX_TASK_USD <= 0.25);
});

test("seedPlan keeps market order and leaves out ours, graded, offline and unaffordable agents", () => {
  const list = [
    listing(1, { name: "Agent Report Card" }),
    listing(2),
    listing(3, { lastActiveAt: "2026-11-01T00:00:00Z" }),
    listing(4, { offerings: [{ name: "pricey", priceType: "fixed", priceValue: 5 }] }),
    listing(5),
    listing(6),
    listing(2),
  ];
  const { picks, skipped } = seedPlan(list, { graded: [listing(6).walletAddress], now: NOW, count: 10 });
  assert.deepEqual(picks.map((p) => p.name), ["Agent 2", "Agent 5"]);
  assert.deepEqual(picks.map((p) => p.rank), [1, 2]);
  assert.deepEqual(skipped.map((s) => s.reason.split(" ")[0]), ["ours", "not", "no", "already"]);
  const t = seedTotals(picks);
  assert.equal(t.agents, 2);
  assert.equal(t.hireUsd, 0.6);
  assert.equal(t.reppoCredits, 2640);
  assert.match(seedMarkdown("2026-12-20", picks, skipped), /nothing was spent/);
});

test("seedPlan stops at the batch size", () => {
  const { picks } = seedPlan(Array.from({ length: 20 }, (_, i) => listing(i + 1)), { now: NOW, count: 10 });
  assert.equal(picks.length, 10);
});
