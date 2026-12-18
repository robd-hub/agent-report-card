/**
 * After a grading rule changes: which published grades were made under an older rulebook version,
 * so the maintainer can decide whether any of them needs a second look or a retest under the new rule
 * (a retest is paid by whoever asks, unless the maintainer offers one). Reads data/ only; changes nothing.
 *
 *   npx tsx scripts/rule-recheck.ts          # every latest grade made before the current version
 *   npx tsx scripts/rule-recheck.ts 3.5      # only those made before version 3.5
 */
import { latestRun, loadAgents, loadReport } from "../src/lib/data";
import { CURRENT_RULEBOOK, rulebookFor } from "../src/lib/rulebook";

const num = (v: string) => v.split(".").map(Number).reduce((n, p, i) => n + p / 1000 ** i, 0);
const before = process.argv[2] ?? CURRENT_RULEBOOK.version;
const rows = loadAgents()
  .map((a) => ({ a, run: latestRun(loadReport(a.id)) }))
  .filter((r) => r.run)
  .map(({ a, run }) => ({ id: a.id, grade: run!.grade, score: run!.score, date: run!.date.slice(0, 10), version: run!.rulebook ?? rulebookFor(run!.date).version }))
  .filter((r) => num(r.version) < num(before))
  .sort((x, y) => x.date.localeCompare(y.date));

if (!rows.length) console.log(`Every latest grade was made under rulebook ${before} or later.`);
else {
  console.log(`${rows.length} latest grade(s) made before rulebook ${before}:`);
  for (const r of rows) console.log(`  ${r.id}: ${r.grade ?? "-"} ${r.score ?? ""}, ${r.date}, rulebook ${r.version}`);
  console.log("Read what changed in data/rulebook.json, then note in the PR which of these the change could have moved.");
}
