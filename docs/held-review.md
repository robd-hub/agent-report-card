# Reviewing a held grade

A grade is held (`src/lib/gradeGuard.ts` `needsReview`, rulebook 3.5) when an agent whose tools work on an account scores under `HOLD_BELOW` (65), or, from rulebook 3.8, `HOLD_ABOVE` (90) or more. It sits in `data/held/<id>.json`, unpublished, with nothing sent to Reppo. The grade request issue says it is held. Public wording never names who does the pre-read: it says the failing answers are "pre-read", then checked by the maintainer.

## 1. Pre-read (a coding agent)

Run `npx tsx scripts/held.ts show <id>`. For each task it prints the score, the task, the start of the answer, and "looks like setup" where the answer is only a "not found", empty or "not allowed" reply.

For a high hold, look for the opposite: tasks that only the test account makes easy (they name records the maker set up for us), or answers that read the account back without doing the task. If none, the high score is real.

Decide one of two verdicts and give the maintainer one line plus the evidence:

- **Setup problem**: the answers show our side failed, not the agent. Signs: the tool says the thing we asked about doesn't exist (an empty test account), a key error, tasks that name data the account doesn't have, or tasks the agent's tools can't do at all. Evidence: the task ids and the replies that show it.
- **Real result**: the agent reached real data and got it wrong, made something up, ignored the task, or its tools broke on valid input. Evidence: two or three task ids with what was asked and what came back.

Example: "Setup problem: 6 of 8 tasks ask about site 'x', and every tool replied site_not_found (core-1, core-2, core-4...)."

Don't post the verdict on the public issue; give it to the maintainer.

## 2. The maintainer confirms

- Real failure: `npx tsx scripts/held.ts release <id>`, then `npm run grade -- --watch <id>` if it says answers still go to Reppo. Commit `data/`, and reply on the issue with the grade.
- Setup problem: `npx tsx scripts/held.ts drop <id> "why, in one public sentence"`. Commit `data/`. Reply on the issue with what the builder needs to fix (for example a test account with data in it) and offer a free retry. If the tasks themselves were the problem (they name things only our account would have), remove the agent's saved tasks too, so the retry writes new ones.

Never rescore a held grade by hand: it is published as scored, or dropped. A grade already published and later found unfair: `npx tsx scripts/held.ts withdraw <id> "why"`. Release, drop and withdraw all add a line to the public `data/review-log.json`, so the reason must be fit to publish.

## Tasks written from the account (built 18 Dec 2026)

For a server reached with its maker's key, the grader now reads what the test account holds before it writes tasks (`sampleAccount`, rulebook 3.6), so tasks only name records that are there. Still not built: retrying a held run automatically on freshly written tasks.
