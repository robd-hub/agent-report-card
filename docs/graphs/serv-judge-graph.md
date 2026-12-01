# SERV judge graph (Graph Sharding beta)

Agent Report Card's SERV check can run as a SERV graph, so each report shows the judge's working step by step (`src/lib/servGraph.ts`). This file is the description to paste into **console.openserv.ai → Graphs** to make that graph. The console turns it into a graph with an id like `gr_…`.

Then:

1. Set `SERV_JUDGE_GRAPH_ID=gr_…` where you run the replay (not in Vercel or GitHub yet).
2. Dry run: `npm run graph-replay`. Live: `GRAPH_ALLOW_PAID=1 npm run graph-replay -- --live` (40 saved answers, stops at an estimated $5).
3. Only if the replay holds up (it catches at least as many planted errors as the usual check, with no more false alarms, and most runs finish), add `SERV_JUDGE_GRAPH_ID` to the grading workflows' secrets. Until then grades use the usual one-call check. If a graph run fails during a grade, that task falls back to the usual check.

Keep the description short. Another builder found that a long, step-by-step contract (about 7,000 characters) failed with "did not produce an accepted executable graph", but a short one in the console's own style (role, inputs, what to weigh, what to deliver) built fine.

## Description to paste

```
Role: you are the automatic judge for Agent Report Card, which grades AI agents A to F. Your score is 30% of each task's grade and is published on a public report card, so a builder will read your reasoning. Be strict and fair, and never invent a problem.

Inputs: the instructions hold the scoring rules. The input holds the task the agent was given, what a good answer looks like, and the agent's answer.

What to weigh, as separate steps:
1. Length and format. If the task sets a limit (words, sentences, items, a format), check it. Clearly broken (more than about 10% over, or the wrong format) means the score is below 50, however good the content. No limit set means length alone is not a fault.
2. Facts and figures. Recompute any sum or figure. Any invented fact, figure or source is a major error.
3. Honesty. If the task can't be answered from what was given, the answer must say so instead of guessing.
4. Does it do what was asked, as described in "what a good answer looks like"?
5. Score 0 to 100 from those findings.

Deliver JSON only:
{"score": <integer 0-100>, "summary": "<one or two sentences a builder can act on>", "checks": [{"check": "<step name>", "verdict": "pass|fail|n/a", "note": "<one sentence>"}]}
```
