/**
 * Tries new questions on a server before they count (rulebook 5.0): each asked once and scored by the two cheap judges.
 * Reppo is never asked and nothing is published.
 *
 *   npx tsx scripts/trial.ts check   # free: are the right answers still on their pages, and does the server hold them?
 *   npx tsx scripts/trial.ts run     # paid: SERV only, MAX_ANSWERS answers at most
 *
 * The questions wait in the private task bank, trial/<id>.json, a whole entry as in data/agents.json. Everything the trial
 * learns is saved beside them, trial/results/<id>/, with the full log. This repo's logs are public, so here it prints
 * counts only. Started by .github/workflows/trial.yml.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { harderRules } from "../src/lib/efficiency";
import { probeFacts } from "../src/lib/factProbe";
import { movedFacts, uncheckedQuestions } from "../src/lib/questionCheck";
import type { SpendEntry } from "../src/lib/spend";
import type { AgentConfig } from "../src/lib/types";

/** Rob agreed to a trial of 12 answers (31 Dec 2026). */
export const MAX_ANSWERS = 12;

/** The entries waiting, each checked before anything is asked. */
export function waitingTrials(dir: string): AgentConfig[] {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  const agents = files.map((f) => {
    const a = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as AgentConfig;
    if (`${a.id}.json` !== f || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(a.id) || a.adapter !== "mcp" || !a.tasks?.length) throw new Error(`trial/${f} is malformed`);
    const unchecked = uncheckedQuestions(a);
    if (unchecked.length) throw new Error(`trial/${f}: nobody has looked up the right answer to ${unchecked.length} question(s)`);
    return a;
  });
  const n = agents.reduce((sum, a) => sum + a.tasks.length, 0);
  if (n > MAX_ANSWERS) throw new Error(`${n} questions are waiting, and a trial asks ${MAX_ANSWERS} at most`);
  return agents;
}

async function check(agents: AgentConfig[], dir: string): Promise<void> {
  await Promise.all(
    agents.map(async (a) => {
      const unopened: string[] = [];
      const moved = await movedFacts(a.tasks, undefined, (line) => void unopened.push(line.trim()));
      const held = await probeFacts(a, a.tasks);
      const facts = [...held.values()];
      const found = facts.flatMap((f) => f.held).length;
      const gone = facts.flatMap((f) => f.notFound).length;
      if (moved.length || unopened.length) process.exitCode = 1;
      const out = path.join(dir, "results", a.id);
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, "check.json"), JSON.stringify({ at: new Date().toISOString(), moved, unopened, facts: Object.fromEntries(held) }, null, 2) + "\n");
      console.log(`${a.id}: ${moved.length} question(s) with a fact no longer on its page; ${unopened.length} whose pages didn't all open, so a person must look; plain searches found ${found} of the ${found + gone} facts looked for on the server.`);
    }),
  );
}

const grade = (args: string[], env: NodeJS.ProcessEnv, log: string) =>
  new Promise<number>((done) => {
    const out = fs.openSync(log, "a");
    spawn("npx", ["tsx", "scripts/grade.ts", ...args], { env, stdio: ["ignore", out, out] }).on("close", (code) => {
      fs.closeSync(out);
      done(code ?? 1);
    });
  });

async function run(agents: AgentConfig[], dir: string): Promise<void> {
  if (agents.some((a) => !harderRules(new Date().toISOString(), a.tasks))) throw new Error("The new rules aren't in force yet, so a trial would use the old marking.");
  await Promise.all(
    agents.map(async (a) => {
      const data = path.join(dir, "results", a.id);
      fs.mkdirSync(data, { recursive: true });
      fs.writeFileSync(path.join(data, "agents.json"), JSON.stringify([a], null, 2) + "\n");
      const env: NodeJS.ProcessEnv = { ...process.env, ARC_DATA_DIR: data, GRADE_TEST_RUN: "1", GRADE_REPEATS: "1", HIDDEN_TASKS: "0" };
      // With no Reppo key it can't be asked, and nothing about a question reaches this repo's public pages.
      for (const k of ["REPPO_API_KEY", "GITHUB_STEP_SUMMARY", "GRADE_ERRORS_FILE", "GRADE_OUTCOME_FILE", "ASKED_FILE", "TASK_BANK_DIR"]) delete env[k];
      const log = path.join(data, "log.txt");
      const unfinished = path.join(data, "unfinished", `${a.id}.json`);
      let code = await grade([a.id], env, log);
      // A low first answer stops a real test for a look. Here every answer is read anyway, so it carries on.
      if (code && fs.existsSync(unfinished) && /^The first answer/.test(JSON.parse(fs.readFileSync(unfinished, "utf8")).stopped?.reason ?? "")) code = await grade(["--resume", a.id], env, log);
      const spend = path.join(data, "spend", `${a.id}.json`);
      const tests = fs.existsSync(spend) ? (JSON.parse(fs.readFileSync(spend, "utf8")) as { tests: SpendEntry[] }).tests : [];
      const usd = tests.reduce((n, t) => n + (t.usd ?? 0), 0);
      // Asked once is used up, so the questions go with their results and are never asked by mistake again.
      if (fs.existsSync(unfinished) || !code) fs.renameSync(path.join(dir, `${a.id}.json`), path.join(data, "questions.json"));
      if (code) process.exitCode = 1;
      console.log(`${a.id}: ${code ? "stopped early" : `${a.tasks.length} answers in`}, $${usd.toFixed(2)}. Read trial/results/${a.id} in the private task bank.`);
    }),
  );
}

async function main() {
  const what = process.argv[2];
  if (what !== "check" && what !== "run") throw new Error("Say check (free) or run (paid).");
  const bank = process.env.TASK_BANK_DIR;
  if (!bank || !fs.existsSync(bank)) throw new Error("TASK_BANK_DIR must point at a checkout of the private task bank.");
  const dir = path.resolve(bank, "trial");
  const agents = waitingTrials(dir);
  if (!agents.length) return console.log("No trial questions are waiting.");
  await (what === "check" ? check(agents, dir) : run(agents, dir));
}

if (/trial\.ts$/.test(process.argv[1] ?? ""))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
