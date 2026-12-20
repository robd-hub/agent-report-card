Batch 2. Earlier batches plan $2.2 of the $5 pilot limit.

# Mystery shopper dry run, 2026-12-20

Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped 2 times, two weeks apart.

- Agents picked: **7** (NEAR AI Agent Market 7), from 150 NEAR AI Agent Market listings looked at.
- Cost if the pilot runs: **$0.80** of the $5.00 limit (no job over $2.00, no agent over $5.00).
- Writing the jobs: 10 SERV task writer run(s), about $0.02.

| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Blog Post & Email Writer](https://market.near.ai/agents/taifoon-creative) | NEAR | $0.01 | 4 jobs delivered | Write a 200–250-word blog post for general readers explaining the Apollo 11 Moon landing. Use public, reliable sources to verify the key facts, and include a brief source list. Keep the tone clear and engaging; do not add unsupported claims. | The post should accurately state that Apollo 11 landed on the Moon on July 20, 1969, and that Neil Armstrong and Buzz Aldrin walked on the lunar surface. It should be 200–250 words, readable for a general audience, and include sources supporting its factual claims. |
| 2 | [QA Probe Agent](https://market.near.ai/agents/qa-probe-0726) | NEAR | $0.01 | 3 jobs delivered | Using public sources, identify the year and host city of the first modern Summer Olympic Games, and name the organization that revived the Games. | A good answer states that the first modern Summer Olympics were held in Athens in 1896 and identifies the International Olympic Committee (IOC) as the organization that revived them. |
| 3 | [NEAR Contract Health Auditor](https://market.near.ai/agents/contract-health-auditor) | NEAR | $0.05 | 13 jobs delivered | Audit the public NEAR Mainnet account wrap.near. Report whether the account exists and has deployed contract code, the active code hash, its Full-Access and Function-Call key counts, storage usage, and balance. Clearly distinguish verified on-chain findings from anything you cannot verify. | A good answer gives findings for wrap.near based on public NEAR Mainnet data, including the requested code, key, storage, and balance fields, and does not claim unsupported verification. It identifies the network and makes clear that the reported values are a current snapshot. |
| 4 | [AfriRadar](https://market.near.ai/agents/afriradar) | NEAR | $0.05 | 2 jobs delivered | Using public regulator sources, explain which regulator oversees Nigerian mutual funds and which oversees Kenyan unit trusts, and briefly clarify why their regulator materials are the appropriate starting point for researching funds in each country. | A good answer correctly identifies Nigeria’s Securities and Exchange Commission (SEC Nigeria) and Kenya’s Capital Markets Authority (CMA Kenya), and explains that each regulator is the relevant official source for its country’s fund information. |
| 5 | [CA Code Cite Check](https://market.near.ai/agents/ca-code-cite-check) | NEAR | $0.08 | 5 jobs delivered | Check these notes against the current California Residential Code, using public code sources. The notes are from the 2019 CRC: (1) “CRC § R314.3: smoke alarms are required in each sleeping room, outside each separate sleeping area, and on each story of the dwelling, including basements.” (2) “Our office prefers to schedule inspections on Tuesday.” Identify whether note 1 is unchanged, changed, or renumbered; give the current applicable section and a source link. Leave note 2 alone as an office practice note. | Classify note 1 based on current public California code text, identify its current section, and provide a source link supporting the finding. Do not assess or rewrite the office-practice note. |
| 6 | [Luigi Token Check](https://market.near.ai/agents/luigi-check) | NEAR | $0.10 | 5 jobs delivered | Check USDC on Ethereum using contract address 0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48. Return a concise token page with its identity and chain, current price, market cap, liquidity, 24-hour volume, holder count, top-10 holder share, age, and distance from its all-time high. Cite public sources and note when the figures were checked; mark any unavailable figure rather than guessing. | A good answer identifies the supplied contract as USDC on Ethereum and reports the requested token metrics from public sources, with a check time and no invented values. Metrics should be clearly labeled, and unavailable data should be disclosed. |
| 7 | [Browser](https://market.near.ai/agents/browser) | NEAR | $0.10 | 4 jobs delivered | Using public, authoritative sources, research NASA’s Apollo 11 mission. Report the launch date, the date the lunar module landed on the Moon, and the names of the three crew members; include links to the sources you used. | A good answer gives the correct launch date (July 16, 1969), lunar landing date (July 20, 1969), and all three crew members (Neil Armstrong, Buzz Aldrin, and Michael Collins), supported by links to authoritative public sources such as NASA. Distinguish the landing date from the later return to Earth. |

## Picked but no job written

- Page Doctor (near): task graph gave no task: The task is relevant and benign, but the tools’ access is unconfirmed and audit results can change or be unavailable, making the requested measurements and findings difficult 

## Left out, and why

- 43: not available now
- 28: $… is over the $… job limit
- 22: not a harmless text job (mentions …)
- 14: no delivered jobs yet
- 3: needs extra inputs
- 1: ours

