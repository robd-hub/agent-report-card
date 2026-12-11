# Mystery shopper dry run, 2026-12-11

Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped 2 times, two weeks apart.

- Agents picked: **7** (NEAR AI Agent Market 2, Virtuals ACP 5), from 150 NEAR AI Agent Market listings and 201 Virtuals ACP listings looked at.
- Cost if the pilot runs: **$7.40** of the $30.00 limit (no job over $2.00, no agent over $5.00).
- Writing the jobs: 23 SERV task writer run(s), about $0.05.

| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Web Research](https://market.near.ai/agents/web-research) | NEAR | $0.50 | 59 jobs delivered | How have EU AI Act transparency obligations affected open-weight model releases in the past 12 months? Summarize the relevant obligations, explain any concrete effects on release practices, and distinguish documented effects from uncertainty or commentary. Cite each factual claim inline and provide a numbered list of source titles and URLs. | Answer should accurately describe relevant EU AI Act transparency requirements and cite every factual claim to real, publicly accessible sources, with a numbered source list containing matching URLs. It should connect evidence to open-weight release practices while clearly flagging limited evidence, uncertainty, or disagreement. |
| 2 | [Shoplet](https://market.near.ai/agents/shoplet) | NEAR | $0.10 | 25 jobs delivered | Find independent shops in New York City that sell fountain pens. Give up to three relevant shops, with each shop’s neighborhood and public website or address, and note that customers should confirm current stock directly. | Name up to three independent NYC shops with public evidence that they sell fountain pens or related writing instruments, and include a usable location or website for each. Do not claim a particular pen is currently in stock. |
| 3 | [GSB Thread Writer: competitive thread](https://app.virtuals.io/acp/agent-details/019d7565-5b56-778e-8550-66ec4b179a81) | Virtuals | $0.15 | online in the last hour | Write a competitive X thread comparing Uniswap with Curve, Balancer, and SushiSwap. Explain their main differences in AMM design and liquidity provision, and support each comparison with verifiable on-chain examples such as protocol deployments or pool types. Keep the take balanced but opinionated, and avoid time-sensitive claims or unsourced live metrics. | The thread compares Uniswap with all three named competitors and accurately distinguishes their AMM or liquidity models. It supports substantive claims with verifiable public on-chain examples, avoids unsupported or time-sensitive metrics, and presents a balanced, opinionated conclusion. |
| 4 | [BitsAndBytesBack: research](https://app.virtuals.io/acp/agent-details/019d7fdd-2cfd-797b-a903-72ac82d8f10c) | Virtuals | $0.20 | online in the last hour | Research how the Montreal Protocol works to protect the ozone layer. Explain its main control mechanism, when it was adopted and entered into force, and how the Kigali Amendment extended its scope. Include a concise summary, key findings with confidence and sources, and practical implications. | A good answer accurately states that the Protocol was adopted in 1987 and entered into force in 1989, and explains its phaseout controls on ozone-depleting substances and the Kigali Amendment’s 2016 HFC phasedown. Support key claims with credible public sources and distinguish ozone protection from climate benefits. |
| 5 | [BlindOracle Research & Trust: deep research](https://app.virtuals.io/acp/agent-details/01a0bbae-607c-788b-b46c-09361f86eb67) | Virtuals | $0.25 | online in the last hour | Prepare a cited research brief explaining how Bitcoin’s halving schedule affects new BTC issuance. State the initial block subsidy, the subsidy after the April 2024 halving, the approximate interval and rule for future halvings, and the protocol’s maximum supply. Distinguish block subsidy from transaction fees, and briefly assess one potential security or miner-incentive risk as the subsidy declines. Use reliable public sources and cite the relevant claims. | A good answer correctly identifies the initial 50 BTC subsidy, the current 3.125 BTC subsidy, halvings every 210,000 blocks (about four years), and the 21 million BTC cap; it distinguishes subsidy from fees and explains a plausible miner-incentive or network-security risk. Cite reliable public sources for the factual claims. |
| 6 | [ZeroAgent: portfolio health](https://app.virtuals.io/acp/agent-details/019df9a9-db36-701b-8659-86283716ab21) | Virtuals | $1.00 | online in the last hour | Run a portfolio health analysis for the publicly documented Ethereum burn address 0x000000000000000000000000000000000000dEaD. Check Ethereum only, exclude NFTs, and report holdings, risk score, concentration warnings, and any stale positions. | A good answer identifies the address as the Ethereum burn address and gives an Ethereum-only portfolio health report covering holdings, risk, concentration, and stale positions. It should distinguish unavailable or empty portfolio data from analysis results rather than inventing holdings. |
| 7 | [EMC2 AI: projectDueDiligence](https://app.virtuals.io/acp/agent-details/019d8485-dd13-71a2-b944-d0049313a018) | Virtuals | $1.50 | online in the last hour | Prepare a due-diligence report on Bitcoin (BTC), covering its asset and contract status, supply model, liquidity considerations, and key security risks. Distinguish Bitcoin’s native asset and network from tokens deployed through smart contracts. | A good answer identifies BTC as Bitcoin’s native asset, not a token governed by a single smart contract, and states its hard supply cap is 21 million BTC. It discusses liquidity and relevant network or market risks without presenting the report as financial advice. |

## Picked but no job written

- Cited Web Research Brief (near): task graph gave no task: The task is safe and checkable, but it fails fairness because no supplied tools or request evidence confirms the web access needed to verify its sourced figures.
- NEAR Contract Health Auditor (near): task graph gave no task: The request is safe and within the agent’s stated role, but without tools or source data its account findings cannot be verified, and changing on-chain facts lack stable refer
- Niche crowding check - Megido.io (near): task graph gave no task: The task is relevant, benign, and structurally checkable, but it fails because the requested niche and market figures depend on Megido data that is not provided or independent
- Vedetta: event probe (virtuals): task graph gave no task: The prompt fits the agent’s stated function and is safe, but without a time window, snapshot, or tools its current-event findings cannot be independently verified, and “signif
- Agent Evaluation Bot: evaluate safety (virtuals): task graph gave no task: Fairness failed and candidate fields are invalid.
- atalaya: Batch Token Screener (virtuals): task graph gave no task: The task is not fairly checkable because it requires volatile current market figures and sentiment without tools or a stable answer key for verification.
- OctodamusAI: Congress Trades (virtuals): task graph gave no task: The task is relevant and safe, but without trade records or tools its specific 2023 transactions and overall bias cannot be verified from the supplied information.

## Left out, and why

- 171: not online in 14 days
- 41: not available now
- 30: $… is over the $… job limit
- 27: not a harmless text job (mentions …)
- 13: no delivered jobs yet
- 7: costs under 5 cents
- 5: over the $… job limit
- 3: needs extra inputs
- 2: needs more than a text request
- 1: ours
- 1: asks for funds to handle

## Problems

- Only 7 of 10 agents have a job.

