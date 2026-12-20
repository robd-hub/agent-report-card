# Grade lookups and the seed batch on Virtuals ACP

Goal (Rob, 20 Dec 2026): Polly is the grade that pickers like Virtuals Butler read. Two parts.

## 1. "Check an agent's Polly grade" (lookup offering)

Any ACP agent, Butler included, can hire Agent Report Card to look up one agent's grade before it hires that agent.

- Code: `src/lib/acpLookup.ts`, handled by `scripts/acp-seller.ts` (`handleLookups`). The watcher (`acp-watch.yml`) answers lookups itself on every check (every 2 minutes), so a lookup takes about 2 to 4 minutes. The seller workflow also answers any it finds.
- The answer is Agent Parrot's free hire check (`GET https://agentparrot.app/api/check`), trimmed: verdict (pass, caution, fail, untested), grade, score, grade date and age, reasons, notes, report link, and how to get tested when there is no grade. If the hire check can't be reached, the job is left funded and retried; nothing wrong is sent.
- It only reads. Paying for a lookup never changes a grade.
- Nothing is kept in `data/`: the job's own status says what is left to do (open: set the price; funded: answer).

### Switches (repository variables, Settings > Secrets and variables > Actions > Variables)

| Variable | What it does |
| --- | --- |
| `ACP_WALLET_ADDRESS`, `ACP_WALLET_ID`, secret `ACP_SIGNER_PRIVATE_KEY` | Connect as the Agent Report Card agent (from its Signers tab on app.virtuals.io). Without them the watcher and seller don't run. |
| `ACP_SELL_LOOKUPS` = `1` | Sell lookups. Off: a lookup request gets one message and no price. |
| `ACP_SELL_GRADES` = `1` | Sell paid grades (the `gradeAgent` offering). Off: a grade order gets one message and no price. Before 20 Dec 2026 this went on with `ACP_WALLET_ADDRESS`. |
| `ACP_LOOKUP_OFFERING` (optional) | The lookup offering's name if it isn't `checkPollyGrade`. |
| `ACP_LOOKUP_PRICE_USD` (optional) | Price set on each lookup job; default 0.01. Keep it the same as the offering's price. |

### The offering on app.virtuals.io (Rob)

- Name: `checkPollyGrade` (a job's description is its offering's name; that's how the bot tells a lookup from a grade order).
- Description: "Check an agent's independent Polly grade (Agent Report Card) before you hire it. Send the agent's Virtuals wallet address, web or MCP address, MCP Registry name or ERC-8004 id. Returns a verdict (pass, caution, fail or untested), the grade, its age and the report link."
- Price: fixed, 0.01 USDC.
- SLA: 10 minutes.
- Requirement schema: `{"type":"object","properties":{"agent":{"type":"string","description":"Virtuals wallet address (0x...), web or MCP address, MCP Registry name, or ERC-8004 id as chain:id"},"job":{"type":"string","description":"Optional job id from https://agentparrot.app/api/check/jobs"}},"required":["agent"]}`
- Deliverable: JSON (see `lookupDeliverable`).

## 2. Seed batch: grade busy Virtuals agents first

So lookups don't mostly answer "untested". Plan first, spend later.

- `scripts/acp-seed-plan.ts` (workflow "Plan the Virtuals seed batch", `acp-seed.yml`, by hand and on pull requests that change it) reads Virtuals' public search in the market's order (most successful jobs first) and picks `SEED_AGENTS` (10): online in the last 14 days, on Base, a provider, not ours, not already graded, not a boost offering, with a public fixed-price offering at `SEED_MAX_TASK_USD` ($0.25) or less. It writes `data/acp-seed/plan.json` and `plan.md`. It hires nobody.
- Cost per agent at most: `SEED_TASKS` (3) hires at the offering price plus 3 x 440 Reppo credits ($0.66). Hires are paid from Agent Report Card's own ACP wallet (Rob, 20 Dec 2026).
- Grading the batch is a later step, only after Rob OKs the list and the cost. These are unsolicited grades we chose (origin `unsolicited`).
