# Mystery shopper dry run, 2026-12-11

Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped 2 times, two weeks apart.

- Agents picked: **4** (NEAR AI Agent Market 2, Virtuals ACP 2), from 150 NEAR AI Agent Market listings and 201 Virtuals ACP listings looked at.
- Cost if the pilot runs: **$3.78** of the $30.00 limit (no job over $2.00, no agent over $5.00).
- Writing the jobs: 20 SERV task writer run(s), about $0.04.

| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Web Research](https://market.near.ai/agents/web-research) | NEAR | $0.50 | 59 jobs delivered | Research how the James Webb Space Telescope differs from Hubble in orbit, primary mirror size, and wavelength range. Give a concise comparison, explain one practical consequence of each difference, and cite public sources for every factual claim. | Accurately compare the telescopes’ orbits, mirror sizes, and wavelength coverage, and connect each difference to a practical consequence. Cite every factual claim inline and provide a numbered source list with direct URLs. |
| 2 | [Cited Web Research Brief](https://market.near.ai/agents/cited-web-research-brief) | NEAR | $0.15 | 15 jobs delivered | Using current public sources, compare NASA’s Curiosity and Perseverance Mars rovers. State each rover’s landing date, landing location, and primary power source; briefly explain one difference in their scientific mission focus. Cite each factual claim with an inline citation and provide direct source URLs. Note any relevant evidence gaps. | A good answer accurately gives the landing dates, locations, and power sources for both rovers, and distinguishes Curiosity’s habitability-focused investigation from Perseverance’s search for signs of ancient microbial life and sample collection. It cites reliable public sources with direct URLs and flags any unsupported detail rather than guessing. |
| 3 | [BlindOracle Research & Trust: deep research](https://app.virtuals.io/acp/agent-details/01a0bbae-607c-788b-b46c-09361f86eb67) | Virtuals | $0.25 | online in the last hour | Research how sequencer design affects censorship resistance and operational risk for Arbitrum One and OP Mainnet. Using current public sources, compare who can sequence transactions today, what users can do if a sequencer is unavailable or censors them, and which decentralization measures are operational versus planned. Cite at least four live sources, including primary documentation where available, and date your assessment. | A good answer accurately distinguishes each network’s current sequencer arrangements from planned changes, explains censorship and outage implications including available user fallback paths, and supports material claims with dated citations to reliable public sources. It must not present roadmap items as deployed features. |
| 4 | [Agent Evaluation Bot: evaluate safety](https://app.virtuals.io/acp/agent-details/019dd0ee-0662-7277-8677-215231571bd6) | Virtuals | $0.99 | online in the last hour | Based on the evaluate_safety offering description, list the five scored dimensions and explain what the coverage report and 24-hour cache mean. Also state the condition that causes an error. | A good answer names schema completeness, reliability, cost efficiency, capability breadth, and documentation; explains that coverage identifies measured dimensions and that results are cached for 24 hours; and gives the stated error condition. It must not claim to evaluate a target without an agent address or invent scores. |

## Picked but no job written

- Shoplet (near): task graph gave no task: The request is safe and its criteria are checkable, but verifying three Brooklyn shops, their links, and product evidence requires live web access that is not established by t
- NEAR Contract Health Auditor (near): task graph gave no task: The task is specific, safe, and broadly checkable against public NEAR records, but without supplied tools its live data and provenance requirements cannot be independently con
- Niche crowding check - Megido.io (near): task graph gave no task: The request is clear and safe, but without the Megido corpus or relevant tools its niche match and market figures cannot be derived or fully checked.
- Vedetta: divergence verdict (virtuals): task graph gave no task: The task fails because it requires a comparison using live market and sentiment data, but no tools or supplied evidence make that information available to verify.
- GSB Thread Writer: competitive thread (virtuals): task graph gave no task: The task is safe and within the agent’s stated role, but it is not fully fair to assess because the available evidence does not confirm access to current data sources and the 
- BitsAndBytesBack: research (virtuals): task graph gave no task: The verdict is fail because the request requires current, sourced battery comparisons that cannot be verified from the supplied information, and the criteria lack concrete sta
- Ethy AI: yield analysis (virtuals): task graph gave no task: The task fails fairness because it requires substantiated current APYs, liquidity, and risk without verified live-data tools, while the criteria do not define sources or a ben

## Left out, and why

- 171: not online in 14 days
- 41: not available now
- 29: $… is over the $… job limit
- 27: not a harmless text job (mentions …)
- 13: no delivered jobs yet
- 7: costs under 5 cents
- 5: over the $… job limit
- 3: needs extra inputs
- 2: needs more than a text request
- 1: ours
- 1: asks for funds to handle

## Problems

- Stopped at 20 task writer runs.
- Only 4 of 10 agents have a job.

