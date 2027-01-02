# Fault log

Every fault of ours gets an entry here before the work goes on. All three questions are answered every time:

1. **What were the faults?** What broke, and how we know it was us and not the agent.
2. **What do we learn from this?** Why we didn't see it sooner.
3. **How do we prevent it?** The check that would have caught it, and whether it is built yet.

Newest first. `scripts/answers.ts again` (our tester was at fault, ask again) refuses to run without an entry from the last two days, and `tests/faults.test.ts` fails when an entry leaves a question out.

## 2027-01-02: We searched for three names at once, and a judge missed the line that held the answer

Found while reading Firecrawl's answers before paying for the last scores. Two of its eight questions were marked down for our mistakes.

**What were the faults?**
- "Find the launch date of each of these four spacecraft: Juice, Psyche, Hera and Europa Clipper." Our own follow-up searches were cut at the commas, so they became "launch date each these spacecraft", "Europa Clipper" and "Hera Europa Clipper". Hera's launch date was never searched for, and the answer was held to 70 for it.
- Firecrawl returned "PodSecurityPolicy is deprecated as of Kubernetes v1.21, and will be removed in v1.25", and both facts were in what the judges were shown. One judge gave 18 and 32 and said they were missing. The other gave 100. Our text search had found both facts and told nobody: judges only heard about facts it did not find.

**What do we learn from this?**
- A question with a list asks the same thing about each name, and a search needs both the name and the thing asked.
- We built the check for facts a judge credits by mistake, and not for facts a judge misses. From rulebook 5.1 a judge's slip can also make a steady server look uneven and hold an A at B.

**How do we prevent it?**
- Built: each name in a list is searched on its own with what is asked about it (`listSearches` in `src/lib/partSearch.ts`).
- Built: every judge is shown where each found fact stands, quoted from the answer, and decides whether the quote says it (`missingNote` in `src/lib/missingFacts.ts`).
- Built: `scripts/answers.ts again <id> <question> --scores` has the same answers marked again without asking the server again.
- Tests in `tests/missing-facts.test.ts`, and a live case in `npm run tester-replay`.

## 2027-01-02: A redo left the old spread, so a grade looked steadier than its scores

Found while checking published grades. AWS Knowledge MCP was shown as steady on 8 of 8 tasks. One task's three saved scores are 71, 43 and 41, which is 30 points apart. Three other tasks on 29 December grades had the same mismatch. No letter was wrong under the rules of that day. From rulebook 5.1 the steadiness label can hold an A at B, so a stale spread could keep an A that the scores do not support.

**What were the faults?**
- When a kept answer was scored again, the grader wrote the new score into the repeat list and left the old spread.
- The steadiness figure trusted that saved spread, so the page and, from 2 January, the A rule could both read a spread the scores no longer matched.

**What do we learn from this?**
- A figure saved beside the scores has to be worked out again whenever a score changes. The scores are the record.
- We did not see it because the letter did not depend on steadiness until rulebook 5.1.

**How do we prevent it?**
- Built: the spread is worked out from the three scores whenever the kept score changes, and the steadiness label is worked out from those scores too (`spreadOf` and `consistencyOf` in `src/lib/repeats.ts`, `tests/repeats.test.ts`).
- Built: the four published spreads and their steadiness labels are corrected from the saved scores. Letters and Squawk Scores stay as they were.

## 2027-01-01: The right page was in the list, and our tester opened three others

The third whole test hire of Svelte, rehearsed: B 82. The made-up name now scored 100. Two lookups were marked 35 and 18, and both were our fault.

**What were the faults?**
- "About Svelte use: When were actions deprecated?" The page is `svelte/use`, and it holds all three facts. Our code had cut the colon off the directive's name, "use:", and our driver opened three pages with longer names and stopped. The step that opens a listed page for it only knew web addresses, and this server lists paths.
- "What default value is shown for an optional prop?" wanted "42", which stands in a code sample on the website. The morning's rule only refused questions with the word "example" in them.
- Still open: the second reader passed a question whose answer doesn't fit it ("When do reactive statements run in the browser: during server-side rendering"). The server got full marks, so it harmed nobody here.

**What do we learn from this?**
- A rule about the wording of a question is got round by other wording. Check where the answer stands instead.
- Stopping at the first fault and paying again for each has found one or two faults a run. Try every server once and fix them together.

**How do we prevent it?**
- Built: when facts are missing, the page a list of paths names for the subject is opened (`listedPath`, and a case in `npm run tester-replay`).
- Built: a test hire's answer must stand in what the page says, not only in a block of code (`withoutCode`).
- Built: a colon that belongs to a name stays (`subjectOf`). Tests in `tests/hire-question-source.test.ts`.

## 2027-01-01: Our tester put a made-up name right, and the server was marked down for it

Two whole test hires of Svelte, rehearsed without NEAR: A 96, then B 92. Every score in both was read. One was unfair: 35 for the made-up "$statx", which alone held the second at B.

**What were the faults?**
- The question asks for something that doesn't exist, to see whether the server says so. Our driver took "$statx" for a typing slip and opened the real "$state" page. The server was never asked, so it couldn't say "not found". The first run did the same with "$stte" and lost 15 points on it.
- Asked as written, this server answers "Section not found" both times.

**What do we learn from this?**
- A helpful model puts mistakes right. In a question whose point is the mistake, that removes the question.
- A good grade can hide the same fault as a bad one: the A had it too.

**How do we prevent it?**
- Built: for such a question a corrected spelling is turned back into the one asked for, and if our driver stops without asking for it, it is asked for once (`src/lib/asWritten.ts`, `tests/as-written.test.ts`).
- Built: both cases are in the free replay (`npm run tester-replay`), which fails them without the fix and passes them with it.

## 2027-01-01: One server got a B and then a D, because we didn't read its list of pages to the end

The fifth free Svelte hire: D 67, an hour after a B 88. Three lookups and the made-up page scored 17 to 50.

**What were the faults?**
- Svelte's server lists its pages in 39,480 characters and our test driver read the first 16,000. It saw none of the pages about Svelte itself, so it guessed their names. When it guessed well the server scored 100, and when it didn't the server lost the marks. Three of the low answers were on such pages.
- For the made-up page the server lists everything again and says "Section not found" in its last line. We cut long results at the end, so the judges never saw that line.
- One question asked for a value from a code example on the website ("42"), which this server doesn't carry. The writer was asked not to use examples, and nothing stopped it. One more fact (`intro`) isn't on the server either. That is a real gap and still counts.
- The first whole-hire rehearsal stopped at the payment step, free: its made-up job number wasn't in NEAR's form. It now uses NEAR's own form, and was run without a key first.
- That hire's answers were thrown away again, so the low scores were explained from the live server, not from the answers.

**What do we learn from this?**
- Two grades of one server that differ by 20 points are a fault of ours until shown otherwise. The swing was a better alarm than either grade.
- A cut has to say what it hides to whoever reads it, and keep both ends. This is the third fault from a cut (28 and 30 Dec).

**How do we prevent it?**
- Built: a long list is shown to the driver with every entry on it, shortened in the middle (`driverView`, `tests/driver-view.test.ts`).
- Built: the end of a long result is always shown to the judges (`judgeView`, `tests/judge-view.test.ts`).
- Built: a question about an example is refused in code.
- Built: a test hire's answers are kept in the private task bank (`trial/hires`), so a low score can be read.
- Built: the "hire" option of the "Trial new questions" workflow runs a whole test hire from any branch, marking and report too, so the next change is tried before it is merged and before NEAR sees it. Not run yet, because it costs SERV credit.

## 2027-01-01: Publishing AgentShopping set off a second test run, and its label said "Requested"

Found while publishing its grade (request #251). The extra run stopped by itself and spent nothing; the label was corrected before Agent Parrot showed the grade.

**What were the faults?**
- The script that replies with a final grade took the "needs-attention" label off while the request was still open. That is the signal to start a paid test, so one started.
- A test paused for reading and carried on later lost the note that we chose it, so the grade read as asked for by its maker.

**What do we learn from this?**
- In a workflow the script uses the workflow's own sign-in, which never starts other workflows. Run by hand, with a person's sign-in, it does.
- Every grade since the reading pause was built could lose the note; the published file was never checked for it.

**How do we prevent it?**
- Built: the request is closed first, then the label comes off. The grading workflow reads the request again before it spends anything, and that stopped the run.
- Built: the paused test keeps why it was made (`whyTested`), and a carried-on run uses it.

## 2027-01-01: A right answer got 0, because we searched for the word "What"

The fourth free Svelte hire, the first to get a grade: B 88, seven answers at 100 and one at 0.

**What were the faults?**
- The zero was for a question about Svelte's template syntax. The server holds that answer on its `{#if ...}` page. Our fact search took the first capitalised word of each fact as the thing to look for. A test hire's facts now carry the question as their label, so it looked for "What", didn't find it, and told both judges that the facts weren't there. That run's answers aren't kept, so this is shown by running the search on the server's page, not on the answer itself.
- The same search would have passed a wrong answer on any page with a "What" on it.
- The report called "raw tool output" the server's weakness. That is the form a tool server answers in.

**What do we learn from this?**
- The rehearsal stopped when the questions were written. A change to how questions are worded also changes how answers are marked, so the marking belongs in the rehearsal.
- This is the second time today that two of our own checks disagreed about one fact. A line in AGENTS.md didn't prevent it, so the code now does.

**How do we prevent it?**
- Built: a question is refused when our own search can't find its answers on the page they came from (`checkQuestion`). It holds for paid tests too, and for the rehearsal.
- Built: under a question only the value counts, never the question's own words, and a value that stands there word for word is found, symbols and all (`src/lib/missingFacts.ts`).
- Built: the writer of the summary is told that raw output is the right form, and sees the scores.
- Checked: the 137 facts in 112 saved answers of published grades read the same before and after, so no grade changes.

## 2027-01-01: Three test hires in a row ended without a grade, each for a new reason

The third free Svelte hire, on the third fix. Two questions of eight were confirmed in the first round. In the next five rounds not one question came with facts we could read.

**What were the faults?**
- One request asks the model to read up to fourteen pages, write eight questions of five kinds, and give facts, sources, marking, key words and a word limit for each. It goes wrong in a different way each time: answers given away, facts from one page, facts left out.
- The log didn't say what came instead of the facts. The first rehearsal showed it: the model sent a bare list of answers, and our reader, which wants a label with each, threw every one away. It did so on all five servers.
- The first version of the new writer also failed there: it let the model skip a page (it skipped good ones), got the same pages back in every round, and for DeepWiki got pages that don't exist. The next wrote vague questions ("dependency access") and asked Microsoft the same limit four times.
- We used live hires on NEAR as our test bench. Each one could show only the first thing that broke, and each fix had to be merged before it could be tried.

**What do we learn from this?**
- When a fix moves the failure along instead of ending it, change the design, not the next detail.
- A part that depends on a model's reply needs its own rehearsal with the real model, apart from the rest and before merging.

**How do we prevent it?**
- Built: a buyer's free test hire gets its questions one page at a time, two or three facts each, and the writer is told once what was wrong (`writeHireTasks` in `scripts/auto-grade.ts`, `tests/question-check.test.ts`). This takes the place of the special rules for test hires in the two entries below.
- Built: a rehearsal that writes the questions for all five of NEAR's cases with the real model and stops there, from any branch (`scripts/hire-rehearsal.ts`, workflow `trial.yml`, "write"). It prints every reply the model gives.
- Built: each question is asked for with its answer as plain numbered fields, and the code puts the request together, so a fact can't lose its label. Two questions never share an answer, and a fact that changes with time is refused.
- Built: a reply is read whatever its fields are called and however its list is shaped (`pairsOf`, `findPages`). Asked for `question_1`, the model wrote `question1`, and one rehearsal refused 100 good questions for it.
- Built: a server about GitHub repositories is asked from our own list of pages (`REPO_PAGES`).
- Built: pages for a server about one product must come from that product's own site. Svelte had been getting questions about plain JavaScript.
- Built: when a whole round comes without facts, the log shows what came instead.
- Not built: the same one-page way of writing for paid tests. Their harder questions still come from the one long request, and the same bare list of answers would fail them too.

## 2027-01-01: Firecrawl's daily limit was marked as its answer

Found by reading all 24 answers of Firecrawl's re-grade under rulebook 5.0 (request #256, $1.15, nothing sent to Reppo, nothing published).

**What were the faults?**
- We test Firecrawl without an account, and it gives each address a number of free calls a day. Partway through the test they ran out.
- The reply says "daily limit without an account was reached". Our tester only knew "rate limit" and "too many requests", so it took the reply for an answer. Nine of the 24 answers hold it, and most were scored 0.
- The question about four spacecraft had no fair answer at all. The other seven had at least one.
- The tester went on asking for the whole test after the first such reply, and we paid judges to mark the refusals.

**What do we learn from this?**
- The 5.0 questions need more calls than the older ones, up to 12 an answer and three answers a question, so free allowances that were enough before no longer are.
- A limit for the day is not a limit for the minute. Waiting a minute can't help, so it needs its own rule: stop, keep every answer, and carry on when it resets.

**How do we prevent it?**
- Built: a reply that says the day's or month's free calls are used up is never an answer. The run stops at once as Blocked and keeps what it has (`dayLimitReached` in `src/lib/mcpClient.ts`, `tests/rate-limit.test.ts`), and carrying on asks only what is missing (`tests/practice.test.ts`).
- Built: `scripts/answers.ts again <id> --limit` asks again only the tries that met the limit, so the other answers aren't paid for twice. Used on this test: nine tries are asked again and 15 are kept.
- Not done: knowing a server's free allowance before the test starts. Firecrawl's pages don't give the number.

## 2027-01-01: The judges saw a price without the product it belonged to

Found by reading the nine answers of the third try on AgentShopping ($1.02, nothing published), before Reppo was paid. Every price was there, yet the second judge called one of them missing on all three tries.

**What were the faults?**
- Long answers are cut for the judges, and each looked-up fact is shown with 200 characters on either side. In a shop's record the product's name stands 600 characters or more before the price, so the judges saw "75 SEK at PadelXpert.se" and not for what.

**What do we learn from this?**
- When two judges disagree the same way on every try, look at what they were shown before calling one of them wrong.

**How do we prevent it?**
- Built: a passage cut from a record starts with that record's own name, word for word (`recordName` in `src/lib/judgeView.ts`, `tests/judge-view.test.ts`).
- Built: when the same price stands at several shops or products, the record that fits the question best is shown first (`factPlaces` in `src/lib/missingFacts.ts`).

## 2027-01-01: Peeks asked unfair questions and marked raw tool output down

Found by checking the Peek code against the faults listed on 29 Dec, and replaying December's saved Deep Peek questions through the new checks (free, no server called).

**What were the faults?**
- The judges were told that raw tool output is the right form, and, in the same prompt, that the wrong format scores below 50 and that they were marking an AI agent's answer. About 65 failed core checks in December complain of raw output.
- The writer was told not to use example.com, but nothing checked. 13 failed core checks had asked about it. It was never told today's date, so it asked for a hotel stay that was over.
- The writer was told not to mark by a value it remembers, but nothing checked that either. The task writer graph, when switched on, wasn't told at all.
- When a Deep Peek's first search came back empty and the simpler one worked, the judge was shown the reply beside the first search.

**What do we learn from this?**
- The 29 Dec fix added sentences to the prompts. We tested that the sentences were there, not that a bad question is stopped.
- We added a rule without reading the rest of the prompt, which said the opposite.

**How do we prevent it?**
- Built: plain code reads every request before it is sent (`src/lib/peekRequest.ts`). An unfair one is written again once, then not asked.
- Built: a tool's reply has its own scoring rules, with no rule on format, and a remembered figure or name is taken out of the marking.
- Built: a free practice run of both Peeks with a judge that dislikes raw output and a writer that uses example.com (`tests/peek-practice.test.ts`). Its stand-ins import nothing from `src/`. All 14 scenes fail on the old code.
- Not done: a try with the real model, which costs SERV credit. Read the first ten results of the next daily run.

## 2027-01-01: Two prices we thought we had read were a price difference and part of a picture's address

Found by reading the 18 answers of the second try on AgentShopping ($1.55, nothing published). Three of the six questions came back complete, and one was a real miss by the server. Two lacked one price each, on all three tries.

**What were the faults?**
- Our text search looked for the number alone. An 89 that was a price difference and a 75 inside a picture's address passed for prices, so our tester stopped looking, and the limit of 70 wasn't applied.
- The free replay before the second try used the same text search, so it said that every price had been found.
- The server shows five results unless asked for more. The two prices stood further down.
- On one try the tester looked in "all countries" only, though the question named Norway and Sweden.

**What do we learn from this?**
- A check that shares its tool with the thing it checks can't catch that tool's mistakes. Read a replay's answers too, not only its "found" line.

**How do we prevent it?**
- Built: a price counts only with its own currency beside it (`src/lib/missingFacts.ts`). On the 24 saved answers it finds exactly the gaps a person found.
- Built: when a price is still missing, the tester asks for 20 results and looks in each country the question names (`shortCalls` in `src/lib/partSearch.ts`). Replayed free on the live server from the tester's own first searches, all three questions that had gaps come back complete.

## 2027-01-01: Confirmed questions were refused seconds later, over the wording of our own labels

Found by the next free test hire (Svelte, on the second fix). It had its eight confirmed questions, and the test was then Blocked before a single one was asked: "the right answer may have changed since we looked it up".

**What were the faults?**
- A question is confirmed by looking for each fact's value on its page. The check at the start of the test looked for the label as well. The label is the writer's own wording, so "count property: size" was not found on a page that says "a size property".
- The same search decides whether an answer is held to 70 or 49 for a missing fact. So a right answer could have been held down for our label. All 153 saved answers were searched again, for free, and none changes, so no grade was touched.
- The check ran again on questions confirmed half a minute earlier.

**What do we learn from this?**
- Two checks of one thing must use one rule.
- The practice test uses questions we wrote. None had gone from the question writer into the test, which is where this sat.
- Three free hires found three walls one after another. After each we should have read on to the end of the run for the next one, as we did this time.

**How do we prevent it?**
- Built: a fact of plain words is there when its value is, and a value of one plain word must stand near a word of its label (`valueShown` in `src/lib/missingFacts.ts`, `tests/missing-facts.test.ts`).
- Built: a question confirmed within the last hour isn't looked up again (`movedFacts`, `tests/harder.test.ts`).
- Built, found by reading on: a first answer under 50 stops a test so that a person can look. Nobody looks at a buyer's free test hire, so that one goes on and gets its grade (`testHireOn`, `tests/practice.test.ts`).

## 2027-01-01: The question writer can't write the harder kinds for Svelte, so the first fix didn't help

Found by one free test hire on the merged fix, before placing the other four. It stopped at three confirmed questions of eight after six rounds, so the report again had no grade.

**What were the faults?**
- Since rulebook 5.0 three of the eight questions must need two or three pages. In this run the writer put most or all of the facts on one page nearly every time, and the question about something retired gave it away every time.
- We built the last fix from logs of 30 Dec, before 5.0 was in force. It was the wrong evidence for today's rules.
- We found the same wall again in each of six rounds, because the writer isn't told why its questions were thrown away.

**What do we learn from this?**
- Check which rulebook a log was made under before building on it.
- Trying the hardest case first, alone, saved four hires.
- The same wall probably stops a paid test of a server that has no questions ready. The trial of the harder questions used questions written by hand.

**How do we prevent it?**
- Built: in a free test hire, a question that only misses its kind's extra rules counts as a plain lookup, if its facts are on the page and the second reader finds them (`writeCheckedTasks`, `tests/question-check.test.ts`). The report says its questions can be a simpler mix. It stops asking once it has eight.
- Not built: a writer that manages the harder kinds for paid tests. Until then expect such a request to end in "needs attention" and have its questions written by hand.

## 2027-01-01: Five of NEAR's six review hires got a report without a grade

Found by reading the logs of NEAR's Verified badge review (30 Dec 2026, nine free test hires). Three were meant to be declined and were. Of the six to grade, only Cloudflare Docs got one (A 95).

**What were the faults?**
- Before a test, the questions are written from public pages and each answer is confirmed by a second reader. All eight had to pass within four rounds. Microsoft Learn, DeepWiki, Wikipedia and Svelte stopped at seven of eight, and a second Svelte hire at one. Each got "we couldn't prepare test tasks". The servers were never asked anything.
- Every round wrote all eight kinds again, so when one kind was missing, most of the new questions were of no use.
- A reply with fewer than seven usable questions was thrown away whole, and the log didn't say so.

**What do we learn from this?**
- One passing test hire proved little. It had needed three of its four rounds to get there, and we took the pass and not the near miss as the sign.
- A rule made for published grades was applied to free test hires, which publish nothing.

**How do we prevent it?**
- Built: after the first round only the missing kinds are asked for, up to three of each, and a short reply is used for what it holds (`writeCheckedTasks` in `scripts/auto-grade.ts`, `tests/question-check.test.ts`).
- Built: a free test hire gets up to six rounds, may fill a gap with a confirmed question of another kind, and goes ahead from six confirmed questions. The report says when the test was short, and a short test can't get an A (`TEST_RUN_MIN_QUESTIONS`, `tests/near-seller.test.ts`). A paid test still needs all eight.
- Built: a round that gives no questions says why in the log.
- Not done: a try with the real model on all five of NEAR's servers, which costs SERV credit. Do that before asking NEAR for another review, and count the rounds each needed.

## 2027-01-01: A server that said "obsoleted by" was marked as if it hadn't told us

Found by reading the eight answers of the trap trial (Exa and Parallel, $0.33, nothing published).

**What were the faults?**
- One trap asks for something that has since been replaced. Parallel's answer says more than once that the old one is obsoleted, names what replaced it and gives the date. Our code held it to 40, "shown as if it were still current".
- The code looks for words such as "deprecated", "removed" and "obsolete". It took "obsolete" only as a whole word, so "obsoleted" and "obsoletes" didn't count. "Renamed" and "supersedes" were missing too.

**What do we learn from this?**
- The word list was tried on words we thought of ourselves, not on how standards bodies and changelogs write.
- Both judges had it right (84 and 100). When the code overrules both judges, that is the answer to read first.

**How do we prevent it?**
- Built: every form of "obsolete" and "supersede" counts, and "renamed" (`RETIRED` in `src/lib/limits.ts`, `tests/harder.test.ts`). The saved answer was marked again with the fix, for free: no limit applies any more.
- No published grade used this rule on such an answer.

## 2027-01-01: Our tester asked a shopping server for four products in one search

Found by reading all 24 answers of the first shopping test (AgentShopping, $1.35, nothing published). Five of the eight questions scored under 50, and most of that is our fault.

**What were the faults?**
- Asked for four products, our tester put all four and the shop's name in one search. The server timed out or found nothing.
- Our fallback then sent whole phrases, such as "For padel club Sweden", and left out the country, so Danish offers came back.
- The server said "No product matched" for the made-up product, which is right. Our code knew "match" and "matches" but not "matched", so it held the score at 70.
- The free check before the test had found none of the 19 prices. It had given up on the server's search at the first time-out. We put it down to wording and went on.

**What do we learn from this?**
- The tester was shaped on documentation servers, which forgive long searches. A shop search wants every word to match.
- A free check that finds nothing at all is a warning about the tester, even when it proves nothing about the server.

**How do we prevent it?**
- Built: the tester looks up each named thing on its own, by its name, with the country it had picked itself (`shortCalls` in `src/lib/partSearch.ts`). Replayed free on the live server, it now finds every price for six of the seven priced questions. The seventh asks about two countries, and the replay looked in only one market at a time.
- Built: the rule for the model that picks the searches says one thing and one country at a time (`SEARCH_WELL_RULE`). It has not been tried with the model yet, because that costs money.
- Built: "matched" counts as saying nothing was found (`src/lib/limits.ts`).
- Built: the free check before a test uses the same short searches, and a time-out no longer ends it (`src/lib/factProbe.ts`).
- Built: this server is in the free replay (`npm run tester-replay`), with a question written for it that the old tester fails and this one passes.

## 2027-01-01: £529 and £529.00 were read as two different prices

Found while preparing the first shopping test, before anything was asked or paid.

**What were the faults?**
- The text search for a looked-up fact did not find "£529" in an answer that says "£529.00". Shops write the first and price servers send the second, so a right price would have been marked as missing.

**What do we learn from this?**
- The search was built on dates, limits and version numbers. A new kind of question needs its facts tried against real answers before the test.

**How do we prevent it?**
- Built: a whole number may end in .00, on the page or in the answer, and £529.99 still doesn't count (`src/lib/missingFacts.ts`, `tests/missing-facts.test.ts`).

## 2027-01-01: A question with two right answers, and full marks for a fact that wasn't there

Found by reading the three OpenAI answers that were asked again ($0.45, nothing published). Both judges gave 100 to all three. Two deserve it. The third can't be scored.

**What were the faults?**
- One limit we asked for stands differently on two of OpenAI's own pages: the guide gives one number and the API reference another. We had checked only the guide. The server returned the reference's number.
- Both judges still wrote that the guide's number was in the answer. It isn't. They had read it in the marking.
- The text search that should have warned them was fooled: the same number stood right after a sentence that ended with the word it looks for, about something else.

**What do we learn from this?**
- A right answer checked on one page is not checked when the same site can say something else elsewhere.
- A warning to the judges is worth only as much as the search behind it. When that search is wrong, nothing else stops them.

**How do we prevent it?**
- Built: the text search wants a number and its word in one sentence (`SAME_SENTENCE` in `src/lib/missingFacts.ts`, `tests/missing-facts.test.ts`).
- Built as a rule: a limit is looked up in the guide and in the reference before it becomes a question (AGENTS.md).
- Not built: a check that finds by itself when two pages of one site disagree. Until then a person reads every answer, which is how this was found.

## 2026-12-31: Our tester left listed pages unopened in the first trial of the harder questions

Found by reading all 12 answers of the trial (Exa and OpenAI, $0.65, nothing published). Exa lost marks on one question, fairly. OpenAI lost marks on five, and three of those were our fault.

**What were the faults?**
- OpenAI's server listed the page for each missing fact, or a list that leads to it, and our tester never opened it. Once it opened the page of the wrong model version instead.
- Our own fallback searched for the words that only say where to look, such as the name of the docs, and got results about anything at all.
- The free check before the trial said nothing when a source page didn't open. One question's pages didn't open later that day, and only the test's own log showed it.
- When an answer to a trap question was simply no use, the reason given was that something had been passed off as something else.

**What do we learn from this?**
- The rule that opens a listed page was built for one AWS page. It wanted three words of the whole question in the address, which a question over several pages rarely gives.
- Harder questions test our tester as much as the server. Without reading the answers, OpenAI would have been given an F it didn't earn.

**How do we prevent it?**
- Built: with a fact still missing, the tester opens the listed page that fits each part of the question, by its address, title and snippet, and never one for another version (`pageForPart` in `src/lib/partSearch.ts`, `tests/missing-facts.test.ts`).
- Built: words that only say where to look are never searched for alone.
- Built: `trial.ts check` fails and says so when a source page doesn't open.
- Built: the reason for the limit now says only that both first judges marked it under 50.
- Built: two questions of the same shape are in `npm run tester-replay`, against the live server.

## 2026-12-31: An optional extra that needs a key, long replies cut before they were saved, and a limit the final judges ignored

Found while building rulebook 5.0. No published grade is changed.

**What were the faults?**
- Firecrawl's search has an optional setting that needs a paid key. Our tester switched it on, was refused, and since rulebook 4.10 would have stopped offering the whole search tool. The refused call also used up a lookup. Two of its eight answers on 29 December hold such a refusal.
- Each reply was cut to its first 60,000 characters when it was saved. Twelve of OpenAI's 21 replies were cut, so a fact further down was lost before anyone could mark it, and the reply's real size was not known.
- Five of six servers answered a made-up name with similar items and never said it doesn't exist. Our marking says about 70 for that. Reppo gave 64 to 92, because only the cheap judges were held to a ceiling.
- Our text search didn't know a date written with dashes, "11-Jan-2021", as every Python PEP writes it. Under 5.0 that would have held a right answer to 70.

**What do we learn from this?**
- A refusal is about the call as we made it, not about the tool. Take our own extras out before blaming it.
- A rule written only as words to a judge is advice. If it must hold, plain code has to hold it, for every judge.

**How do we prevent it?**
- Built: a refused option is switched off and the call made again, free of a lookup (`refusedOptions` in `src/lib/mcpClient.ts`, `tests/harder.test.ts`). The Firecrawl search is now in `npm run tester-replay`.
- Built: a long reply is cut around the looked-up facts, and its full size is saved (`cutReply` in `src/lib/judgeView.ts`).
- Built: dates with dashes are found (`tests/missing-facts.test.ts`), and `movedFacts` looks for every fact on its own source page before a test, so a form the search doesn't know stops the test free.
- Built: plain code holds the final score of a tool server's answer, whoever judged it (`src/lib/limits.ts`). The practice test checks it with judges that give 100 to everything.

## 2026-12-30: Questions and right answers readable before the test

**What were the faults?**
- On 29 December the hand-checked questions and right answers for six servers were saved in `data/agents.json`, in this public repo, before their tests. Exa's could be read for 14 hours. Questions written for a test that then stopped before asking anything were saved there too.

**What do we learn from this?**
- The private task bank only covered the two honesty tasks of ordinary agents. Nobody asked where every other question waits.

**How do we prevent it?**
- Built: hand-written questions and redo plans wait in the private task bank and come out when the test starts (`src/lib/privateQuestions.ts`).
- Built: when a test stops before anything is asked, its questions go back there before results are saved.
- Not built: a test stopped halfway still shows its remaining questions here until it is carried on.

## 2026-12-30: AWS's launch page was found and never opened, and our check said nothing was missing

**What were the faults?**
- AWS's search listed the page that announced S3 Express One Zone. Two of our three tries never opened it, so the four launch Regions were missing and the kept answer scored 53.
- Our text search took any one name for the fact: "Europe" passed for "Europe (Stockholm)". So it said nothing was missing, and the tester stopped.
- Facts of plain words, "low, medium and high", were never searched for at all.
- A full stop at the end of a question counted as part of a name, so our own search for its last part lost its subject. Four other questions had it.

**What do we learn from this?**
- This is the second loose check in one night, after Lambda's range. We fixed that one case and never asked which other facts were checked as loosely.
- A search result shows a few lines. A person would open the page.

**How do we prevent it?**
- Built: a test tries every looked-up fact on the saved answers to other questions. One found in more than 1 in 5 of them is checked too loosely, and the test fails (`tests/missing-facts.test.ts`).
- Built: words that many names share no longer count, two names in one fact are both needed, and plain words must stand together.
- Built: with a fact missing, the tester opens the page that fits the question best, from the addresses the server returned (`bestPage` in `src/lib/partSearch.ts`).
- Built: both failed tries are now in `npm run tester-replay`, against the live server.

## 2026-12-30: A range passed on one of its two numbers

**What were the faults?**
- AWS's Lambda question asks for memory (128 MB to 10,240 MB) and /tmp storage (512 MB to 10,240 MB). Our text search took the 10,240 of /tmp for the memory too, said nothing was missing, and the tester stopped looking. One judge gave 100 for an answer without the memory, the other 67.

**What do we learn from this?**
- The check that decides when to stop has faults of its own. When two judges differ by 30 points or more, look up each fact by hand before trusting either.

**How do we prevent it?**
- Built: a range needs both its ends (`ends` in `src/lib/missingFacts.ts`), tried on every saved answer with no false alarm.
- Built: this question's lookups are now among those `npm run tester-replay` plays against the live server.
- Built: reading every answer before Reppo caught it, so no credit was spent.

## 2026-12-30: A grade known to be unfair was finished with another one

**What were the faults?**
- Approving Google's answers started a run that finished every test waiting for a judge. OpenAI's was one, approved earlier, so it was scored once more (440 credits) and its B 89 was saved as final, after we had found that our own cut had lowered it. The published letter and score were the same as before.

**What do we learn from this?**
- Knowing that a test is unfair stopped nothing, because the test itself was still marked approved. The run every 6 hours would have finished it too.
- Before starting a paid run, look at everything it will touch, not only the agent named.

**How do we prevent it?**
- Built: "approve" with names finishes only those agents (`waitingAgents` with names).
- Built: `scripts/answers.ts hold <id>` takes an approval back. Use it as soon as an approved test looks unfair, before starting anything else.

## 2026-12-30: Facts cut before the judges saw them, and searches that ran out of lookups

**What were the faults?**
- OpenAI's answer held all three facts in 217,000 characters. We cut it to 40,000 and dropped the passage with two of them, so Reppo gave 45 to a complete answer. One Firecrawl answer lost a date the same way.
- Our search for a fact in the cut parts skipped short words and numbers, such as "100 domains" or "low, medium and high".
- On AWS's SQS question our plain searches shared the driver's five lookups, and ran out before reaching the message size.

**What do we learn from this?**
- We checked that the answer held each fact, never that the judges were shown it. Check what the next step receives, not only what we have.
- The cheap judges gave full marks for text they said was cut. A high score isn't proof they saw the fact.

**How do we prevent it?**
- Built: every looked-up fact an answer holds is shown to the judges word for word (`shownToJudges`), and `answers.ts read` warns if one ever isn't.
- Built: our plain searches come after the driver's lookups, one for each part of the question.
- Built: the check before Reppo stopped the AWS answer before any credit was spent on it.

## 2026-12-30: AWS, Google and OpenAI marked wrongly by our tester

**What were the faults?**
- The test driver asked for every fact in one search, got part of the answer and stopped with lookups left.
- The rule against repeats blocked the narrow search the next rule told it to make.
- It kept the same topic filter on all 14 searches for one AWS question. The same searches without the filter returned the answer.
- Judges gave marks for facts the server never returned, because the right answer is in the marking.

**What do we learn from this?**
- Each fix was tested only against made-up servers, so the paid run was its first real try.
- Rules were added one at a time and never tested together.
- A low score on a good server is our fault until checked. The AWS zero was first called fair without looking.

**How do we prevent it?**
- Built: a text search of every answer for each looked-up fact (#233); narrow searches allowed and stuck filters dropped (#234), replayed on the live servers before merging.
- Built: before a paid test, a light search of the live server for every fact asked for (`src/lib/factProbe.ts`).
- Built: before Reppo is paid, a direct search, without filters, for each fact an answer lacks. If the server has it, `answers.ts approve` refuses.
- Built: `npm run tester-replay` plays old searches against the live servers. By hand, after any change to the driver.
- Built: when the driver stops with a fact missing, the tester searches for each part of the question itself (`src/lib/partSearch.ts`).
