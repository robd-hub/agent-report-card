import { test } from "node:test";
import assert from "node:assert/strict";
import { checkUrl, classify, hasTarget, jobKind, LOOKUP_OFFERING, lookupDeliverable, parseLookup, runLookup, sellingOn, shortWindow } from "../src/lib/acpLookup";
import { countActionable } from "../scripts/acp-seller";

const W = "0x7e23593F2b56B63fB8ab3B8FbB0BFf4cB5B39607";

test("each offering has its own switch, off unless set to 1", () => {
  assert.equal(sellingOn("lookup", {}), false);
  assert.equal(sellingOn("grade", {}), false);
  assert.equal(sellingOn("lookup", { ACP_SELL_LOOKUPS: "1" }), true);
  assert.equal(sellingOn("grade", { ACP_SELL_LOOKUPS: "1" }), false);
  assert.equal(sellingOn("grade", { ACP_SELL_GRADES: "1" }), true);
});

test("a job is a lookup only when it came from the lookup offering", () => {
  assert.equal(jobKind(LOOKUP_OFFERING), "lookup");
  assert.equal(jobKind(` ${LOOKUP_OFFERING.toUpperCase()} `), "lookup");
  assert.equal(jobKind("gradeAgent"), "grade");
  assert.equal(jobKind(""), "grade");
  assert.equal(jobKind(undefined), "grade");
});

test("classify finds one identifier", () => {
  assert.deepEqual(classify(W), { acp: W.toLowerCase() });
  assert.deepEqual(classify(`https://app.virtuals.io/acp/agent-details/12?w=${W}`), { acp: W.toLowerCase() });
  assert.deepEqual(classify("https://example.com/mcp"), { url: "https://example.com/mcp" });
  assert.deepEqual(classify("io.github.acme/weather"), { mcp: "io.github.acme/weather" });
  assert.deepEqual(classify("mcp:io.github.acme/weather"), { mcp: "io.github.acme/weather" });
  assert.deepEqual(classify("8453:1234"), { erc8004: "8453:1234" });
  assert.deepEqual(classify("erc8004:8453:1234"), { erc8004: "8453:1234" });
  assert.deepEqual(classify("the best trading bot"), {});
});

test("parseLookup reads JSON, named fields or plain text", () => {
  assert.deepEqual(parseLookup(JSON.stringify({ agent: W, job: "write-sql" })), { acp: W.toLowerCase(), job: "write-sql" });
  assert.deepEqual(parseLookup(JSON.stringify({ mcp: "mcp:io.github.acme/weather" })), { mcp: "io.github.acme/weather" });
  assert.deepEqual(parseLookup(JSON.stringify({ erc8004: "8453:7" })), { erc8004: "8453:7" });
  assert.deepEqual(parseLookup(`Please check ${W}`), { acp: W.toLowerCase() });
  assert.deepEqual(parseLookup(JSON.stringify({ job: "x<script>" , agent: "https://a.example" })), { url: "https://a.example", job: "xscript" });
  assert.equal(hasTarget(parseLookup("nothing here")), false);
});

test("checkUrl asks Agent Parrot's hire check", () => {
  assert.equal(checkUrl({ acp: "0xabc", job: "write-sql" }, "https://agentparrot.app/"), "https://agentparrot.app/api/check?acp=0xabc&job=write-sql");
});

test("the deliverable carries the verdict, grade and report, or how to get tested", () => {
  const tested = JSON.parse(lookupDeliverable({ acp: "0xabc" }, {
    tested: true, verdict: "pass", hire: true, reasons: ["Grade A (95 out of 100)."], notes: [],
    agent: { grade: "A", score: 95, gradedAt: "2026-12-15", page: "https://agentparrot.app/agents/x" },
    age: { days: 5, state: "fresh" }, proof: { report: "https://grader.designimp.com/agents/x/" },
  }));
  assert.equal(tested.verdict, "pass");
  assert.equal(tested.grade, "A");
  assert.equal(tested.report, "https://grader.designimp.com/agents/x/");
  assert.equal(tested.getTested, undefined);
  assert.match(tested.source.note, /does not change any grade/);
  const untested = JSON.parse(lookupDeliverable({ acp: "0xabc" }, { tested: false, verdict: "untested", test: "https://agentparrot.app/get-polly-tested" }));
  assert.equal(untested.tested, false);
  assert.equal(untested.grade, null);
  assert.equal(untested.getTested, "https://agentparrot.app/get-polly-tested");
});

test("runLookup throws when the hire check can't answer, so the job is retried", async () => {
  const bad = (async () => new Response("down", { status: 503 })) as typeof fetch;
  await assert.rejects(runLookup({ acp: "0xabc" }, bad), /503/);
  const ok = (async () => Response.json({ tested: false, verdict: "untested" })) as typeof fetch;
  assert.equal(JSON.parse(await runLookup({ acp: "0xabc" }, ok)).verdict, "untested");
});

test("lookups never start the heavier seller", () => {
  const sessions = [
    { chainId: 8453, jobId: "1", status: "open" as const },
    { chainId: 8453, jobId: "2", status: "funded" as const },
  ];
  assert.equal(countActionable(sessions, []), 2);
  assert.equal(countActionable(sessions, [], (s) => s.jobId === "1"), 1);
});

test("shortWindow tells a 10-minute lookup from a 24-hour grade order", () => {
  const opened = 1_800_000_000;
  assert.equal(shortWindow(opened + 10 * 60 + 300, opened), true);
  assert.equal(shortWindow(BigInt(opened + 10 * 60), opened * 1000), true);
  assert.equal(shortWindow(opened + 24 * 3600, opened), false);
  assert.equal(shortWindow(null, opened), false);
  assert.equal(shortWindow(opened + 600, null), false);
});
