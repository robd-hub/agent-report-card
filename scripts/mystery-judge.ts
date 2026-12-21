// Polly Mystery Shopper: judge the deliveries in data/mystery-shop/purchases.json.
//
// Every delivered purchase without a verdict is scored by the cheap judge pair
// (src/lib/pair.ts, two SERV calls each), at most JUDGE_MAX_PER_RUN a run.
// A paid job the market marked finished that still has no delivery after
// EMPTY_AFTER_HOURS gets "not-delivered" (no SERV call). Without SERV_API_KEY
// nothing is judged and no verdict is invented. Reppo is never asked, nothing
// is bought, and no grade changes. Run by mystery-buy.yml after each buy or
// check; `DRY_RUN=1` only lists what it would judge.
import fs from "node:fs";
import path from "node:path";
import { pairCheck } from "../src/lib/pair";
import type { PurchaseLog } from "../src/lib/mysteryBuy";
import { JUDGE_MAX_PER_RUN, emptyDelivery, judgeCriteria, needsJudging, notDeliveredVerdict, verdictFromPair } from "../src/lib/mysteryJudge";

const LOG_FILE = path.join(process.cwd(), "data", "mystery-shop", "purchases.json");

const LABEL: Record<string, string> = { pass: "As promised", fail: "Fell short", "cannot-judge": "Polly couldn't tell", "not-delivered": "Not delivered" };

function report(md: string) {
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

async function main() {
  if (!fs.existsSync(LOG_FILE)) return console.log("No purchase record yet.");
  const log = JSON.parse(fs.readFileSync(LOG_FILE, "utf8")) as PurchaseLog;
  const now = new Date();
  const dry = process.env.DRY_RUN === "1";
  const lines: string[] = [];
  let changed = false;

  for (const p of log.purchases.filter((p) => emptyDelivery(p, now))) {
    lines.push(`| ${p.agent} | ${p.market} | ${LABEL["not-delivered"]} | no delivery after the wait |`);
    if (!dry) {
      p.verdict = notDeliveredVerdict(now);
      changed = true;
    }
  }

  const todo = log.purchases.filter((p) => needsJudging(p, now));
  if (todo.length && !process.env.SERV_API_KEY) {
    console.error(`${todo.length} deliveries wait to be judged, but SERV_API_KEY isn't set, so none are judged.`);
  } else {
    for (const p of todo.slice(0, JUDGE_MAX_PER_RUN)) {
      if (dry) {
        lines.push(`| ${p.agent} | ${p.market} | would judge | |`);
        continue;
      }
      try {
        const pair = await pairCheck(p.prompt, judgeCriteria(p), p.deliverable!);
        p.verdict = verdictFromPair(pair, now);
        changed = true;
        const scores = pair.judges.map((j) => j.score).join(" and ") || "no scores";
        lines.push(`| ${p.agent} | ${p.market} | ${LABEL[pair.verdict]} | ${scores} |`);
        // Saved after each one, so a stopped run keeps what it paid SERV for.
        fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2) + "\n");
      } catch (e) {
        lines.push(`| ${p.agent} | ${p.market} | not judged | ${(e as Error).message.slice(0, 120).replace(/\|/g, "/")} |`);
      }
    }
    if (todo.length > JUDGE_MAX_PER_RUN) console.log(`${todo.length - JUDGE_MAX_PER_RUN} more wait for the next run.`);
  }

  if (changed && !dry) fs.writeFileSync(LOG_FILE, JSON.stringify(log, null, 2) + "\n");
  if (!lines.length) return console.log("Nothing to judge.");
  report(["", `### Deliveries judged${dry ? " (dry run)" : ""}`, "", "| Agent | Market | Verdict | Judges' scores |", "| --- | --- | --- | --- |", ...lines].join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
