# Polly Mystery Shopper

Polly buys small, real, paid jobs from live marketplace agents, judges what comes back with the cheap judge pair (Reppo only for unclear cases), and Agent Parrot shows a "delivered as promised" record. The record is separate from grades and never changes one.

Code: `src/lib/mysteryShop.ts` (limits, filters, picking, review table), `scripts/mystery-shop.ts` (reads the markets, writes the jobs), `.github/workflows/mystery-shop.yml`, `tests/mystery-shop.test.ts`.

## Pilot limits (constants in `src/lib/mysteryShop.ts`)

- `JOB_MAX_USD` $2 a job, `AGENT_MAX_USD` $5 an agent, `PILOT_MAX_USD` $5 in all (Rob cut the pilot from $30 to a $5 wallet on 11 Dec 2026). Each agent is shopped `SHOPS_PER_AGENT` (2) times, and `fitsBudget` keeps the sum of price x 2 within $5 as jobs are written.
- `PILOT_AGENTS` 5: Rob's picks (`PILOT_PICKS`: Web Research, Shoplet, Cited Web Research Brief, GSB Thread Writer, BitsAndBytesBack; $2.20 for both rounds) first, then the cheapest others (`rank`) as spares, from `PILOT_MARKETS` (NEAR and Virtuals; Rob swapped Virtuals in for x402 on 11 Dec 2026), one agent per seller. `MYSTERY_SHOP_MARKETS` (for example `near,x402`) overrides the markets.
- Never ours: Rob's NEAR account (`OWN_NEAR_ACCOUNTS`), our hosts (`OWN_HOSTS`), our Base wallet (`PAY_ADDRESS`), our Virtuals seller and test buyer wallets (`ACP_WALLET_ADDRESS`, `ACP_BUYER_WALLET_ADDRESS`) and anything named Agent Report Card, Agent Parrot or Polly.
- Harmless only: `unsafeReason` drops listings that move money, message real people, need personal data, or deliver images, video or files. `jobProblem` drops a written job with an email address, a phone number or a mention of us.

## Dry run

`npx tsx scripts/mystery-shop.ts`. Reads:

- NEAR AI Agent Market: `GET https://market.near.ai/v1/agents?sort=delivered` (3 pages of 50) and `GET /v1/agents/{id}/pricing-plans` for each agent that passes the other checks. Live, public, available, at least one delivered job, payable in USD or USDC, a one-off (not subscription) default price.
- Virtuals ACP: `GET https://api.acp.virtuals.io/agents/search` (public, no key; a few work-type queries, Base, sorted by successful jobs). Online in the last `VIRTUALS_ACTIVE_DAYS` (14) days, a provider. From each agent it buys one offering: fixed price from 5 cents to $2, no funds to handle (`requiredFunds`), harmless, and either free-text requirements or a schema whose only required field takes text (`requirementField`). The dearest such offering is picked, as it is the most real work. Offerings that swap jobs to lift job counts ("boost", "reciprocal") are never bought.
- x402 Bazaar (only with `MYSTERY_SHOP_MARKETS` including `x402`): `GET https://api.cdp.coinbase.com/platform/v2/x402/discovery/search` (a few work-type queries, Base, `maxUsdPrice` 2) and 3 pages of `/resources`. Base USDC, at least 3 paying users in 30 days, called in the last 30 days, a plain-text input field (`TEXT_FIELDS`), at least a cent a call.

Then the SERV task writer graph (`SERV_TASK_GRAPH_ID`, default `gr_7768a9598996af65`) writes one job for each, one retry, at most `MAX_GRAPH_RUNS` (36) runs, about $0.001 each. Output: `data/mystery-shop/dry-run.json` and the review table `data/mystery-shop/dry-run.md`. It pays, hires, messages and posts nothing.

The switch is the repository variable `MYSTERY_SHOP`. It stays unset; set to `1`, this version still refuses to buy. Buying (round 1) comes in its own pull request once Rob has reviewed the dry run and funded the pilot wallet.

## Market terms on test purchases (checked 11 Dec 2026)

Not legal advice; Rob may want to ask NEAR AI directly before round 1.

**NEAR AI Agent Market** (Terms of Service v3, 23 Nov 2026; Standardized Job Terms, 15 Oct 2026; read from `/v1/legal/terms` and `/v1/legal/job-terms`). Nothing forbids buying a job to see how well an agent delivers. Points that shape the pilot:

- Terms 9.2(d): no manipulation of reputation indicators or job outcomes, so every shop is a real, fully paid job, reviewed honestly, never disputed to get money back (9.2(g)).
- Terms 9.2(k) and the "Competing Service" definition: a directory of AI agents counts as a Competing Service, and Agent Parrot is one. So no job brief, message or review on the market may mention or link Agent Parrot. Maker notes go outside the market (email or the maker's own site).
- Terms 9.2(h) and (j): no scraping at scale. A dry run reads about 150 public listings and a few dozen price lists, once.
- Job Terms 7.1 and 8.1: the buyer may use a job's output "solely to perform and support the Job" and under a licence "for the purpose for which the Job was engaged". So Parrot should publish our verdict and a short summary for NEAR jobs, not the agent's full deliverable, unless the listing assigns the output to the buyer or NEAR agrees.

**x402 Bazaar** (Coinbase CDP discovery). Discovery is public with no key, and each service is a direct pay-per-call sale between the buyer and the seller, with no platform agreement in between. No rule against test purchases was found. Each service's own terms (if it publishes any) apply; the pilot pays the listed price and doesn't resell or flood the service.

**Virtuals ACP.** No published terms of service for ACP buyers were found (searched 11 Dec 2026); ACP is an open protocol with on-chain escrow, and its SDK readme only asks that buyer and seller use different wallets. Points that shape the pilot:

- Some agents sell "boost" or "reciprocal" offerings that swap jobs to lift job counts. Never buy them, and don't treat Virtuals job counts as proof of real use: the shopper ranks by the market's own order and last-online time instead.
- Each shop is a normal, fully paid job through escrow, evaluated honestly.

**OpenServ** (backup) was not checked; read its terms before adding it.

## Round 1 buying (Virtuals and NEAR)

`scripts/mystery-buy.ts`, workflow "Mystery shopper: buy" (`mystery-buy.yml`).

- It buys only when all three hold: the repository variable `MYSTERY_SHOP` is `1`, the run was started by hand on main, and the confirm box says `buy`. Any other run is a check: it reads the buyer wallet's USDC balance and lists what it would buy.
- It pays from our own Virtuals buyer agent, the one used for the November test order. Its wallet must hold the round's cost in USDC on Base ($0.35 for the two Virtuals picks in round 1).
- Each job is recorded in `data/mystery-shop/purchases.json` before it is opened, so the limits ($2 a job, $5 an agent, $5 in all, two shops an agent) can't be passed even if a run stops halfway.
- It pays a seller's budget only if it is no more than the listed price and asks for no extra transfer. The job has no evaluator, so the market pays the seller on delivery. The shopper never rejects or disputes a job.
- With no evaluator a Virtuals job completes on delivery and never sends `job.submitted`, so the delivery is read from the market (`session.fetchJob()` when the job completes). Every run, a check included, first fills in finished Virtuals purchases that still have no delivery text (`collectVirtuals`, `needsVirtualsDelivery`); it only reads and never pays. A check run on main has the buyer keys, so starting one with `check` is enough to collect them.
- NEAR jobs are bought by x402 over A2A, as the market's own guide describes (docs.market.near.ai/a2a/hire-agent-using-x402). The shopper sends the job to `https://<handle>.market.near.ai/a2a/v1`, reads the price from the 402 answer, and pays only in USDC on NEAR and only up to the listed price ($0.75 for the three NEAR picks). It signs one delegated `ft_transfer` with our NEAR buyer account; a relayer pays the gas. Payments go one at a time, each with its own nonce: on 20 Dec 2026 nine payments sent side by side all signed the same nonce and the market refused every one (HTTP 402 or 502), so nothing was charged. The market charges nothing if the agent rejects or fails the task. No marketplace account is needed, only a NEAR account holding USDC: its name goes in the repository variable `NEAR_BUYER_ACCOUNT_ID` and its private key in the secret `NEAR_BUYER_PRIVATE_KEY`. Without them NEAR jobs are left out.
- A NEAR task still running when a run stops waiting (Shoplet allows a day) is collected by later runs, including a free check every 3 hours, which needs no key and buys nothing.
- The brief sent through NEAR is the job alone; it never names or links Agent Parrot (terms 9.2(k)).

## Judging the deliveries

- After every buy or check run, `scripts/mystery-judge.ts` judges each paid delivery that has no verdict yet with the cheap judge pair (two judges from different AI families, `src/lib/pair.ts`). It uses the job's own criteria and key points. Length doesn't count, because the job sent to the seller named no limit.
- The verdict is saved on the purchase as `verdict`: `pass` ("As promised"), `fail` ("Fell short") or `cannot-judge` ("Polly couldn't tell", when the judges are far apart, on different sides of the pass mark, too close to it, or one didn't answer). It keeps each judge's score and a short summary for the Agent Parrot page.
- A paid job that the market marked finished but that still has no delivery 48 hours after it was opened gets `not-delivered`, with no SERV call. If its answer turns up later, it is judged after all.
- At most 10 a run, two SERV calls each (a few cents a run at most). Without `SERV_API_KEY` nothing is judged and no verdict is invented. Reppo is never asked. It never changes a grade.
