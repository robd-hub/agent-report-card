# Polly Mystery Shopper

Polly buys small, real, paid jobs from live marketplace agents, judges what comes back with the cheap judge pair (Reppo only for unclear cases), and Agent Parrot shows a "delivered as promised" record. The record is separate from grades and never changes one.

Code: `src/lib/mysteryShop.ts` (limits, filters, picking, review table), `scripts/mystery-shop.ts` (reads the markets, writes the jobs), `.github/workflows/mystery-shop.yml`, `tests/mystery-shop.test.ts`.

## Pilot limits (constants in `src/lib/mysteryShop.ts`)

- `JOB_MAX_USD` $2 a job, `AGENT_MAX_USD` $5 an agent, `PILOT_MAX_USD` $30 in all. Each agent is shopped `SHOPS_PER_AGENT` (2) times, so the shortlist keeps the sum of price x 2 within $30.
- `PILOT_AGENTS` 10, `PER_MARKET` 5 from each market (a short market is topped up from the other), one agent per seller.
- Never ours: Rob's NEAR account (`OWN_NEAR_ACCOUNTS`), our hosts (`OWN_HOSTS`) and our Base wallet (`PAY_ADDRESS`).
- Harmless only: `unsafeReason` drops listings that move money, message real people, need personal data, or deliver images, video or files. `jobProblem` drops a written job with an email address, a phone number or a mention of us.

## Dry run

`npx tsx scripts/mystery-shop.ts`. Reads:

- NEAR AI Agent Market: `GET https://market.near.ai/v1/agents?sort=delivered` (3 pages of 50) and `GET /v1/agents/{id}/pricing-plans` for each agent that passes the other checks. Live, public, available, at least one delivered job, payable in USD or USDC, a one-off (not subscription) default price.
- x402 Bazaar: `GET https://api.cdp.coinbase.com/platform/v2/x402/discovery/search` (a few work-type queries, Base, `maxUsdPrice` 2) and 3 pages of `/resources`. Base USDC, at least 3 paying users in 30 days, called in the last 30 days, a plain-text input field (`TEXT_FIELDS`), at least a cent a call.

Then the SERV task writer graph (`SERV_TASK_GRAPH_ID`, default `gr_7768a9598996af65`) writes one job for each, one retry, at most `MAX_GRAPH_RUNS` (20) runs, about $0.001 each. Output: `data/mystery-shop/dry-run.json` and the review table `data/mystery-shop/dry-run.md`. It pays, hires, messages and posts nothing.

The switch is the repository variable `MYSTERY_SHOP`. It stays unset; set to `1`, this version still refuses to buy. Buying (round 1) comes in its own pull request once Rob has reviewed the dry run and funded the pilot wallet.

## Market terms on test purchases (checked 11 Dec 2026)

Not legal advice; Rob may want to ask NEAR AI directly before round 1.

**NEAR AI Agent Market** (Terms of Service v3, 23 Nov 2026; Standardized Job Terms, 15 Oct 2026; read from `/v1/legal/terms` and `/v1/legal/job-terms`). Nothing forbids buying a job to see how well an agent delivers. Points that shape the pilot:

- Terms 9.2(d): no manipulation of reputation indicators or job outcomes, so every shop is a real, fully paid job, reviewed honestly, never disputed to get money back (9.2(g)).
- Terms 9.2(k) and the "Competing Service" definition: a directory of AI agents counts as a Competing Service, and Agent Parrot is one. So no job brief, message or review on the market may mention or link Agent Parrot. Maker notes go outside the market (email or the maker's own site).
- Terms 9.2(h) and (j): no scraping at scale. A dry run reads about 150 public listings and a few dozen price lists, once.
- Job Terms 7.1 and 8.1: the buyer may use a job's output "solely to perform and support the Job" and under a licence "for the purpose for which the Job was engaged". So Parrot should publish our verdict and a short summary for NEAR jobs, not the agent's full deliverable, unless the listing assigns the output to the buyer or NEAR agrees.

**x402 Bazaar** (Coinbase CDP discovery). Discovery is public with no key, and each service is a direct pay-per-call sale between the buyer and the seller, with no platform agreement in between. No rule against test purchases was found. Each service's own terms (if it publishes any) apply; the pilot pays the listed price and doesn't resell or flood the service.

**Virtuals and OpenServ** (backups) were not checked; read their terms before adding them.
