import assert from "node:assert/strict";
import { test } from "node:test";
import { acpPaidJob, marketName } from "../scripts/auto-grade";
import { canGrade, countActionable, nearRef, parseBrief, type NearAssignment } from "../scripts/near-seller";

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
