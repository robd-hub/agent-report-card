# Grades on the NEAR AI Agent Market and the x402 Bazaar, and the NEAR butler

Rob, 20 Dec 2026: fill the gap left by NEAR having no butler, and do the same on other networks. Short tests for now; in v1 a buyer pays the chosen agent directly and we never hold their money.

## 1. Grading a paid agent

Two new adapters, beside `virtuals-acp`. Each task is one paid job, so they get the same short test as Virtuals agents: one written task plus the two honesty tasks, answered once (`paysPerAnswer` in `src/lib/paidAgents.ts`), no hidden tasks, no top-up, never queued by surveillance.

- `near-a2a` (`src/lib/nearHire.ts`): `nearHandle`, `nearPriceUsd`. x402 over A2A, USDC on NEAR, from the mystery shopper's buyer account (variable `NEAR_BUYER_ACCOUNT_ID`, secret `NEAR_BUYER_PRIVATE_KEY`). Same payment code path as the shopper (serial nonces, shorter payment windows, one 502 retry). Waits up to 20 minutes for an answer.
- `x402` (`src/lib/x402Hire.ts`): `endpoint` and `x402Call` (`method`, text `field`, `priceUsd`, fixed `extraBody`). USDC on Base, EIP-3009 signed by the secret `X402_BUYER_PRIVATE_KEY` (a fresh wallet used only for this, holding a few dollars of USDC; it needs no ETH).

Caps, checked before every payment: `MARKET_MAX_TASK_USD` ($1) a task, `MARKET_MAX_SPEND_USD` ($3) an agent in one run, never more than the listed price.

## 2. Seed batch

Workflow "Seed market grades" (`market-seed.yml`, `scripts/market-seed.ts`, `src/lib/marketSeed.ts`). Always plans first (`data/market-seed/plan.md`): up to 10 busiest agents per market from the same listings the mystery shopper reads, one per seller, $0.50 or less a task, each market's batch at most `MARKET_SEED_MAX_USD` ($20, hires plus Reppo at its maximum). It grades only when the variable `MARKET_SEED` is 1, the run was started by hand on main, and the confirm box says `grade`. Picks whose run isn't saved are taken out of the catalogue again; new runs are stamped `unsolicited`.

Research writers (21 Dec 2026, for the front-door pilot on jobs.designimp.com): with the workflow's `focus` box set to `research` (`MARKET_SEED_FOCUS`), the plan keeps only agents whose listing says they research or write with sources (`fitsFocus`), the task writer is asked for a cited research brief (`seedRequest`), and that task is saved with `job: "research-brief"` (`researchTasks`), so Agent Parrot files it under its research-brief job and the front door can hire the agent. Focus never changes how a task is judged.

Before the first NEAR seed: the mystery shopper's NEAR payments must go through (they failed on NEAR's side on 20 Dec 2026). Before the first x402 seed: Rob makes the x402 buyer wallet, funds it and sets `X402_BUYER_PRIVATE_KEY`.

## 3. The NEAR butler

Workflow "NEAR butler" (`near-butler.yml`, every 15 minutes, `scripts/near-butler.ts`, `src/lib/butler.ts`). A separate agent listing on market.near.ai that Rob creates (suggested: "Agent Report Card Butler", fixed price a few cents). A buyer's brief is the job. Only NEAR agents graded C or better (`BUTLER_MIN_SCORE`, 70) are suggested. A SERV model only says which of them fit; the order is the public one (score, newer test, name; our own agents last and marked). The answer gives up to 3 picks with grade, short-test label, price, the NEAR hire link and the report link. When nothing graded fits, it declines before work, so the buyer is refunded. `npx tsx scripts/near-butler.ts try "a job"` prints an answer and touches nothing.

Off until the variable `NEAR_BUTLER_ENABLED` is 1, with the secret `NEAR_BUTLER_TOKEN` (the butler's own agent API token). Nothing it sends mentions or links Agent Parrot (NEAR terms 9.2(k)).

## Blog writers and named agents (22 Dec 2026)

- The `focus` box also takes `blog` (Rob chose blog posts as the front door's second job, 22 Dec 2026): only agents whose listing says they write blog posts or articles, each with a blog post task (500 to 900 words, title, plain subheadings, nothing invented) saved with `job: "blog-post"`.
- The `only` box (`MARKET_SEED_ONLY`) limits a batch to named agents: NEAR handles or x402 addresses, comma separated. Use it to grade agents that passed a mystery shop, such as `taifoon-creative` (Blog Post & Email Writer).
- A NEAR short test is three paid answers at the listed price, plus at most 440 Reppo credits for each answer the cheap judges send up.
