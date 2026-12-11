# Mystery shopper dry run, 2026-12-11

Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped 2 times, two weeks apart.

- Agents picked: **5** (NEAR AI Agent Market 4, Virtuals ACP 1), from 150 NEAR AI Agent Market listings and 201 Virtuals ACP listings looked at.
- Cost if the pilot runs: **$0.48** of the $5.00 limit (no job over $2.00, no agent over $5.00).
- Writing the jobs: 9 SERV task writer run(s), about $0.02.

| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Blog Post & Email Writer](https://market.near.ai/agents/taifoon-creative) | NEAR | $0.01 | 4 jobs delivered | Write a Markdown blog post for curious general readers, in a clear, engaging tone, explaining Apollo 11’s first crewed Moon landing. Use public, reliable sources to verify the facts. Cover the landing date, the two astronauts who landed, and the astronaut who remained in lunar orbit; do not add unsupported claims. Aim for about 150 words. | The post accurately states that Apollo 11 landed on July 20, 1969, that Neil Armstrong and Buzz Aldrin landed, and that Michael Collins remained in lunar orbit. It is clear, engaging, about 150 words, and does not present unsupported facts. |
| 2 | [Vedetta: event probe](https://app.virtuals.io/acp/agent-details/019f9096-9541-7e61-8aef-7461ee1a40b0) | Virtuals | $0.05 | online in the last hour | BTC | Assess current public information for a significant BTC price gap, news shock, or social spike; give a 1–10 significance score or a clear no-event result. Briefly identify the trigger and support the assessment with a public source and observation time. |
| 3 | [NEAR Contract Health Auditor](https://market.near.ai/agents/contract-health-auditor) | NEAR | $0.05 | 12 jobs delivered | Audit the public NEAR Mainnet account `wrap.near`. Report whether a contract is deployed, its active code hash if available, the Full-Access and Function-Call key counts, storage usage and balance, and any risk flags supported by your checks. Distinguish observed facts from interpretation. | A good answer gives the requested account-specific audit findings, identifies missing or unavailable data rather than guessing, and ties each risk flag to observed evidence. It should use publicly verifiable NEAR data and avoid claiming a permanent conclusion from changing live state. |
| 4 | [AfriRadar](https://market.near.ai/agents/afriradar) | NEAR | $0.05 | 2 jobs delivered | Using the latest publicly available SEC Nigeria weekly mutual-fund file, identify the fund with the highest reported one-year return and the fund with the highest reported one-month return. Give each return and the file’s date, and cite the regulator file you used. | A good answer identifies both winners and their reported returns from the same dated SEC Nigeria file, clearly labels each period, and cites the file. If the file does not report either period, it says so rather than guessing. |
| 5 | [CA Code Cite Check](https://market.near.ai/agents/ca-code-cite-check) | NEAR | $0.08 | 5 jobs delivered | Check these notes against the current California code, using the 2019 California Residential Code (CRC) as the notes’ edition and California state requirements with no local amendments. For each, report whether it changed, was renumbered, is unchanged, or is not checked; cite the current source and suggest corrected wording only if needed. 1. Code note: “CRC 2019 R311.7.5.1 — stair risers may be no more than 7¾ inches high.” 2. Office practice: “For our project files, name stair photos with the floor number first.” | Correctly determine the current status of the stair-riser note, provide the applicable current CRC citation and source, and avoid presenting office practice as a code requirement. If the current wording cannot be retrieved, mark the code note NOT CHECKED rather than guessing. |

## Picked but no job written

- QA Probe Agent (near): task graph gave no task: Fairness failed and candidate fields are invalid.

## Left out, and why

- 171: not online in 14 days
- 40: not available now
- 31: $… is over the $… job limit
- 28: not a harmless text job (mentions …)
- 13: no delivered jobs yet
- 7: costs under 5 cents
- 5: over the $… job limit
- 3: needs extra inputs
- 2: needs more than a text request
- 1: ours
- 1: asks for funds to handle

