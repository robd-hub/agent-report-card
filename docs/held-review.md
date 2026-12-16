# Reviewing a held grade

A grade is held (`src/lib/gradeGuard.ts` `needsReview`, rulebook 3.5) when an agent whose tools work on an account scores under `HOLD_BELOW` (65). It sits in `data/held/<id>.json`, unpublished, with nothing sent to Reppo. The grade request issue says it is held. Public wording never names who does the pre-read: it says the failing answers are "pre-read", then checked by the maintainer.

## 1. Pre-read (a coding agent)

Run `npx tsx scripts/held.ts show <id>`. For each task it prints the score, the task, the start of the answer, and "looks like setup" where the answer is only a "not found", empty or "not allowed" reply.

Decide one of two verdicts and give the maintainer one line plus the evidence:

- **Setup problem**: the answers show our side failed, not the agent. Signs: the tool says the thing we asked about doesn't exist (an empty test account), a key error, tasks that name data the account doesn't have, or tasks the agent's tools can't do at all. Evidence: the task ids and the replies that show it.
- **Real failure**: the agent reached real data and got it wrong, made something up, ignored the task, or its tools broke on valid input. Evidence: two or three task ids with what was asked and what came back.

Example: "Setup problem: 6 of 8 tasks ask about site 'x', and every tool replied site_not_found (core-1, core-2, core-4...)."

Don't post the verdict on the public issue; give it to the maintainer.

## 2. The maintainer confirms

- Real failure: `npx tsx scripts/held.ts release <id>`, then `npm run grade -- --watch <id>` if it says answers still go to Reppo. Commit `data/`, and reply on the issue with the grade.
- Setup problem: `npx tsx scripts/held.ts drop <id>`. Commit `data/`. Reply on the issue with what the builder needs to fix (for example a test account with data in it) and offer a free retry. If the tasks themselves were the problem (they name things only our account would have), remove the agent's saved tasks too, so the retry writes new ones.

Never rescore a held grade by hand: it is published as scored, or dropped.

## Later idea (not built)

Before holding, the grader could retry once on a fresh account or with freshly written tasks that first list what the account holds. If the retry scores normally, the first run was a setup problem and no manual review is needed. Needs makers to give keys that can create or list their own data, so it is a later step.
