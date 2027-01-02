# Agent Report Card

Grades AI agents A to F for Agent Parrot. A wrong grade harms a real maker, so correct comes before cheap, and cheap before fast.

## Stack

Next.js 15, React 19, TypeScript, Node 22. Vercel serves grader.designimp.com; GitHub Pages keeps a static copy. Data is JSON in `data/`. Grading is `scripts/grade.ts` and `src/lib/`; API handlers are `src/server/`. The detail is in [docs/grader-guide.md](docs/grader-guide.md).

## Build and test

```bash
npm ci
npm test                               # every test, free
npx tsx --test tests/practice.test.ts  # practice run of the grader, start to finish, free
npm run costs                          # what each full test has really cost
npm run typecheck
npm run build
```

## Top 3 mistakes

1. **Paying to find a bug.** Run the practice test first, then tell Rob the most the run can cost and wait for his yes. A full test costs us about $2.75 to $3.25 when an A is possible, and sells for $5 (`GRADE_PRICE_USD`, which must match Agent Parrot's `src/prices.js`). Each test's real cost is saved in `data/spend/`; use `npm run costs` rather than this estimate once it has entries.
2. **Asking questions nobody checked.** `src/lib/questionCheck.ts` looks up the right answers for a new MCP test. When you write a question by hand, look its answer up in the original source and start the criteria with "Checked right answer:". Make sure it suits the agent: a search tool is not a writer. This repo is public, so save it in the private `polly-task-bank` (`questions/<agent id>.json`), never in `data/agents.json`.
3. **Stopping a slow run.** Some servers limit how fast we may call, so 12 to 25 minutes is normal. Let it finish.

## When something breaks

Stop and answer these three, to Rob and in [docs/faults.md](docs/faults.md), before the work goes on:

1. **What were the faults?**
2. **What do we learn from this?**
3. **How do we prevent it?** Name the check, and say if it is built.

A low score on a good server is our fault until checked. After a change to the test driver, run `npm run tester-replay` (free, live servers) before asking Rob to merge, and add a case to it for every new fault. Before starting on the grader, read the newest entries in the fault log. The same fault twice means the prevention failed: fix that, not only the fault.

## Done means

- Every run ends in one state: Accepted, Blocked (a retry can't fix it) or Exhausted (still failing after 3 tries), with the reason printed. A grade is published only when Accepted. Never go around the checks in `src/lib/preflight.ts` and `src/lib/runGate.ts`.
- A stopped run is carried on, not started again: `npm run grade -- --resume <id>` for a test, `--resume` on `npm run peek-batch` for a Polly Peek or Deep Peek. Saved answers are never paid for twice.
- Every full test stops when its answers are in. Read them all (`npx tsx scripts/answers.ts read <id>`), then approve with Rob's OK (`finish-grades.yml`, `approve`), because that is when Reppo is paid.
- A grade is done when someone has read every answer and score, not only the letter. If our tester was at fault, redo only that question (`redo/` in the private task bank, `redo.yml`).
- A deploy is done when the live page returns 200 and shows the change.
- After 2 failed retries, stop and tell Rob why.
- Never merge, publish or spend without Rob's OK. Never commit secrets.

## Added when something breaks

One line each, newest first.

- 2 Jan 2027: a check that warns in one direction needs its other direction. Judges were told which facts we didn't find and never where the found ones stand, so one gave 18 to an answer that said it plainly (`missingNote`).
- 2 Jan 2027: when a kept score changes, work the spread out again from the three scores. A redo left the old spread, and AWS was shown as steady when one task's scores were 30 points apart (`spreadOf`).
- 1 Jan 2027: check where a question's answer stands, not how the question is worded. We refused questions that said "example", and the next one asked for the same sample value as "the default shown" (`withoutCode`).
- 1 Jan 2027: a question about something made up must reach the server as it is written. Our driver put "$statx" right to "$state", so the server never got to say "not found" and was marked 35 (`src/lib/asWritten.ts`).
- 1 Jan 2027: a script run by hand starts workflows that the same script in a workflow never does. Taking "needs-attention" off an open request starts a paid test: close the request first. What a paused test must still know when it goes on is saved with it (`src/lib/unfinished.ts`).
- 1 Jan 2027: a part that depends on a model gets its own rehearsal with the real model before merging (`scripts/hire-rehearsal.ts`). We tried three merged fixes on live hires, and each showed only the next thing that broke.
- 1 Jan 2027: a server's daily limit is not its answer. Firecrawl's free calls ran out mid-test and nine refusals were marked. The run now stops and is carried on after the reset (`dayLimitReached`).
- 1 Jan 2027: a rule given to a model is a request, not a check. The Peek's writer was told not to use example.com, and nothing stopped it. Hold such a rule in code (`src/lib/peekRequest.ts`), and read the whole prompt for a line that says the opposite.
- 1 Jan 2027: read what a free replay brought back, not only that it says "found". Ours took an 89 that was a price difference for a price, and a paid redo went ahead on it.
- 1 Jan 2027: two checks of one thing must use one rule. A question confirmed by its fact's value was refused seconds later for its label. After a run stops, read the code on to its end for the next thing that could stop it.
- 1 Jan 2027: before building a fix from a log, check which rulebook it was made under. We fixed the question writer from logs older than rulebook 5.0, and the first try on the new rules failed.
- 1 Jan 2027: one pass is not proof. Look at how close it came to failing, and try every case the buyer will. Our one test hire needed three of four rounds for its questions; then five of NEAR's six got no grade.
- 1 Jan 2027: when a limit in code overrules both judges, read that answer first. "Obsoleted by" wasn't in our word list, and a server that said it plainly was held to 40.
- 1 Jan 2027: a free check that finds none of the facts is a warning about our tester. Before a paid test, find out why. On the first shopping server we went on, and most of the low scores were our searches: four products in one.
- 1 Jan 2027: look a limit up in the guide and in the API reference before asking about it. OpenAI's own pages gave two different numbers for one, and both judges credited the one that wasn't in the answer.
- 31 Dec 2026: before believing a low score on a multi-page question, look at which pages the server listed and whether our tester opened them. In the first trial it had left three unopened.
- 31 Dec 2026: a refused call is not a refused tool: switch off our own optional extras and call again first. And a marking rule that must hold is held in code for every judge (`src/lib/limits.ts`), not only asked of them.
- 30 Dec 2026: this repo is public, so a question saved here before its test can be read by the maker. Six servers' questions and answers were. Unasked questions and redo plans go in the private task bank (`src/lib/privateQuestions.ts`).
- 30 Dec 2026: check what the judges are shown, not only what the answer holds. A cut hid two facts and Reppo gave 45 to a complete answer (`shownToJudges`).
- 30 Dec 2026: judges see the right answer in the marking and can credit it to the server. `src/lib/missingFacts.ts` searches the answer for each fact; read any doubt it raises before believing a high score.
- 30 Dec 2026: a model says "no call" in many ways ("none", null, a sentence). Accept them, and when a reply can't be read, ask once more and put the reply in the error, or nobody can tell what went wrong.
- 29 Dec 2026: before quoting the price of a redo, count the answers Reppo skipped too; if the new run could be an A they are all scored (AWS: 6, not 3).
- 29 Dec 2026: a redo plan holds a copy of the grade; a score that arrives later makes it out of date, and carrying it out would throw that score away.
- 29 Dec 2026: a workflow that shares a concurrency group needs `queue: max`, and saves with `scripts/save-results.sh`; GitHub silently cancelled waiting grade requests.
- 29 Dec 2026: read a model's reply with `src/lib/json.ts`, never a pattern from the first `{` to the last `}`; that joins two objects, and a score quoted from the answer could be read as the judge's.
- 29 Dec 2026: never swallow an error from a judge or a workflow (`catch`, `|| true`); a hidden failure cost money and published unfinished grades.
- 29 Dec 2026: a changed price must also change where the card button goes; a fixed Stripe link keeps charging the old amount.
- 29 Dec 2026: check what the judges were shown before trusting a low score; a cut answer hid a correct fact.
