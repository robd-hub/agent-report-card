/**
 * Every full test stops when its answers are in, so someone reads them before Reppo is paid (rulebook 4.7).
 *
 *   npx tsx scripts/answers.ts                        # tests waiting to be read
 *   npx tsx scripts/answers.ts read <id>              # every question, right answer, answer and cheap score
 *   npx tsx scripts/answers.ts approve <id> [<id>]    # the test was fair: Reppo may score it and it may be published
 *   ... approve <id> --fair                           # the same, although the server holds a fact an answer lacks
 *   npx tsx scripts/answers.ts again <id> <question>  # our tester was at fault on these questions: ask only them again
 *   ... again <id> <question> --scores               # the same answers, marked again
 *   ... again <id> --limit                            # only the tries where the server's daily limit was reached
 *   npx tsx scripts/answers.ts shown <id> <question> <fact number> "<words>"  # the text search missed a fact the answer does hold
 *   npx tsx scripts/answers.ts hold <id>              # an approved test turned out unfair: nothing more is paid or published
 *
 * Approve says the test was fair, never that the score is good. On GitHub: "Finish provisional grades" with the agent
 * ids in "approve" does it, then finishes the grade. After "again", carry on with redo.yml, what: resume.
 */
import { REPPO_CREDITS_EACH } from "../src/lib/reppo";
import { gradeRun } from "../src/lib/grade";
import { harderRules } from "../src/lib/efficiency";
import { answerLimit } from "../src/lib/limits";
import { listedFacts, missingFacts, returned } from "../src/lib/missingFacts";
import { ourGaps } from "../src/lib/factProbe";
import { faultNotWritten, readFaults } from "../src/lib/faults";
import { clearRedo, loadRedo } from "../src/lib/redo";
import { listUnfinished, loadUnfinished, saveUnfinished, type Unfinished } from "../src/lib/unfinished";
import { judgeView } from "../src/lib/judgeView";
import { hitDayLimit } from "../src/lib/mcpClient";
import { lookupsUnder, testerDoubts } from "../src/lib/runGate";

const toPay = (u: Unfinished) => u.run!.tasks.filter((t) => t.reppo.status === "queued").length;

function waiting(id: string): Unfinished {
  const u = loadUnfinished(id);
  if (!u?.run || u.review !== "waiting") throw new Error(`${id} has no answers waiting to be read.`);
  return u;
}

/** Kept answers without a fact the server gave to a plain search of ours. */
const gapsOf = (u: Unfinished) =>
  u.run!.tasks.flatMap((t) => {
    const gone = ourGaps(t.criteria ?? "", t.output, u.facts?.[t.taskId]);
    return gone.length ? [`${t.taskId}: the server gave ${gone.map((f) => `"${f}"`).join(" and ")} to a plain search of ours, but the answer lacks it`] : [];
  });

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd) {
    const all = listUnfinished().map((id) => loadUnfinished(id)!).filter((u) => u.run && u.review === "waiting");
    if (!all.length) return console.log("No answers are waiting to be read.");
    for (const u of all) console.log(`${u.agentId}${u.issue ? ` (#${u.issue})` : ""}, ${u.date.slice(0, 10)}: ${u.run!.score ?? "-"} so far. Approving sends ${toPay(u)} answer(s) to Reppo, up to ${toPay(u) * REPPO_CREDITS_EACH} credits.`);
    return;
  }
  if (!rest.length) throw new Error("Give an agent id.");
  if (cmd === "read") {
    const u = waiting(rest[0]);
    // An answer kept from the earlier run had the lookups of that run's rulebook.
    const plan = u.replaces ? loadRedo(u.agentId) : null;
    const look = u.run!.tasks.flatMap((t) => testerDoubts(t, lookupsUnder(plan && !plan.ask.includes(t.taskId) ? plan.run.rulebook : u.rulebook, t.kind)).map((d) => `- ${t.taskId}: ${d}`));
    look.unshift(...gapsOf(u).map((g) => `- ${g}`));
    console.log(look.length ? `Look at these first, because the fault may be ours:\n${look.join("\n")}` : "Nothing points at a fault of ours, but read every answer all the same.");
    const off = u.run!.pointsOff;
    if (off) console.log(`\nPoints off: ${off.total} (size ${off.size.points}, about ${off.size.tokens} tokens a lookup; speed ${off.speed.points}, about ${Math.round((off.speed.ms ?? 0) / 100) / 10} s a question)`);
    for (const t of u.run!.tasks) {
      console.log(`\n=== ${t.taskId} (${t.kind ?? "core"})\nQuestion: ${t.prompt}\nMarking: ${t.criteria}\nCheap judges: ${t.pair?.judges.map((j) => `${j.score} (${j.summary})`).join(" | ") || `${t.serv?.score} (${t.serv?.summary})`}\nAll answers scored: ${t.repeats?.scores.join(", ") ?? t.pair?.score ?? t.serv?.score}${t.limit ? `\nCan score ${t.limit.ceiling} at most: ${t.limit.reason}` : ""}\nReppo: ${t.reppo.status}\n\n${judgeView(t.output, 6000)}`);
    }
    return;
  }
  if (cmd === "approve") {
    // All are checked before any is changed.
    const fair = rest.includes("--fair");
    const tests = rest.filter((r) => r !== "--fair").map(waiting);
    const gaps = tests.flatMap((u) => gapsOf(u).map((g) => `${u.agentId}, ${g}`));
    if (gaps.length && !fair) throw new Error(`Our tester may be at fault, so Reppo isn't paid yet:\n${gaps.join("\n")}\nAsk those questions again (answers.ts again), or approve with --fair if you read the lookups and the server was asked well.`);
    for (const u of tests) {
      u.review = "approved";
      delete u.stopped;
      saveUnfinished(u);
      clearRedo(u.agentId);
      console.log(`Approved ${u.agentId}: ${toPay(u)} answer(s) may go to Reppo.`);
    }
    return;
  }
  if (cmd === "shown") {
    const [id, question, n, ...said] = rest;
    const u = waiting(id);
    const t = u.run!.tasks.find((x) => x.taskId === question);
    if (!t) throw new Error(`${id} has no question ${question}.`);
    const fact = listedFacts(t.criteria ?? "")[Number(n) - 1];
    if (!fact || !missingFacts(t.criteria ?? "", t.output).includes(fact)) throw new Error(`Fact ${n} of ${question} isn't one the text search missed.`);
    const words = said.join(" ").replace(/\s+/g, " ").trim();
    if (words.length < 3 || !returned(t.output).includes(words)) throw new Error("Give the words exactly as the server returned them. They aren't in this answer.");
    t.shown = [...(t.shown ?? []).filter((s) => s.fact !== fact), { fact, words }];
    const limit = harderRules(u.date, u.run!.tasks) ? answerLimit(t) : null;
    if (limit) t.limit = limit;
    else delete t.limit;
    const { aWithheld, ...now } = gradeRun(u.run!.tasks, u.run!.date);
    delete u.run!.aWithheld;
    Object.assign(u.run!, now, aWithheld ? { aWithheld } : {});
    saveUnfinished(u);
    console.log(`${question}: "${fact}" counts as returned ("${words}"). ${limit ? `It can still score ${limit.ceiling} at most: ${limit.reason}.` : "No limit is left on it."}`);
    return;
  }
  if (cmd === "hold") {
    const u = loadUnfinished(rest[0]);
    if (!u?.run) throw new Error(`${rest[0]} has no unpublished test to hold.`);
    u.review = "waiting";
    saveUnfinished(u);
    console.log(`${rest[0]} is held: nothing goes to Reppo or gets published until it is approved again.`);
    return;
  }
  if (cmd === "again") {
    const [id, ...questions] = rest;
    const u = loadUnfinished(id);
    if (!u || u.review === "approved") throw new Error(`${id} has no answers waiting to be read.`);
    const plan = u.replaces ? loadRedo(id) : null;
    // --scores: the answers stay as they are and only their marking is done again, after a fault in what the judges were shown.
    const scoresOnly = questions.includes("--scores");
    if (scoresOnly) questions.splice(questions.indexOf("--scores"), 1);
    const limitOnly = questions.length === 1 && questions[0] === "--limit";
    const spoiled = (s: Unfinished["answers"][string]["saved"][number]) => !!s && hitDayLimit(s.output);
    if (limitOnly) questions.splice(0, 1, ...Object.keys(u.answers).filter((q) => u.answers[q].saved.some(spoiled)));
    if (!questions.length) throw new Error(limitOnly ? `No answer of ${id} met a daily limit.` : "Name the questions to ask again.");
    const unwritten = faultNotWritten(readFaults());
    if (unwritten) throw new Error(unwritten);
    for (const q of questions) if (!u.answers[q]) throw new Error(`${id} has no question ${q}.`);
    for (const q of questions) if (u.replaces && !plan?.ask.includes(q)) throw new Error(`${q} is kept from the earlier run. Add it to "ask" in data/redo/${id}.json first.`);
    for (const q of questions) u.answers[q].saved = scoresOnly ? u.answers[q].saved.map((s) => s && { output: s.output, ...(s.meta ? { meta: s.meta } : {}), answerMs: s.answerMs, ...(s.reply ? { reply: s.reply } : {}) }) : limitOnly ? u.answers[q].saved.map((s) => (spoiled(s) ? null : s)) : [];
    delete u.run;
    delete u.review;
    saveUnfinished(u);
    console.log(`${id}: ${questions.join(", ")} will be ${scoresOnly ? "marked" : "asked"} again when the test carries on. Every other answer is kept.`);
    return;
  }
  throw new Error(`Unknown command ${cmd}: use read, approve, shown, hold or again.`);
}

try {
  main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
