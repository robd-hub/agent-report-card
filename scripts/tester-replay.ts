/**
 * Plays old test-driver choices against the live servers after a change to the driver (src/lib/mcpClient.ts), free: no
 * model and no judge is asked.
 *
 *   npm run tester-replay            # or the "Replay the tester" workflow, by hand
 *   npm run tester-replay -- s3-express-launch   # only the questions named
 *
 * Every case once left out a fact the server holds. A fact missing here means the change brought an old fault back, or the
 * server moved or was busy: look before merging. It never runs on its own and never blocks a pull request, because live
 * servers change and have bad days. Add a case whenever our tester is found at fault (docs/faults.md).
 */
import { madeUpName } from "../src/lib/asWritten";
import fs from "node:fs";
import { loadAgents } from "../src/lib/data";
import { answerLimit } from "../src/lib/limits";
import { runMcpTask, type ToolCall } from "../src/lib/mcpClient";
import { missingFacts } from "../src/lib/missingFacts";
import { lookupsFor } from "../src/lib/runGate";
import type { TestTask } from "../src/lib/types";

interface Case {
  agent: string;
  question: string;
  chosen: ToolCall[];
  /** For a server that has no grade yet, so isn't in data/agents.json. */
  endpoint?: string;
  /** For a question that isn't in data/agents.json: one written for this replay, never one from the private task bank. */
  task?: Pick<TestTask, "prompt" | "criteria" | "kind">;
}

async function main() {
  const only = process.argv.slice(2);
  const cases = (JSON.parse(fs.readFileSync("tests/fixtures/tester-replays.json", "utf8")) as { cases: Case[] }).cases.filter((c) => !only.length || only.includes(c.question));
  const agents = loadAgents();
  const say = (line: string) => console.log(line);
  let bad = 0;
  // One server after another, side by side across servers, so no server gets a burst.
  await Promise.all(
    [...new Set(cases.map((c) => c.agent))].map(async (id) => {
      for (const c of cases.filter((x) => x.agent === id)) {
        const agent = agents.find((a) => a.id === id) ?? (c.endpoint ? { id, endpoint: c.endpoint } : undefined);
        const task = c.task ?? agents.find((a) => a.id === id)?.tasks.find((t) => t.id === c.question);
        if (!agent || !task) {
          say(`GONE     ${id} ${c.question}: no longer in data/agents.json`);
          continue;
        }
        let turn = 0;
        const chat = async () => JSON.stringify(c.chosen[turn++] ?? { tool: null });
        try {
          const out = await runMcpTask(agent, task.prompt, AbortSignal.timeout(240_000), chat, undefined, undefined, (o) => missingFacts(task.criteria, o).length, { lookups: lookupsFor(task.kind), madeUp: task.kind === "bad-input" ? madeUpName(task.prompt) : null });
          // For something made up there is no fact to find: the server must have been asked, and have said it isn't there.
          const limit = task.kind === "bad-input" ? answerLimit({ output: out, criteria: task.criteria, kind: task.kind }) : null;
          const gone = limit ? [limit.reason] : missingFacts(task.criteria, out);
          if (gone.length) bad++;
          say(`${gone.length ? "MISSING " : "ok      "} ${id} ${c.question}${gone.length ? `: ${gone.join("; ")}` : ""}`);
        } catch (e) {
          bad++;
          say(`NO REPLY ${id} ${c.question}: ${(e as Error).message}`);
        }
      }
    }),
  );
  console.log(bad ? `\n${bad} of ${cases.length} need a look.` : `\nAll ${cases.length} found every fact.`);
  if (bad) process.exitCode = 1;
}

void main();
