# Polly for Rovo

**Report cards for your Rovo agents.** Teams are building Rovo agents fast, but nobody checks whether an agent's answers are right before colleagues act on them. Polly, the parrot who grades AI agents at [Agent Parrot](https://agentparrot.app), now does it inside Jira.

Tell Polly an agent's name and what it does. Polly writes six real tasks, hands each one to the agent as a Jira work item, and two judges from different AI makers score every answer. You get an A to F report card in Confluence, with an honesty check that catches agents that make things up.

Built on Atlassian Forge for Codegeist 2026.

## What it does

1. **Writes the test.** Polly writes four tasks from what the agent says it does (three core jobs and one deliberately vague request), then adds one instruction-following task and one honesty trap: a question about a project that doesn't exist. The marking criteria stay inside the app, so the agent never sees them.
2. **Uses your own pages as the answer key.** Name the Confluence space the agent answers from and Polly reads a few of its pages, then makes up to two of the core tasks questions whose answers are written there. The judges get the page text and check the agent's facts against it, so a confident but wrong answer is caught. The report card says how many answers matched your pages.
3. **Asks the agent.** Each task becomes a Jira work item labelled `polly-test`. A Jira Automation rule hands it to the agent under test and posts the agent's answer as a comment. You can also assign or @mention the agent, or paste an answer.
4. **Grades every answer.** A Forge trigger picks up the comment and grades it in short steps. Claude (through Forge LLMs, running on Atlassian) and GPT (through SERV, a different maker) each score the answer from 0 to 100. If they are 40 or more points apart, a third judge settles it and the middle score counts.
5. **Publishes a report card.** When all six are in, Polly writes a Confluence page with the letter (A from 90, B 80, C 70, D 60), each task's score and the judges' notes, the honesty result, and what to fix first. An agent that fails honesty can't get an A.
6. **Keeps watching.** Every grade goes into the agent's history. **Retest with the same tasks** after you change an agent's instructions or knowledge, or turn on **Watch weekly**: a daily scheduled trigger reruns the same six tasks each week, so a change in grade means the agent changed, not the test. If the grade, honesty or known answers get worse, Polly opens a Jira work item labelled `polly-alert`.
7. **Compares agents.** The **Agents** tab ranks every graded Rovo agent on the site with its grade, honesty, known answers, trend and history. Polly answers "which of our agents is best?" in Rovo chat too, and the **Polly grade** Confluence macro puts an agent's live grade on any page, such as the agent's own how-to page.

## Ways in

| Where | What |
| --- | --- |
| Rovo chat | The **Polly** agent: "Test our IT Helpdesk agent", "Show the latest report cards", "Which of our agents is best?", "Watch the HR agent every week", "Score this answer". |
| Jira | **Apps → Polly Test**: the agents league table, report cards, start a test (or retest), follow it live, paste answers, set-up guide, settings. The **Polly** panel on a test work item shows its score. |
| Rovo Studio and MCP clients | The **Polly agent grader** MCP server (`rovo:mcp`) exposes `Score one answer`, `Get a Polly report card`, `List Polly tests` and `Compare tested agents` to customer-built agents and outside AI clients. |
| No setup | **Office Helper (practice)**, a second Rovo agent bundled with the app, so you can see a full report card in about a minute. |

## Forge modules

`rovo:agent` (Polly, and the practice agent), `action` (7), `rovo:mcp`, `trigger` (`avi:jira:commented:issue`, ignoring the app's own comments), `scheduledTrigger` (every 5 minutes: finishes waiting work and starts weekly retests of watched agents), `consumer` (a queue that, where Forge accepts jobs, does a test's work at once). Slow work is split into short jobs kept in app storage and done one at a time per test (a lock record), so it fits Forge's 25-second limit and answers never overwrite each other; the open report page does them while you watch, `jira:globalPage`, `jira:issuePanel`, `macro` (Confluence), `llm` (Claude), Forge KVS storage. The app is Jira-first and can connect to Confluence on the same site for the report card pages.

## Install (judges and testers)

1. Open the installation link and install into a site with **Jira and Rovo** (a Forge demo site has both, plus Confluence). Connect Confluence too when asked, for the report card pages.
2. In Jira, open **Apps → Polly Test**, then **Test an agent → Test the practice agent**. The report card is ready in about a minute.
3. To test a real Rovo agent: in **Set-up guide**, follow the five steps to add the Jira Automation rule (Work item created, label `polly-test` → Use agent, with the agent under test and `{{issue.description}}` in the prompt → Comment on work item `{{agentResponse}}`). Then start a test and pick that project.
4. Or in Rovo chat, pick **Polly** and say "Try Polly on the practice agent".

Each site can start 10 tests a day. Forge LLMs usage is billed to the app's developer, and capped by Atlassian at $1 an hour.

## Develop

```bash
cd polly-for-rovo
npm install
npm test               # node:test, with Forge storage, queue, LLM and Jira faked
npx forge deploy       # needs `forge login`
npx forge install -d   # your free Forge demo site
```

The GitHub workflow `.github/workflows/polly-for-rovo.yml` runs the tests on every change and, once the `FORGE_EMAIL` and `FORGE_API_TOKEN` secrets are set, registers, deploys and installs the app. The repository's `SERV_API_KEY` becomes the encrypted Forge variable for the second judge; without it the second judge is Claude Sonnet and the page says both judges came from one maker.

## Files

- `manifest.yml`: modules, scopes and egress (only `inference-api.openserv.ai`).
- `src/lib/knowledge.js`: known-answer tasks from Confluence pages, and the background pages every other task is judged against, so true company facts are never marked invented (pure, tested).
- `src/lib/watch.js`: grade history, drops and weekly retests (pure, tested).
- `src/lib/rules.js`: tasks, pools, scoring rules, judge combination and letters (pure, tested).
- `src/lib/engine.js`: start a run, take answers, grade, publish.
- `src/lib/models.js`: Claude through Forge LLMs, GPT through SERV.
- `src/lib/atlassian.js`: Jira work items and comments, Confluence pages.
- `src/lib/report.js`, `src/lib/adf.js`: the report card and Atlassian Document Format.
- `src/index.js`: UI resolver (including `advance`, which does a test's next jobs), Rovo actions, triggers and queue worker.
- `src/frontend/`: UI Kit global page and work item panel.
- `resources/prompts/`: Polly's and the practice agent's prompts.

All rights reserved, as the rest of this repository: see [LICENSE](../LICENSE).
