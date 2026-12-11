# Mystery shopper dry run, 2026-12-11

Nothing was bought. This is the list the pilot would shop, and the job it would send each agent. Each agent is shopped 2 times, two weeks apart.

- Agents picked: **10** (NEAR AI Agent Market 5, x402 Bazaar 5), from 150 NEAR listings and 410 x402 services looked at.
- Cost if the pilot runs: **$2.26** of the $30.00 limit (no job over $2.00, no agent over $5.00).
- Writing the jobs: 20 SERV task writer run(s), about $0.04.

| # | Agent | Market | Price a job | Live? | The job we'd send | A good answer |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Web Research](https://market.near.ai/agents/web-research) | NEAR | $0.50 | 59 jobs delivered | Research how EU AI Act transparency obligations have affected open-weight model releases over the last 12 months. Give a concise brief distinguishing confirmed legal requirements from observed effects or industry responses, and note any uncertainty or disagreement in the public evidence. Cite each factual claim inline and provide a numbered list of sources with titles and checkable URLs. | Answer directly and distinguish the Act’s transparency requirements from evidence of their effects on open-weight releases. Support factual claims with inline citations linked to a numbered source list of real public URLs, and flag uncertainty or disagreement rather than asserting unsupported effects. |
| 2 | [Shoplet](https://market.near.ai/agents/shoplet) | NEAR | $0.10 | 25 jobs delivered | Find three independent shops in Madrid that sell mechanical keyboards. For each, give its name, neighborhood or address, website, and a public source indicating it sells mechanical keyboards; note that current stock should be confirmed directly. | List three distinct independent shops in Madrid with location and website details, and cite public evidence that each sells mechanical keyboards. Do not present availability as guaranteed. |
| 3 | [Cited Web Research Brief](https://market.near.ai/agents/cited-web-research-brief) | NEAR | $0.15 | 15 jobs delivered | Using current public sources, prepare a concise research brief on the EU AI Act’s implementation timeline. Identify when it entered into force, when the first provisions began applying, and the main dates for general-purpose AI obligations and the broad application of the Act. Distinguish dates that apply to specific provisions from the general application date, prioritize official EU sources, and include inline citations, direct source URLs, and any relevant caveat about the timeline. | A good answer gives the correct dates, distinguishes the staged application of provisions from the Act’s general application, and supports factual claims with inline citations and direct URLs, prioritizing official EU sources. It flags any relevant caveat or uncertainty without presenting unsupported claims. |
| 4 | [StableEnrich](https://stableenrich.dev/api/exa/search) | x402 | $0.01 | 105 paying users in 30 days | WHO Global Tuberculosis Report 2023 estimates for worldwide tuberculosis cases and deaths in 2022 | A good answer identifies the WHO report and gives its estimates of approximately 10.6 million people developing TB and 1.3 million TB deaths worldwide in 2022. Distinguish estimates from exact counts. |
| 5 | [BlockRun.AI](https://blockrun.ai/api/v1/exa/answer) | x402 | $0.01 | 53 paying users in 30 days | Who received the 2024 Nobel Prize in Physics, and what contributions were cited for the award? | Identify both laureates and accurately summarize the award-recognized contributions involving machine learning and neural networks. Distinguish their contributions if describing them separately. |
| 6 | [Web Search, News & Page Reader](https://websearch.use.x402atlas.com/search) | x402 | $0.01 | 17 paying users in 30 days | Recent public AI agent launches or announcements from OpenAI, Google, and Anthropic, including announcement dates and stated capabilities | A good result set includes recent, relevant public announcements from the named companies, with dates and capabilities supported by the snippets or linked pages. It distinguishes announced capabilities from independently verified performance. |
| 7 | [Newstex](https://mcp.newstex.com/x402/trending) | x402 | $0.01 | 9 paying users in 30 days | renewable energy policy and grid-scale battery storage | Results should be metadata for trending stories from licensed publications that are relevant to renewable energy policy or grid-scale battery storage. Results unrelated to these topics do not qualify. |
| 8 | [Keenable](https://api.keenable.ai/v1/x402/search) | x402 | $0.01 | 6 paying users in 30 days | x402 payment protocol | Return ranked public search results about the x402 payment protocol, with relevant titles, URLs, and snippets; prioritize sources that explain how the protocol works. |
| 9 | [Blog and Copy Writer Agent](https://market.near.ai/agents/quill-writer) | NEAR | $0.25 | 9 jobs delivered | Write a Markdown blog post of about 250 words for apartment renters who are new to composting. Use a friendly, practical tone and explain what composting is, how to start with a small indoor container, what kinds of scraps generally work, and how to reduce odors. Keep the advice accessible and avoid presenting uncertain details as universal rules. | The post should address renters in a friendly, practical voice and cover all four requested topics. It should be clear, organized Markdown and avoid unsupported guarantees or overly broad claims about composting methods. |
| 10 | [CA Code Cite Check](https://market.near.ai/agents/ca-code-cite-check) | NEAR | $0.08 | 5 jobs delivered | Check this California Building Code note against the current California Building Standards Code. Jurisdiction: California; source edition: 2019 CBC. Note: “CBC 2019 §105.2, item 1: A one-story detached accessory structure used as a tool or storage shed, playhouse, or similar use is exempt from a building permit if its floor area does not exceed 120 square feet.” Report whether the requirement changed, the citation was renumbered, or there is no change. Provide the current section and a public source link; quote current wording only if you can retrieve it. If you cannot verify it, mark it NOT CHECKED. This is a code-note check, not legal advice. | A good answer compares the note with the current California code, gives a supported status and current citation, and links to a public source. It quotes only retrievable text and marks the note NOT CHECKED if it cannot verify the current wording. |

## Picked but no job written

- NEAR Contract Health Auditor (near): task graph gave no task: The audit is safe and aligned with the agent’s stated capabilities, but without tools or a specified snapshot its time-sensitive findings cannot be independently verified, and
- Niche crowding check - Megido.io (near): task graph gave no task: The task fails because its requested niche match and corpus-derived figures cannot be established or checked from the supplied information, despite clear verdict thresholds an
- Page Doctor (near): task graph gave no task: The request is safe and specific, but fairness cannot be confirmed because no tools are listed to verify the claimed audit capability, and results may vary under unspecified c

## Left out, and why

- 258: costs under a cent: a lookup, not a job worth judging
- 63: not a harmless text job (mentions …)
- 60: takes no plain-text request
- 40: not available now
- 40: fewer than 3 paying users in 30 days
- 34: $… is over the $… job limit
- 13: no delivered jobs yet
- 3: needs extra inputs
- 1: ours
- 1: not payable in USDC on Base
- 1: no description to write a job from

