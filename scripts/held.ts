/**
 * Runs held for review (src/lib/gradeGuard.ts needsReview): a very low score from a server whose
 * tools work on an account waits in data/held/<id>.json until the maintainer has read the answers.
 *
 *   npx tsx scripts/held.ts                 # list held runs
 *   npx tsx scripts/held.ts show <id>       # every task: score and the start of the answer
 *   npx tsx scripts/held.ts release <id>    # publish it: move it to data/results, then
 *                                           #   npm run grade -- --watch <id>  sends any open answers to Reppo
 *   npx tsx scripts/held.ts drop <id>       # throw it away (an unfair test); nothing is published
 *
 * Commit data/ after release or drop, and reply on the grade request issue.
 */
import { clearHeld, listHeld, loadHeld, loadReport, saveReport } from "../src/lib/data";
import { taskScore } from "../src/lib/grade";
import { BLOCKED_LABEL, blockedKind, excerptOf } from "../src/lib/gradeGuard";

function main() {
  const [cmd, id] = process.argv.slice(2);
  if (!cmd) {
    const held = listHeld();
    if (!held.length) return console.log("No runs are held for review.");
    for (const h of held) console.log(`${h.agentId}${h.issue ? ` (#${h.issue})` : ""}, held ${h.heldAt.slice(0, 10)}: ${h.run.grade ?? "-"} ${h.run.score ?? ""}. ${h.reason}`);
    return;
  }
  if (!id) throw new Error("Give an agent id.");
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
    const report = loadReport(id);
    report.runs.push(held.run);
    saveReport(report);
    clearHeld(id);
    const open = held.run.tasks.filter((t) => t.reppo.status === "queued").length;
    console.log(`Released ${id}: ${held.run.grade ?? "-"} ${held.run.score ?? ""} is now in data/results.${open ? ` ${open} answer(s) still go to Reppo: run npm run grade -- --watch ${id}` : ""}`);
    return;
  }
  if (cmd === "drop") {
    clearHeld(id);
    console.log(`Dropped the held run for ${id}. Nothing was published.`);
    return;
  }
  throw new Error(`Unknown command ${cmd}: use show, release or drop.`);
}

main();
