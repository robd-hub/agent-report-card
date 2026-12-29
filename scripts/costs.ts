/**
 * What full tests have really cost, against what we charge. Free: it only reads data/spend.
 *
 *   npm run costs                # every test, then the average
 *   npm run costs -- <agent id>  # one agent
 */
import { GRADE_PRICE_USD } from "../src/lib/links";
import { listSpend, loadSpend, spendLine } from "../src/lib/spend";

const only = process.argv.slice(2);
const all = listSpend()
  .filter((id) => !only.length || only.includes(id))
  .flatMap((id) => loadSpend(id).map((e) => ({ id, e })));
for (const { id, e } of all) console.log(spendLine(id, e));

if (!all.length) console.log("No costs recorded yet. They start with the first test run after this was added.");
else {
  const known = all.filter((x) => x.e.usd !== null);
  const total = known.reduce((n, x) => n + x.e.usd!, 0);
  const published = known.filter((x) => x.e.what === "test" && x.e.end === "accepted").length;
  const left = all.length - known.length;
  console.log(`\nTotal $${total.toFixed(2)}${left ? `, leaving out ${left} with an unknown price` : ""}. Published tests: ${published}.`);
  if (published) {
    const each = total / published;
    console.log(`Everything spent, shared over the published tests: $${each.toFixed(2)} each. We charge $${GRADE_PRICE_USD}, which leaves $${(GRADE_PRICE_USD - each).toFixed(2)} before card fees.`);
  }
}
