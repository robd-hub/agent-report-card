// Vercel "Ignored Build Step" (vercel.json ignoreCommand). Exit 0 skips the deploy, exit 1 builds.
// The grading bots commit to main many times a day; most of those commits only touch files the website never
// reads (job logs, seed plans, Peek batch lists, replay files, docs, tests, the Rovo app, the Invoice Guard prototype). Those skip the deploy. Anything else builds,
// including every grade result, agents.json, payments.json (the server checks it to refuse a reused payment),
// replies, the rulebook and the held runs. When unsure (no previous deploy, a missing commit), it builds.
import { execFileSync } from "node:child_process";

export const SKIP = [
  /^data\/near-jobs\.json$/,
  /^data\/acp-jobs\.json$/,
  /^data\/openserv-workflows\.json$/,
  /^data\/mystery-shop\//,
  /^data\/judge-check\//,
  /^data\/market-seed\//,
  /^data\/acp-seed\//,
  /^data\/peek-batch\//,
  /^data\/surveillance\.json$/,
  /^data\/review-log\.json$/,
  /^data\/tool-watch\.json$/,
  /^data\/withdrawn\//,
  /^data\/(graph|pair)-replay[^/]*\.json$/,
  // Bot and maintenance scripts; the build runs only prepare-server.ts and badges.ts, and this file decides.
  /^scripts\/(?!prepare-server\.ts$|badges\.ts$|vercel-ignore\.mjs$)/,
  /^docs\//,
  /^tests\//,
  /^polly-for-rovo\//,
  /^invoice-guard\//,
  /^\.github\//,
  /^[^/]+\.md$/,
];

export const skippable = (files) => files.length > 0 && files.every((f) => SKIP.some((re) => re.test(f)));

function main() {
  const prev = process.env.VERCEL_GIT_PREVIOUS_SHA;
  const head = process.env.VERCEL_GIT_COMMIT_SHA || "HEAD";
  if (!prev) return build("no previous deploy to compare with");
  let files;
  try {
    files = execFileSync("git", ["diff", "--name-only", prev, head], { encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    return build(`can't compare with ${prev.slice(0, 7)}`);
  }
  if (skippable(files)) {
    console.log(`Skipping the deploy: only ${files.length} file(s) the website doesn't read changed (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", ..." : ""}).`);
    process.exit(0);
  }
  build(`${files.filter((f) => !SKIP.some((re) => re.test(f))).slice(0, 5).join(", ")} changed`);
}

function build(why) {
  console.log(`Building: ${why}.`);
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
