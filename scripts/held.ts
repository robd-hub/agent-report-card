/**
 * Runs held for review (src/lib/gradeGuard.ts needsReview): a very low (or, from rulebook 3.8, a very high)
 * score from a server whose tools work on an account waits in data/held/<id>.json until the maintainer has
 * read the answers. Every release, drop and withdrawal is added to data/review-log.json (src/lib/reviewLog.ts).
 *
 *   npx tsx scripts/held.ts                 # list held runs
 *   npx tsx scripts/held.ts show <id>       # every task: score and the start of the answer
 *   npx tsx scripts/held.ts release <id>    # publish it: move it to data/results, then
 *                                           #   npm run grade -- --watch <id>  sends any open answers to Reppo
 *   npx tsx scripts/held.ts drop <id> "why"        # throw it away (an unfair test); nothing is published
 *   npx tsx scripts/held.ts withdraw <id> "why"    # take back the latest PUBLISHED run (moves it out of
 *                                                  #   data/results into data/withdrawn/<id>.json)
 *
 * Commit data/ after release or drop, and reply on the grade request issue.
 */
import fs from "node:fs";
import path from "node:path";
import { clearHeld, listHeld, loadHeld, loadReport, saveReport } from "../src/lib/data";
import { currentJudges } from "../src/lib/rulebook";
import { saveUnfinished } from "../src/lib/unfinished";
import { logReview } from "../src/lib/reviewLog";
import { taskScore } from "../src/lib/grade";
import { BLOCKED_LABEL, blockedKind, excerptOf } from "../src/lib/gradeGuard";

function main() {
  const [cmd, id, ...why] = process.argv.slice(2);
  const note = why.join(" ").trim();
  if (!cmd) {
    const held = listHeld();
    if (!held.length) return console.log("No runs are held for review.");
    for (const h of held) console.log(`${h.agentId}${h.issue ? ` (#${h.issue})` : ""}, held ${h.heldAt.slice(0, 10)}: ${h.run.grade ?? "-"} ${h.run.score ?? ""}. ${h.reason}`);
    return;
  }
  if (!id) throw new Error("Give an agent id.");
  if (cmd === "withdraw") return withdraw(id, note);
  const held = loadHeld(id);
  if (!held) throw new Error(`No held run for ${id}.`);
  if (cmd === "show") {
    console.log(`${id}: ${held.run.grade ?? "-"} ${held.run.score ?? ""}. ${held.reason}\n`);
    for (const t of held.run.tasks) {
      const s = taskScore(t);
      const kind = blockedKind(t.output);
      console.log(`${t.taskId}: ${s === null ? "-" : Math.round(s)}  ${(t.prompt ?? "").replace(/\s+/g, " ").slice(0, 100)}${kind ? `\n  looks like setup: it ${BLOCKED_LABEL[kind]}` : ""}\n  answer: ${excerptOf(t.output, 400)}\n`);
    }
    console.log("Pre-read verdict (docs/held-review.md): \"setup problem\" or \"real failure\", with the tasks and answers that show it.");
    return;
  }
  if (cmd === "release") {
    const open = held.run.tasks.filter((t) => t.reppo.status === "queued").length;
    // Judge scores still to come: it waits with the other unfinished runs and is published once they are in.
    if (open) saveUnfinished({ agentId: id, date: held.run.date, rulebook: held.run.rulebook ?? "", judges: held.run.judges ?? currentJudges(), ...(held.issue ? { issue: held.issue } : {}), repeats: 1, answers: {}, run: held.run, review: "approved" });
    else {
      const report = loadReport(id);
      report.runs.push(held.run);
      saveReport(report);
    }
    clearHeld(id);
    logReview({ agentId: id, action: "released", ...(held.issue ? { issue: held.issue } : {}), score: held.run.score, grade: held.run.grade, reason: note || "Checked by hand: the answers show a real result, published unchanged." });
    console.log(`Released ${id}: ${held.run.grade ?? "-"} ${held.run.score ?? ""} ${open ? "goes to data/results once every judge has scored it" : "is now in data/results"}.${open ? ` ${open} answer(s) still go to Reppo: run npm run grade -- --watch ${id}` : ""}`);
    return;
  }
  if (cmd === "drop") {
    if (!note) throw new Error('Say why, for the public review log: drop <id> "why"');
    clearHeld(id);
    logReview({ agentId: id, action: "dropped", ...(held.issue ? { issue: held.issue } : {}), score: held.run.score, reason: note });
    console.log(`Dropped the held run for ${id}. Nothing was published.`);
    return;
  }
  throw new Error(`Unknown command ${cmd}: use show, release, drop or withdraw.`);
}

/** Takes back the latest published run of an agent, keeps it in data/withdrawn/<id>.json, and logs why. */
function withdraw(id: string, note: string) {
  if (!note) throw new Error('Say why, for the public review log: withdraw <id> "why"');
  const report = loadReport(id);
  const run = report.runs.pop();
  if (!run) throw new Error(`${id} has no published run.`);
  const dir = path.resolve(process.cwd(), process.env.ARC_DATA_DIR || "data", "withdrawn");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  const kept = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { runs: unknown[] }) : { runs: [] };
  kept.runs.push({ withdrawnAt: new Date().toISOString(), reason: note, run });
  fs.writeFileSync(file, JSON.stringify(kept, null, 2) + "\n");
  saveReport(report);
  logReview({ agentId: id, action: "withdrawn", score: run.score, grade: run.grade, reason: note });
  console.log(`Withdrew ${id}'s ${run.grade ?? "-"} ${run.score ?? ""} from ${run.date.slice(0, 10)}. Kept in data/withdrawn/${id}.json and logged.`);
}

main();
