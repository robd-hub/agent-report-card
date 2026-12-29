/**
 * Keeps questions nobody has asked yet out of this public repo (src/lib/privateQuestions.ts). Free: it calls nothing.
 *
 *   npx tsx scripts/private-questions.ts take-redo [ids]   # before a redo: bring its plans in from the task bank
 *   npx tsx scripts/private-questions.ts put-back          # after a run: questions that were never asked go back
 *
 * Both need HIDDEN_TASKS=1 and TASK_BANK_DIR; put-back also needs ASKED_FILE, where scripts/grade.ts notes who was asked.
 * The log is public, so only agent ids are printed.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { privateDir, putBackUnasked, takeRedo } from "../src/lib/privateQuestions";
import type { AgentConfig } from "../src/lib/types";

const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });

function main() {
  const [cmd, ...ids] = process.argv.slice(2);
  const dir = privateDir();
  if (!dir) return console.log("No task bank here, so nothing to do.");
  const data = path.resolve("data");
  if (cmd === "take-redo") {
    const { taken, choose } = takeRedo(ids, data, dir);
    if (choose.length) throw new Error(`Nothing was run. Several plans are waiting, so name the ones to run: ${choose.join(" ")}`);
    return console.log(`Redo plans brought in from the task bank: ${taken.join(", ") || "none"}.`);
  }
  if (cmd === "put-back") {
    if (!process.env.ASKED_FILE) throw new Error("Set ASKED_FILE, the file scripts/grade.ts notes asked agents in.");
    const asked = new Set(fs.existsSync(process.env.ASKED_FILE) ? fs.readFileSync(process.env.ASKED_FILE, "utf8").split("\n").filter(Boolean) : []);
    const before = JSON.parse(git("show", "HEAD:data/agents.json")) as AgentConfig[];
    const plans = git("ls-tree", "--name-only", "HEAD", "data/redo/").split("\n").filter((f) => f.endsWith(".json")).map((f) => path.basename(f, ".json"));
    const put = putBackUnasked(data, dir, before, plans, asked);
    return console.log(`Questions kept private because they were never asked: ${put.join(", ") || "none"}.`);
  }
  throw new Error("Use take-redo or put-back.");
}

try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
