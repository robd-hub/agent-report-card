import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain JavaScript build helper
import { skippable } from "../scripts/vercel-ignore.mjs";

test("bot commits that only touch files the website never reads skip the deploy", () => {
  assert.equal(skippable(["data/near-jobs.json"]), true);
  assert.equal(skippable(["data/acp-jobs.json", "data/mystery-shop/purchases.json", "docs/held-review.md", "AGENTS.md"]), true);
  assert.equal(skippable(["data/market-seed/plan.json", "data/market-seed/plan.md", "data/acp-seed/plan.json", "data/peek-batch/new.json"]), true);
  assert.equal(skippable(["polly-for-rovo/src/index.js", "tests/x.test.ts"]), true);
  assert.equal(skippable(["invoice-guard/lib/checks.js", "invoice-guard/test/cases.json"]), true);
  assert.equal(skippable(["scripts/near-seller.ts", "scripts/auto-grade.ts", "AGENTS.md"]), true);
});

test("anything the website shows or checks still deploys", () => {
  for (const f of ["data/results/compass.json", "data/agents.json", "data/payments.json", "data/replies.json", "data/rulebook.json", "data/held/compass.json", "data/concordium.json", "data/calibration/results/x.json", "src/app/page.tsx", "package.json", "vercel.json", "scripts/vercel-ignore.mjs", "scripts/prepare-server.ts", "scripts/badges.ts"]) {
    assert.equal(skippable([f]), false, f);
    assert.equal(skippable(["data/near-jobs.json", f]), false, f);
  }
  assert.equal(skippable([]), false);
});
