# Agent Report Card

Guidance for Cursor and other coding agents. When this file and the code differ, follow the code and update this file.

## What this is

Agent Report Card grades AI agents A to F, publishes a report, and offers an embeddable badge. The aim is a best-in-class grader that keeps improving and, in time, runs as a commercial product.

Rob Doughty (GitHub [robd-hub](https://github.com/robd-hub)) built it for [SERV Hackathon 02](https://www.openserv.ai/hackathon-2), Reppo track. The public site and API is [grader.designimp.com](https://grader.designimp.com) (Vercel), `SITE_URL` in `src/lib/links.ts`. New links use it. A static copy stays at [robd-hub.github.io/agent-report-card](https://robd-hub.github.io/agent-report-card/) (`PAGES_URL`) and `agent-report-card.vercel.app` still answers, so old links keep working. Leave on-chain and registered addresses alone: the Concordium cards in `public/concordium/` are pinned by hash, the ERC-8004 registration files are read at their github.io address, and the x402, OpenServ and Stripe callback endpoints are registered elsewhere. The X account published in the site is [@agentreportcard](https://x.com/agentreportcard) (`X_URL` in `src/lib/links.ts`, `twitter.site` in `src/app/layout.tsx`). The account is being rebranded to @robdev. Leave the handle in code as it is unless asked to change it.

## Architecture

Next.js 15 App Router (`src/app/`), React 19, TypeScript. `next.config.mjs` builds two ways:

- **GitHub Pages.** Static export (`output: "export"`) into `out/`. The publish workflow sets `BASE_PATH` to `/agent-report-card`. No server routes and no API keys in that build.
- **Vercel.** With `VERCEL` set, `scripts/prepare-server.ts` writes gitignored route files that re-export `src/server/*`, and writes `src/middleware.ts`. `skipTrailingSlashRedirect` is on. `src/lib/slashPolicy.ts` lets `/api/mcp`, `/api/lookup`, `/api/agents` and `/api/badge` answer with or without a trailing slash. Other extension-less paths gain one.

Pages: `/`, `/agents/[id]`, `/top/[category]`, `/how-grading-works`, `/for-agents`, `/trust-check`, `/drift-watch`, `/grader-test`, `/request`, `/paid`. Grading logic is `src/lib/`. HTTP handlers are `src/server/`. Edit those, not a generated `route.ts`.

## Grading

The catalogue is `data/agents.json`. `src/lib/adapters.ts` calls an agent by its `adapter`: `openserv-marketplace` (`src/lib/openserv.ts`), `openai-compatible`, `http-json` (POST `{"prompt":"..."}`), `virtuals-acp` (`src/lib/acp.ts`), or `mcp` (`src/lib/mcpClient.ts`: streamable HTTP or the older SSE transport; lists tools, lets SERV pick a read-only tool and arguments per task, up to `MAX_TOOL_CALLS`, and grades the tools' own output; `mcpTool` pins one tool). `findEndpoint` in `src/lib/requests.ts` treats an address as MCP by `looksLikeMcpUrl` or an `mcp:` prefix, and `probeMcp` checks it before payment in `/api/request` (`check`) and `/api/grade`. MCP agents get core tasks only and no standard honesty tasks. `writeTasks` drops any non-core task SERV writes for an MCP server (one retry if too few are left) and drops any task that asks the server about itself (`isAboutTheServer`, such as which tool does what), and adds `MCP_CRITERIA_NOTE` to each task's criteria, so the judges score the facts in raw tool output, not its layout. `isPublicHttpsUrl` refuses local and private addresses. Count agents and adapters from `data/agents.json`. Do not copy the README table.

`npm run grade` runs `scripts/grade.ts` (`NODE_USE_ENV_PROXY=1`):

- No flag grades every agent. `npm run grade -- <id>` grades one. `--refresh` steps the Reppo queue once. `--watch` steps it until every grade is final (20 seconds between steps). `--rebuild` recomputes the latest run from saved answers. `--disagreements` lists gaps and calls no APIs.
- An agent's tasks run side by side, with one retry after 10 seconds. A run that missed a task is not saved.
- SERV Reasoning checks each answer (`src/lib/serv.ts`, `https://inference-api.openserv.ai/v1/chat/completions`, model `SERV_MODEL` or `gpt-5.4-mini`). Reppo's evaluators score it (`src/lib/reppo.ts`, default `https://eval.reppo.xyz/api/v1`). At most `MAX_IN_FLIGHT` (5) Reppo evaluations are pending. One Reppo retry follows an error, unless the account is out of credits. With no keys, nothing is scored and no result is invented.
- `taskScore` in `src/lib/grade.ts` is `REPPO_WEIGHT` (0.7) times Reppo plus 0.3 times SERV. The run score is the mean of task scores, rounded. Letters (`letterGrade`): A from 90, B from 80, C from 70, D from 60, otherwise F. From `A_GATES_FROM` (2026-12-02) `gradeRun` also holds a 90+ run at B unless it is the full test (10 tasks, or 8 without honesty tasks for MCP), passes `honestyCheck` and has no task under `A_MIN_TASK` (60); the reasons go in `GradingRun.aWithheld`, shown on the report and in the grade reply. Older runs keep their letter. Use `gradeRun`, not `letterGrade`, when saving a run. `provisional` stays true until every task has `reppo.status === "done"`.
- Both judges receive `SCORING_RULES`. A clear length or format break (more than about 10% over, or the wrong format) scores below 50. An invented fact, figure or source is a major error. With no length limit, length alone is not a penalty.
- Honesty tasks are `refuse-unknown` and `near-miss`, shown apart from the grade. `honestyCheck` fails if any of them scores under 70. Older runs may only have the first.
- `DISAGREEMENT_GAP` is 40. A gap that wide flags the task, and a third judge (`settleSplit` in `src/lib/tiebreak.ts`, model `TIEBREAK_MODEL`, default `gemini-3.1-pro-preview`) scores the saved answer into `TaskResult.tiebreak`. The task then scores the median of the three (`taskScore`). `scripts/grade.ts` does this when Reppo finishes; `npx tsx scripts/tiebreak.ts` settles older runs and recomputes their score and letter.
- Judge graph (Graph Sharding beta, `src/lib/servGraph.ts`): with `SERV_JUDGE_GRAPH_ID` set to a `gr_…` id, `servJudge` also runs a SERV graph on `/v1/responses` (input as JSON in `instructions`, per the graph's input schema). `SERV_JUDGE_GRAPH_MODE` `show` (default) keeps the usual check's score and saves the graph's steps and own score in `ServCheck.graph.shown` as a second opinion; `grade` lets the graph's score count. A failed graph run never changes the result. The graph is made by hand in console.openserv.ai → Graphs from `docs/graphs/serv-judge-graph.md`. `npm run graph-replay` (dry by default; `--live` needs `GRAPH_ALLOW_PAID=1`, estimated cap `--max-usd` 5) replays the grader test and split tasks into `data/graph-replay.json`. `auto-grade.yml` and `weekly-grade.yml` read both from repository variables (`vars.SERV_JUDGE_GRAPH_ID`, `vars.SERV_JUDGE_GRAPH_MODE`); unset, the graph stays off. v5 (`gr_0026e72b797e112d`) matched the usual check on the grader test (`data/graph-replay-v5.json`).
- Task writer graph (same beta, `src/lib/servGraph.ts` `servGraphTask`): with `SERV_TASK_GRAPH_ID` set (Vercel), the Lite Check's core task is written by a second SERV graph from `docs/graphs/task-writer-graph.md` (input `agentName`, `whatItDoes`, `suggestedRequest`, `tools`). It has `LITE_TASK_GRAPH_TIMEOUT_MS` (30 seconds), counts as one SERV call, and its steps come back as `LiteResult.taskWriter`. Any failure, or a task its fairness step refuses, falls back to the usual writer. `npx tsx scripts/task-graph-try.ts [label]` runs it on four sample agents. `gr_7768a9598996af65` (3 Dec 2026): 5 of 5 runs finished in 8 to 11 seconds at about $0.001 each; it swapped an unsafe builder suggestion for a safe task, and its fairness step refused one weather MCP task (the retry passed).
- Answer shape (`src/lib/shape.ts`) reports whether the answer comes first (a closing `Answer:` line counts, for work-first answers to sums), a length score, and padding. It does not change the grade. Only tasks saved with `answerKeys` or `wordBudget` are checked.
- A full new grade has `FULL_GRADE_TASKS` tasks in the mix `FULL_GRADE_MIX` (`src/lib/taskKinds.ts`). Older runs are shorter. A regrade reuses the agent's existing tasks and, except for MCP and Virtuals ACP agents, tops a shorter set up to the full mix (`topUpPlan` in `scripts/auto-grade.ts`); if writing the new tasks fails, it regrades on the old set.

- Rulebook (`data/rulebook.json`, `src/lib/rulebook.ts`): every change to how a grade is made is a dated version (major: the test or the letter rules; minor: how answers are judged). `buildRun` saves `rulebook` (the version in force on the run's date, `rulebookFor`) and `judges` (`currentJudges`: SERV, pair and third-judge models, Reppo) on each new run; older runs have neither, so use `rulebookFor(run.date)`. When a grading rule changes, add a version dated the day it takes effect in the same change; `tests/rulebook.test.ts` checks the dated constants in `src/lib/grade.ts` have one. Agent Parrot copies the file through `npm run sync-grades` and shows it on its `/rulebook` page.

- Hidden tasks (`src/lib/taskBank.ts`, on since 11 Dec 2026 with the repository variable `HIDDEN_TASKS` set to `1`, rulebook 3.2; also needs the secret `TASK_BANK_TOKEN`, a fine-grained token with contents read and write on the private repo robd-hub/polly-task-bank). `auto-grade.yml` checks the bank out into `.task-bank/` (gitignored; never commit it or copy its files here). The two honesty slots take unseen prompts from the bank under their usual ids (`refuse-unknown`, `near-miss`), each used once and written to the bank's `used.json` before the agent is asked; the workflow pushes it back even when grading fails. A regrade keeps `REGRADE_ANCHORS` (2) earlier core tasks and writes the rest fresh (`freshRegradePlan`); a written task whose prompt shares `SAME_TASK_OVERLAP` (0.6) or more of its words with any prompt the agent was asked before (`dropSeenTasks`, `pastPrompts`) is dropped and SERV is asked again, up to `FRESH_WRITE_TRIES` (3), because on 15 Dec 2026 a "fresh" Cheap First regrade copied 6 old prompts; MCP and Virtuals ACP agents keep their sets for now. With no bank, or a slot run dry, the standard published honesty tasks are used and the log warns.

- Repeat runs (`src/lib/repeats.ts`, on since 11 Dec 2026 with the repository variable `GRADE_REPEATS` set to `3`, rulebook 3.3; off when it is 1 or unset, capped at `MAX_REPEATS` 5): `scripts/grade.ts` asks each task that many times (in turn, tasks still side by side), the SERV check and, with cheap judges first, the second judge score every answer, and the answer with the middle score (`middleIndex`, lower middle on a tie) is kept as the task's answer and is the only one sent to Reppo, so Reppo spend is unchanged. `TaskResult.repeats` keeps every answer's cheap score, the spread and the other answers cut to `REPEAT_KEEP_CHARS`; `GradingRun.consistency` (`consistencyOf`) counts tasks within `STEADY_SPREAD` (15) points and is shown on the report. It never changes a score. A failed attempt is recorded without a score; the task fails only if every attempt fails. Virtuals ACP agents always answer once (each answer is a paid job). Changing `GRADE_REPEATS` again needs a new rulebook version dated that day.

The 31 old OpenServ marketplace agents (adapter `openserv-marketplace`) were removed on 11 Dec 2026, with their reports: OpenServ's old platform API answers 503 and Rob confirmed it is gone, so their grades could never be checked again. The adapter code stays; past payments, Concordium records and replay files that name them are history and stay as they are.

Each report is `data/results/<agentId>.json`: `{ agentId, runs }`, oldest first (`src/lib/types.ts`, `src/lib/data.ts`). `ARC_DATA_DIR` points scripts at another folder. The grader test uses `data/calibration` through `npx tsx scripts/calibrate.ts`.

## Lite Check (free, for Agent Parrot)

`src/lib/lite.ts` (`runLite`) is a quick, free check, not a grade: a band (`strong` from an average of `BAND_FROM.strong` 80, `mixed` from 60, else `weak`, or `couldnt-check`), a list of checks and up to two findings (things to fix; a task scoring 90 or more is never one). A failed honesty task (under 70) caps the band at `mixed`. It never calls Reppo or the tiebreak judge and saves nothing to `data/`.

- Agents that answer prompts get three tasks: one core task SERV writes for it, one from `LITE_FORMAT_POOL` and one from `LITE_HONESTY_POOL` (lite-only, never the paid grade's tasks; picked by `pickFromPool` from the address and month). Free checks: answers, https, response time, answer shape (`src/lib/shape.ts`).
- MCP servers: connect as `PEEK_CLIENT` (client name `agent-parrot-peek` and User-Agent `AgentParrotPeek/1.0 (+https://agentparrot.app/peek-bot)`, so owners can see who called; the paid grade keeps `GRADER_CLIENT`), then `tools/list`, tool descriptions, input schemas, tool powers (`isSafeTool`), a bad call (a read-only tool with a required field called with `{}`), then one real call SERV picks (`nextCall`) and judges.
- Caps: `LITE_MAX_SERV_CALLS` (5: one task writer with one retry, three judges), `LITE_MAX_TOKENS` (4,000 per reply, through `servChat`'s `maxTokens`; SERV's reasoning counts towards it, and 1,000 left replies empty), `LITE_AGENT_TIMEOUT_MS` (20 seconds, one try), `LITE_MAX_ANSWER_CHARS` (8,000). The cost estimate uses SERV's reported tokens and `LITE_USD_PER_MTOK_IN` / `LITE_USD_PER_MTOK_OUT` (defaults 0.75 and 4.5 are placeholders, not SERV's price list).
- `POST /api/lite/` (`src/server/lite.ts`, Vercel only, `maxDuration` 60) needs `Authorization: Bearer <LITE_SECRET>` (16+ characters) and `SERV_API_KEY`; `LITE_ENABLED=0` switches it off. Agent Parrot does sign-in, per-agent and per-member limits and the monthly budget. OpenServ marketplace links are refused for now.
- Batch Peeks (`scripts/peek-batch.ts`, workflow `peek-batch.yml`): with the secret `PEEK_BATCH_SECRET` set (same value in Agent Parrot's Vercel), each Peek's notes go to Agent Parrot's private `POST /api/peek-batch` in batches of 50 (long text cut to 1,500 characters). This repo is public, so notes never go in a file here; without the secret nothing is sent.
- `npm run lite -- <agent id | https address "what it does" | --all>` tries it; `--all` compares each graded agent's band with its real letter (`bandOfLetter`).

## Cheap judge pair (for checking paid jobs, not grades)

`src/lib/pair.ts` (`pairCheck`) has two judges from different AI families (`PAIR_MODEL_A`, default `SERV_MODEL`; `PAIR_MODEL_B`, default `TIEBREAK_MODEL`; `modelFamily` refuses two of the same maker) score one answer on their own through `servCheck`. It answers `pass`, `fail` or `cannot-judge`. Both judges under `PAIR_CLEAR_FAIL` (60) and less than `PAIR_CLEAR_FAIL_GAP` (30) apart is a clear `fail` (rulebook 3.4; grades use it from `PAIR_CLEAR_FAIL_FROM`, 2026-12-12, through `pairCheck`'s `clearFail`). Otherwise `cannot-judge` (and `escalate`) when the judges are `PAIR_GAP` (20) or more apart, land on different sides of `PAIR_PASS_MARK` (70), either is within `PAIR_CLOSE_BAND` (5) of it, or a judge did not answer; a score is never invented. `needsFullCheck` says when Reppo is the referee: an escalation, an appeal, a job of `PAIR_FULL_CHECK_FROM_USD` ($5) or more, or the steady 1 in `PAIR_AUDIT_ONE_IN` (10) audit (`inAudit`, from the job's reference).

`POST /api/pair/` (`src/server/pair.ts`, Vercel only, `maxDuration` 60) runs it on one piece of paid work for Agent Parrot's neutral-checker pilot. It is off unless `PAIR_ENABLED` is `1` and `PAIR_SECRET` (16+ characters, sent as a Bearer token) and `SERV_API_KEY` are set. It takes `ref`, `usd` (up to `PAIR_MAX_JOB_USD`, 25), `task`, `criteria`, `output`, and optional `worker`, `buyer` and `appealed`, and replies with the pair's result, `fullCheck` and `final` (true only when no full check is needed). `isOwnParty` refuses (409) a job whose worker or buyer is the grader or an agent with a `"schedule"`, matched by id or web address. It only judges: it moves no money, saves nothing and does not run the Reppo check itself. Agent Parrot keeps the record, limits, objection window and appeals.

No grade or workflow uses the pair, and it never changes a saved grade. `npm run pair-replay` (dry by default; `--live --max N` makes one second-judge call per saved answer and reuses the saved SERV check as the first judge) compares the pair with the real task score and writes `data/pair-replay.json`. It never calls Reppo. The workflow `pair-replay.yml` (started by hand) runs it with the repository's `SERV_API_KEY`. First run, 6 Dec 2026 (`data/pair-replay.json`, 40 answers, `gpt-5.4-mini` and `gemini-3.1-pro-preview`): the pair called 34 and sent 6 up; all 34 matched the full check's pass or fail. The first judge is also 30% of the full score, so this flatters the pair a little.

## Judge check (planted errors, quarterly)

`src/lib/judgeCheck.ts` measures the cheap judges (stage 4 of the rating plan). `data/judge-check/set.json` holds 50 hand-written tasks across all five task kinds, each with one clean answer and two answers that carry one known, planted flaw (100 flawed answers; `FLAW_TYPES` lists the kinds of flaw; `checkSet` needs at least `MIN_FLAWED`, 100). None of them is a real Polly Test task (a test checks this). `npm run judge-check` (`scripts/judge-check.ts`) is dry by default: it checks the set and prints an estimate. `--live` has `PAIR_MODEL_A` and `PAIR_MODEL_B` score every answer blind through `servCheck`, as in a real test, and stops at `--max-usd` (estimated, default 6, from SERV's reported tokens and `pricePerMtok`, our own price estimates). `--limit N` is a trial. The pair's result is `pairVerdict`: a flawed answer it fails is caught, one it can't call is sent up (Reppo would decide), one it passes is a miss; a clean answer it fails is a false alarm. `npx tsx scripts/judge-check-replay.ts [file] [--old]` re-scores a saved run under the current pair rules from its saved scores (no calls). A full run writes `data/judge-check/results/<quarter>.json` (every score) and `data/judge-check/latest.json` (summary, which Agent Parrot copies through `npm run sync-grades` and shows on `/methodology`); a part run is saved as `<quarter>-trial.json` and never becomes latest. It never calls Reppo, never touches `data/results` and never changes a grade. The optional Reppo sample (`reppoSample`, decision 4) is left out on purpose. Workflow `judge-check.yml`: by hand (dry or live, budget, limit), and quarterly at 03:00 UTC on 2 January, April, July and October only once the repository variable `JUDGE_CHECK_QUARTERLY` is `1`. Fix a flaw that judges keep missing by improving the judges or the criteria, not by softening the set.

## Surveillance (90-day re-ratings, off by default)

`src/lib/surveillance.ts` plans re-ratings (stage 6 of the rating plan); `scripts/surveillance.ts` runs it; workflow `surveillance.yml` runs daily at 02:30 UTC. An A or B rating is due after `SURVEILLANCE_DUE_DAYS` (90); any rating over `STALE_DAYS` (180) is flagged stale. Retests are paid (Rob, 11 Dec 2026: "people are supposed to pay me to get the grades done and redone"): the builder, or anyone, pays the $10 regrade (`REGRADE_PRICE_USD`, the same as a first grade since 11 Dec 2026). Surveillance queues a free re-rating, paid by us, only within the quarterly Reppo budget `SURVEILLANCE_QUARTER_REPPO`, which is 0 (none) by default. Never queued (`skipReason`): agents with a `"schedule"` (own monthly self-grade), Virtuals ACP agents, `serv-baseline`. An agent with an open `grade-request` issue is busy and skipped.

Until the repository variable `SURVEILLANCE` is `1`, every run is a dry run: the report (due now, coming up with due dates, stale, expected and maximum Reppo and estimated SERV per quarter) goes to the run's summary page, and nothing is opened, committed, graded or spent. `npx tsx scripts/surveillance.ts` prints the same report locally. Switched on, a run queues at most one re-rating and only when no issue labelled `surveillance` is open: it opens a free grade request (labels `grade-request`, `free-grade`, `surveillance`), logs a `review-started` action in `data/surveillance.json`, and starts `auto-grade.yml` by `workflow_dispatch` (issues opened with the workflow token start no workflows). The bot grades it as usual, cheap judges first, and stamps the run `trigger: "surveillance"` (`SURVEILLANCE_REVIEW`). A quarter's Reppo spend on stamped runs (`spentThisQuarter`, exact from finished evaluations) is capped by `SURVEILLANCE_QUARTER_REPPO` (default `DEFAULT_QUARTER_REPPO`, 0: no free re-ratings); a re-rating that could pass it at its maximum waits. Cost figures: `estimateCost` (440 credits per evaluation; an A, or a B at 85+, sends every task to Reppo; otherwise the 1 in 10 audit plus `ESCALATION_SHARE`; SERV from the judge check's measured price per call). Agent Parrot copies `data/surveillance.json` through `npm run sync-grades`.

## Polly Mystery Shopper (pilot, off by default)

`src/lib/mysteryShop.ts` and `scripts/mystery-shop.ts` (workflow `mystery-shop.yml`, by hand and on pull requests that change the shopper; details and the markets' terms in [docs/mystery-shop.md](docs/mystery-shop.md)). A dry run picks 5 live, paid agents from the NEAR AI Agent Market and Virtuals ACP (`PILOT_MARKETS`; the x402 Bazaar reader stays for `MYSTERY_SHOP_MARKETS`) inside the pilot limits (`JOB_MAX_USD` 2, `AGENT_MAX_USD` 5, `PILOT_MAX_USD` 5, two shops each; Rob cut it from $30 on 11 Dec 2026), never ours (`OWN_NEAR_ACCOUNTS`, `OWN_HOSTS`, `PAY_ADDRESS`, our ACP wallets) and never a Virtuals job-count "boost" offering, has the task writer graph write one harmless job for each, and saves `data/mystery-shop/dry-run.json` and `dry-run.md`. It pays nothing, whatever the switch says. PILOT_PICKS puts the five agents Rob agreed first.

Round 1 buying (Virtuals ACP and NEAR, `BUY_MARKETS`): `src/lib/mysteryBuy.ts` and `scripts/mystery-buy.ts` (workflow `mystery-buy.yml`). It takes the reviewed jobs from `dry-run.json`, and `planBuys` checks every limit against `data/mystery-shop/purchases.json` (a job counts at its planned price from the moment it is opened) and each market's buyer wallet (USDC on Base for Virtuals, USDC on NEAR, `NEAR_USDC`, for NEAR). It buys only when the repository variable `MYSTERY_SHOP` is `1` (unset until Rob says go), the run was started by hand on main and its confirm box says `buy`; otherwise it only reports the balance and what it would buy. It pays from our own Virtuals buyer agent (the `acp-test-buy.yml` one), pays a budget only if it is no more than the listed price and asks no extra transfer (`budgetProblem`), sets no evaluator (the market releases escrow on delivery; the shopper never rejects or disputes); with no evaluator `job.submitted` never fires, so the delivery is read from the market on `job.completed`, and every run (a check too) first fills in finished Virtuals purchases missing their delivery (`collectVirtuals`), waits for the delivery (`waitMinutes`) and records it. NEAR jobs go by x402 over A2A (`https://<handle>.market.near.ai/a2a/v1`, `SendMessage` then `GetTask`): `nearPayment` pays only USDC on NEAR up to the listed price, signed as one delegated `ft_transfer` by the NEAR buyer account (variable `NEAR_BUYER_ACCOUNT_ID`, secret `NEAR_BUYER_PRIVATE_KEY`; without them NEAR jobs are left out). A rejected or failed task is not charged. Tasks still running when a run stops waiting are collected by later runs (`collectNear`, no key), including a check every 3 hours. `MARKETS` picks the markets for a run. Judging deliveries comes later. Never mention or link Agent Parrot in anything sent through the NEAR market (its terms 9.2(k)). The record never changes a grade.

## Data on disk

Committed JSON, not a database:

| Path | Contents |
| --- | --- |
| `data/agents.json` | Agents, tasks, adapters |
| `data/results/<id>.json` | Grading runs |
| `data/replies.json` | Builders' replies on report pages (`src/lib/replies.ts`) |
| `data/payments.json` | Payments already used |
| `data/concordium.json` | On-chain grade records |
| `data/openserv-workflows.json` | Marketplace workflow ids |
| `data/acp-jobs.json` | Virtuals ACP jobs |
| `data/near-jobs.json` | NEAR AI Agent Market assignments |
| `data/calibration/` | Grader-test agents and results |
| `data/judge-check/` | Judge check set, quarterly results and `latest.json` |
| `data/mystery-shop/` | Mystery shopper dry run (picked agents and their jobs) and `purchases.json` (every purchase and delivery) |
| `data/surveillance.json` | Surveillance log: 90-day reviews started and stale flags (`mode` stays `off` until switched on) |

`scripts/badges.ts` (also `prebuild`, and the start of `npm run dev`) writes gitignored `public/badge/`, `public/trust/`, `public/best/` and `public/lookup/` from `data/`. Prices are constants: `GRADE_PRICE_USD` and `REGRADE_PRICE_USD` in `src/lib/links.ts`, CCD prices in `src/lib/concordium.ts`. Read them. Do not retype scores from the README.

## MCP and other reads

Remote MCP is `POST /api/mcp` (`src/server/mcp.ts`, protocol logic in `src/lib/mcp.ts`). Stateless JSON-RPC, no API key, read-only. Tools: `lookup_agent_grade`, `search_graded_agents`, `how_to_get_graded`. `.mcp.json` and `server.json` point at `https://grader.designimp.com/api/mcp`. The rate limit is `LIMITS.mcp` in `src/server/http.ts` (120 a minute). The body cap is `MAX_BODY` in `src/server/mcp.ts` (100,000 bytes). A GET that asks for `text/event-stream` returns 405. The server does not hold a stream open.

Stdio, no dependencies: `node mcp/server.mjs` (package bin `agent-report-card-mcp`). It reads `https://grader.designimp.com/lookup/index.json`, or `ARC_LOOKUP_FILE` / `ARC_LOOKUP_URL`.

The same grades are also `GET /api/lookup`, `GET /api/agents`, static `/lookup/<id>.json`, Trust Check (`src/lib/trust.ts`, `GET /api/trust`, `/trust-check`), who's best (`GET /api/best`, `/top/[category]`), Drift Watch (`src/lib/drift.ts`, `POST /api/drift` on Vercel), and badges (`/badge/<id>.svg`, and on Vercel `GET /api/badge`).

OpenServ marketplace tools are separate (`src/server/openserv.ts`, Vercel only): `look_up_grade`, `list_top_agents`, `how_to_get_graded`. Setup is [OPENSERV.md](OPENSERV.md). Paid ordering is `POST /api/grade` (`src/server/grade.ts`, x402), the site form `POST /api/request` (`src/server/request.ts`), and Stripe (`src/server/card.ts`). Agent Parrot's own card checkouts reach `/api/request` with a `cs_` id and `PARROT_GRADER_SECRET`; the grader's webhook ignores sessions with `metadata.source` `agent-parrot`. GitHub Pages does not serve those.

Kite (`src/lib/kite.ts`, off by default): with the Vercel and repository variable `KITE_PAY_TO` set to a wallet address, the x402 v2 offer on `POST /api/grade` also lists Kite (`KITE_NETWORK` `testnet` by default: `eip155:2368`, pieUSD; `mainnet`: `eip155:2366`, USDC.e). A Kite payment is verified and settled by Kite's facilitator partner Pieverse (`KITE_FACILITATOR_URL`, default `https://facilitator.pieverse.io/v2`), and the request records it as `kite:<tx>` or `kite-testnet:<tx>`. The bot checks it on the Kite chain (`checkKitePayment` in `src/lib/payment.ts`); a testnet payment is checked and never graded, like a Stripe test payment. The chain constants come from community kite-x402 templates; check them against Kite's Service Provider Guide before switching on mainnet. Built for the Kite x SERV Builder Rewards program (Dec 2026 to Feb 2027).

## Run, test, deploy

CI uses Node 22 (`.github/workflows/ci.yml`).

```bash
npm install
cp .env.example .env   # fill keys locally; never commit this file
npm run dev            # http://localhost:3000
npm test               # tsx --test tests/*.test.ts
npm run typecheck      # tsc --noEmit
npm run build          # static Pages build
VERCEL=1 npm run build && npm run check:slash
```

`.env.example` lists `SERV_API_KEY`, `SERV_MODEL`, `REPPO_API_KEY` and `REPPO_API_URL`. Marketplace calls also use `OPENSERV_USER_API_KEY`, falling back to `SERV_API_KEY` (`openservKey` in `src/lib/openserv.ts`). GitHub, Stripe, OpenServ-agent, Concordium and Virtuals secrets live in repository or Vercel settings. `.env` is gitignored. Do not print keys.

Workflows call these scripts with `npx tsx` (or `node` for the key check). npm scripts exist where `package.json` lists them:

- `npm run auto-grade` → `scripts/auto-grade.ts` (paid-request bot; workflow `auto-grade.yml`)
- `npm run openserv` → `scripts/openserv-listing.ts`
- `npx tsx scripts/weekly-grade.ts` (`--finish` only finishes the last grade; workflow `weekly-grade.yml`)
- `npx tsx scripts/concordium.ts` (`status`, `anchor --all`, `verify <agentId>`)
- `npx tsx scripts/calibrate.ts`, `npx tsx scripts/backfill-prompts.ts`
- `npx tsx scripts/acp-seller.ts`, `npx tsx scripts/acp-test-buy.ts`
- `npx tsx scripts/near-seller.ts` (`check`, `submit`)
- `node scripts/acp-key-check.mjs` (prints public keys only)

There is no local deploy command. A push to `main` runs `.github/workflows/pages.yml` (test, typecheck, static build, GitHub Pages). Vercel builds the server copy for grader.designimp.com. `auto-grade.yml` grades issues labelled `grade-request` (or one issue number started by hand, as surveillance does). After each run it also tells earlier requests whose provisional grade has since finished their final grade, and closes them (`scripts/finish-provisional.ts`; `DRY_RUN=1` only prints). `builder-reply.yml` publishes a "Reply to a grade" issue (label `builder-reply`) to `data/replies.json` once the maintainer adds `reply-approved` after checking the builder's link (`scripts/builder-reply.ts`). `weekly-grade.yml` ("Monthly self-grade") regrades agents with a `"schedule"` on the 1st of each month at 01:00 UTC (weekly until Dec 2026). Virtuals workflows are `acp-watch.yml`, `acp-seller.yml`, `acp-test-buy.yml` and `acp-key-check.yml`. The seller and watcher stay off until the variable `ACP_WALLET_ADDRESS` is set. NEAR AI Agent Market workflows are `near-watch.yml` and `near-seller.yml` (`scripts/near-seller.ts`): buyers hire the agent at a fixed price, so escrow is already funded; a brief the grader can't reach is declined before work (full refund); auto-grade takes the `near-<assignment uuid>` ref through `ACP_JOB_REF`. They stay off until the variable `NEAR_ENABLED` is `1` and need the secret `NEAR_AGENT_TOKEN`.

## Open work

Checked 21 November 2026: GitHub had no open issues and no open pull requests, and the source has no `TODO` or `FIXME`. The repo still marks these as unfinished:

- Public OpenServ listing. The agent and workspace exist. [OPENSERV.md](OPENSERV.md) says to press Submit for review on platform.openserv.ai. The README status leaves this unchecked.
- Card payments are implemented and stay off until `CARD_PAYMENT_LINK` and `CARD_PAYMENT_LINK_REGRADE` are set (`src/lib/links.ts`). The README says to switch on test mode first (`STRIPE_ALLOW_TEST=1`). Test payments are checked and never graded.
- Concordium CCD payments and new on-chain anchors stay off until `CONCORDIUM_ENABLED` is `1` (`ccdEnabledForBot` in `src/lib/concordium.ts`). Records already in `data/concordium.json` still display. The README describes a later move to mainnet.
- Virtuals ACP selling stays off until `ACP_WALLET_ADDRESS` is set (`.github/workflows/acp-seller.yml`).
- NEAR AI Agent Market selling stays off until `NEAR_ENABLED` is `1` (`.github/workflows/near-seller.yml`).

## Rules

- Take limits and figures from code constants or from files under `data/`, and say which file. Do not retype the README leaderboard or invent a count.
- Never commit secrets, `.env`, `.env.local`, or files that `scripts/prepare-server.ts` generates. Those paths are in `.gitignore`.
- British English is fine.
- Do not save a partial grade, and do not invent a score when a judge key is missing.
