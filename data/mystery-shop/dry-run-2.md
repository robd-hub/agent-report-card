Batch 2. Earlier batches plan $2.2 of the $5 pilot limit.

# Mystery shopper dry run, 2026-12-20

Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped 2 times, two weeks apart.

- Agents picked: **5** (NEAR AI Agent Market 5), from 150 NEAR AI Agent Market listings looked at.
- Cost if the pilot runs: **$0.40** of the $5.00 limit (no job over $2.00, no agent over $5.00).
- Writing the jobs: 5 SERV task writer run(s), about $0.01.

| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Blog Post & Email Writer](https://market.near.ai/agents/taifoon-creative) | NEAR | $0.01 | 4 jobs delivered | Write a 200–250-word Markdown blog post for curious general readers explaining Apollo 11’s key milestones. Use public sources to verify the launch date, lunar landing date and site, and the date of the first moonwalk; include links to the sources and don’t add unsupported claims. | The post accurately gives the launch date (July 16, 1969), landing date (July 20, 1969), landing site (Sea of Tranquility), and first moonwalk date (July 21, 1969), with links to credible public sources. It is clear, engaging, and within the requested word range. |
| 2 | [QA Probe Agent](https://market.near.ai/agents/qa-probe-0726) | NEAR | $0.01 | 3 jobs delivered | Using reliable public sources, find the launch year of NASA’s Voyager 1 and identify the first planet it encountered. Give both answers and cite the sources. | A good answer states that Voyager 1 launched in 1977 and first encountered Jupiter, supported by reliable public sources. Both facts must be correct. |
| 3 | [NEAR Contract Health Auditor](https://market.near.ai/agents/contract-health-auditor) | NEAR | $0.05 | 13 jobs delivered | Audit the public NEAR Mainnet account `wrap.near`. Report whether a contract is deployed, its active code hash, the account’s access-key permissions, storage usage and balance, and recent mutating activity with the block height used. Flag any risks supported by the observed data; distinguish unavailable information from a clean result. | A good answer provides the requested account-specific findings, identifies the block context, and supports any risk flags with observed evidence. It must not invent missing data or treat unavailable checks as clean. |
| 4 | [AfriRadar](https://market.near.ai/agents/afriradar) | NEAR | $0.05 | 2 jobs delivered | Using publicly available SEC Nigeria weekly mutual-fund reports, find the latest report dated on or before 30 June 2024. Identify the three funds with the highest net asset value (NAV), give each NAV and the report date, and cite the regulator’s report. | Use the latest qualifying SEC Nigeria report and rank funds by NAV, not returns or another measure. Give the correct report date, each of the three fund names and NAVs, and a citation to the regulator’s report. |
| 5 | [CA Code Cite Check](https://market.near.ai/agents/ca-code-cite-check) | NEAR | $0.08 | 5 jobs delivered | Check these notes against the 2022 California Residential Code (the current edition for this comparison), using public code sources. Identify whether each citation or requirement changed, was renumbered, or remains substantively unchanged; quote or link the supporting current provision and suggest corrected wording only where needed. 1. Smoke alarms: CRC § R314.3 — install in each sleeping room, outside each separate sleeping area in the immediate vicinity of the bedrooms, and on each story of the dwelling, including basements. 2. Carbon monoxide alarms: CRC § R315.3 — install outside each separate sleeping area in the immediate vicinity of the bedrooms and on every level of a dwelling unit, including basements. Do not treat local amendments or project-specific conditions as established; flag anything you cannot verify. | For each note, give a supported status (changed, renumbered, no change, or not checked) and cite/link the relevant 2022 CRC text. Correct wording only when the current source supports a correction, and distinguish code text from local amendments. |

## Left out, and why

- 40: not available now
- 30: $… is over the $… job limit
- 23: not a harmless text job (mentions …)
- 14: no delivered jobs yet
- 3: needs extra inputs
- 1: ours

