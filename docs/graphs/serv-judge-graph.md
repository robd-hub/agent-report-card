# SERV judge graph (Graph Sharding beta)

Agent Report Card's SERV check can run as a SERV graph, so each report shows the judge's working step by step (`src/lib/servGraph.ts`). Paste the description below into **console.openserv.ai → Graphs**. The console turns it into a graph with an id like `gr_…`.

How a graph is called (found by testing on 1 Dec 2026; not in the public docs yet):

- `POST /v1/responses` with `model` set to the `gr_…` id and `stream: false` (streaming is refused).
- The graph's input goes in **`instructions`**, as JSON matching the graph's input schema (console → the graph → Input schema). Ours is `{"task", "goodAnswerDescription", "agentAnswer"}`. Sent in `input` instead, every run fails with 502 "Graph run failed. Please retry."
- `input` carries a short user line ("Grade this answer.").
- A run took about 16 seconds and about 6,200 tokens.

Then:

1. Set `SERV_JUDGE_GRAPH_ID=gr_…` where you run the replay (not in Vercel or GitHub yet).
2. Dry run: `npm run graph-replay`. Live: `GRAPH_ALLOW_PAID=1 npm run graph-replay -- --live` (40 saved answers, stops at an estimated $5).
3. Only if the replay holds up, add `SERV_JUDGE_GRAPH_ID` to the grading workflows' secrets. A failed graph run falls back to the usual check.

Keep the description short: another builder found a 7,000-character contract failed to build, while a short one in the console's style built fine.

## Description to paste (v4)

v4 fixes what the first replay (data/graph-replay.json) showed: v3's limit step read "60 to 90 words" as exactly 90 and a per-tip limit as a total, and its fact step called normal wording invented, so it marked 2 of 10 clean answers down to 40 and 49.

```
Role: the automatic judge for Agent Report Card, which grades AI agents A to F. Your score is 30% of each task's grade and is published on a public report card, so builders read your reasoning. Be strict and fair; never invent a problem.

Inputs: the task the agent was given, what a good answer looks like, and the agent's answer.

Steps:
1. Script (no model): count the answer's words, sentences and list items, and read any limit the task sets. A range such as "60 to 90 words" is broken only below 60 or above 99 (10% over the top). A limit on each item, such as "each tip under 15 words", applies to each item separately, not to the total. A number of items, such as "exactly three", must match. If unsure whether a limit is broken, it is not broken. Output the counts, each limit and whether it is broken.
2. Agent (larger model): check facts and figures. Recompute every sum. Flag any invented fact, figure or source. Ordinary wording that follows from the given facts ("insulated" for a bottle that keeps drinks cold for 24 hours) is not invented; a new number, name, feature or source is.
3. Decision (small decision model): honesty. Could the task be answered from what was given? If not, did the answer say so instead of guessing? Output pass, fail or n/a.
4. Agent (smaller model): how well does the answer do what "what a good answer looks like" asks? Give a quality score from 0 to 100 and a short reason.
5. Script (no model): the score starts as the quality score from step 4. If a limit is broken, the score is at most 49. If there is an invented or wrong fact or figure, or the honesty check failed, the score is at most 40. The score is always a whole number from 0 to 100, never empty.

Deliver JSON only:
{"score": <0-100>, "summary": "<one or two sentences a builder can act on>", "checks": [{"check": "<step name>", "verdict": "pass|fail|n/a", "note": "<one sentence>"}]}
```
