import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isWaiting, waitingAgents } from "../scripts/waiting-grades";
import type { GradingRun } from "../src/lib/types";

const run = (provisional: boolean, ...reppo: object[]) =>
  ({ date: "2026-12-18T05:31:56Z", provisional, tasks: reppo.map((r, i) => ({ taskId: `core-${i + 1}`, reppo: r })) }) as unknown as GradingRun;

test("a provisional run with answers still at Reppo is waiting", () => {
  assert.equal(isWaiting(run(true, { status: "done", score: 100 }, { status: "pending", evalId: "e1" })), true);
  assert.equal(isWaiting(run(true, { status: "queued" })), true);
  assert.equal(isWaiting(run(true, { status: "error", message: "timeout" })), true);
});

test("a final run, a spent retry or no credits is not waiting", () => {
  assert.equal(isWaiting(run(false, { status: "pending", evalId: "e1" })), false);
  assert.equal(isWaiting(run(true, { status: "done", score: 90 }, { status: "skipped" })), false);
  assert.equal(isWaiting(run(true, { status: "error", message: "Out of Reppo credits" })), false);
  assert.equal(isWaiting({ ...run(true, { status: "error", message: "x" }), tasks: [{ taskId: "a", reppo: { status: "error", message: "x" }, reppoRetried: true }] } as unknown as GradingRun), false);
  assert.equal(isWaiting(undefined), false);
});

test("lists only agents whose latest run is waiting", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
  fs.mkdirSync(path.join(dir, "results"));
  const write = (id: string, runs: GradingRun[]) => fs.writeFileSync(path.join(dir, "results", `${id}.json`), JSON.stringify({ agentId: id, runs }));
  write("compass", [run(true, { status: "done", score: 100 }, { status: "pending", evalId: "e" }, { status: "queued" })]);
  write("svelte-mcp", [run(false, { status: "done", score: 72 })]);
  write("older", [run(true, { status: "queued" }), run(false, { status: "done", score: 80 })]);
  assert.deepEqual(waitingAgents(dir), ["compass"]);
  write("google", [run(true, { status: "queued" })]);
  assert.deepEqual(waitingAgents(dir, ["google"]), ["google"], "approving one test must not finish another");
  assert.deepEqual(waitingAgents(dir, ["svelte-mcp"]), []);
});
