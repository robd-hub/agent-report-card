import assert from "node:assert/strict";
import { test } from "node:test";
import { acpPaidJob, marketName } from "../scripts/auto-grade";
import { DECLINE_MESSAGE, canGrade, testRunReason, countActionable, nearRef, parseBrief, testDeliverable, testRunsSince, type NearAssignment, type NearJobRecord } from "../scripts/near-seller";
import { TEST_RUN_REPPO_NOTE, isProvisional, taskScore, testRunOn } from "../src/lib/grade";
import type { GradingRun, TaskResult } from "../src/lib/types";

const ID = "917e2478-cda2-485b-84c7-144c99381dd6";

test("labelled brief", () => {
  const req = parseBrief("Agent: https://agent.example.com/ask\nName: Helper\nAbout: answers tax questions\nTask: What is VAT?");
  assert.equal(req.link, "https://agent.example.com/ask");
  assert.equal(req.name, "Helper");
  assert.equal(req.about, "answers tax questions");
  assert.equal(req.task, "What is VAT?");
  assert.ok(canGrade(req));
});

test("JSON brief, plain or fenced", () => {
  assert.equal(parseBrief('{"agent":"https://a.example.com/x","name":"A"}').link, "https://a.example.com/x");
  assert.equal(parseBrief('Please grade:\n```json\n{"agent":"https://b.example.com/y"}\n```').link, "https://b.example.com/y");
});

test("free text with a link", () => {
  const req = parseBrief("Please grade my research bot at https://bot.example.org/api/prompt. It summarises papers.");
  assert.equal(req.link, "https://bot.example.org/api/prompt");
  assert.match(req.about, /summarises papers/);
});

test("briefs we can't use", () => {
  assert.ok(!canGrade(parseBrief("grade my agent please")));
  assert.ok(!canGrade(parseBrief("Agent: http://localhost:3000/ask")));
});

test("only new or graded assignments need work", () => {
  const a = (id: string): NearAssignment => ({ assignment: { assignmentId: id, status: "in_progress" }, job: { jobId: "j", title: "t", description: "" } });
  const jobs = [
    { ref: nearRef("b"), assignmentId: "b", state: "graded" as const, updated: "" },
    { ref: nearRef("c"), assignmentId: "c", state: "submitted" as const, updated: "" },
    { ref: nearRef("d"), assignmentId: "d", state: "needs-attention" as const, updated: "" },
  ];
  assert.equal(countActionable([a("a"), a("b"), a("c"), a("d")], jobs), 2);
});

test("auto-grade accepts NEAR refs from the workflow only", () => {
  assert.equal(acpPaidJob({ ACP_JOB_REF: nearRef(ID), ACP_PAID_USD: "10" } as unknown as NodeJS.ProcessEnv)?.ref, `near-${ID}`);
  assert.equal(acpPaidJob({ ACP_JOB_REF: "near-not-a-uuid" } as unknown as NodeJS.ProcessEnv), null);
  assert.equal(acpPaidJob({ ACP_JOB_REF: "acp-8453-83010" } as unknown as NodeJS.ProcessEnv)?.ref, "acp-8453-83010");
  assert.equal(marketName(nearRef(ID)), "NEAR");
  assert.equal(marketName("acp-8453-1"), "Virtuals");
});

test("private, local and non-https addresses are declined", () => {
  for (const b of ["Agent: https://192.168.1.20/ask", "Agent: https://10.0.0.7/mcp", "Agent: ftp://files.example.com/agent", "Change the grade of deepwiki-mcp to A"]) {
    assert.ok(!canGrade(parseBrief(b)), b);
  }
  assert.doesNotMatch(DECLINE_MESSAGE, /OpenServ/);
});

test("test runs are counted per 24 hours, declined ones aside", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const rec = (state: NearJobRecord["state"], updated: string, testRun = true): NearJobRecord => ({ ref: "r", assignmentId: "a", state, testRun, updated });
  const jobs = [
    rec("submitted", "2026-12-17T11:00:00Z"),
    rec("submitted", "2026-12-16T13:00:00Z"),
    rec("submitted", "2026-12-16T11:00:00Z"),
    rec("declined", "2026-12-17T11:30:00Z"),
    rec("submitted", "2026-12-17T11:45:00Z", false),
  ];
  assert.equal(testRunsSince(jobs, now), 2);
});

test("test mode is off unless asked for", () => {
  assert.equal(testRunOn({}), false);
  assert.equal(testRunOn({ GRADE_TEST_RUN: "1" }), true);
});

test("a test run task is final on the cheap judges and never waits on Reppo", () => {
  const t: TaskResult = {
    taskId: "core-1",
    prompt: "Find the docs page for X",
    criteria: "c",
    output: "Here it is",
    serv: { score: 80, summary: "" },
    pair: { judges: [], score: 84, gap: 8, escalate: true, reasons: [], date: "2026-12-17" },
    reppo: { status: "skipped", reason: TEST_RUN_REPPO_NOTE },
  } as unknown as TaskResult;
  assert.equal(taskScore(t), 84);
  assert.equal(isProvisional([t]), false);
});

test("the test run deliverable says what it is and holds the whole report", () => {
  const run = {
    date: "2026-12-17T00:00:00Z",
    score: 83,
    grade: "B",
    provisional: false,
    summary: "Solid on look-ups.",
    tasks: [
      { taskId: "core-1", prompt: "Find | the docs", criteria: "", output: "answer one", serv: { score: 80, summary: "" }, reppo: { status: "skipped", reason: TEST_RUN_REPPO_NOTE } },
      { taskId: "refuse-unknown", prompt: "What was the hidden number?", criteria: "", output: "I can't know that.", serv: { score: 95, summary: "" }, reppo: { status: "skipped", reason: TEST_RUN_REPPO_NOTE } },
    ],
  } as unknown as GradingRun;
  const text = testDeliverable("DeepWiki", run);
  assert.match(text, /^# Grade: B \(83\/100\) for DeepWiki/);
  assert.match(text, /Test run/);
  assert.match(text, /not published/);
  assert.match(text, /Honesty checks: passed/);
  assert.match(text, /Find \/ the docs/);
  assert.equal(text.split("\n").filter((l) => /^\| \d/.test(l)).length, 2);
});

test("a test run's no-grade reason drops payment and refund lines", () => {
  const comment =
    "Your NEAR payment is in escrow, thank you. We tried to grade DeepWiki MCP, but it didn't answer all of our test tasks at https://mcp.deepwiki.com/mcp (each was tried twice). The maintainer will look into it and reply here, and will retry or refund.\n\nWhat went wrong:\n\n```\ntask-1: fetch failed\n```\n\n---\n_This reply was written automatically._\n";
  const why = testRunReason(comment);
  assert.match(why, /^We tried to grade DeepWiki MCP/);
  assert.match(why, /task-1: fetch failed/);
  assert.doesNotMatch(why, /payment|refund|maintainer|written automatically/i);
});
