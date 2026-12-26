import test from "node:test";
import assert from "node:assert/strict";
import { LedgerCore, KEEP_DAYS } from "../src/ledger-core.js";
import { mapStorage } from "./helpers.js";

test("daily limits stop at the limit", async () => {
  const L = new LedgerCore(mapStorage());
  assert.equal(await L.allow("tests", 2), true);
  assert.equal(await L.allow("tests", 2), true);
  assert.equal(await L.allow("tests", 2), false);
  assert.equal(await L.allow("tests", 2, Date.now() + 86_400_000), true);
});

test("runs, codes and the 30-day clean-up", async () => {
  const st = mapStorage();
  const L = new LedgerCore(st);
  const old = { id: "old", code: "1234", createdAt: Date.now() - (KEEP_DAYS + 1) * 86_400_000 };
  await st.put("run:old", old); await st.put("code:1234", "old"); await st.put("recent", ["old"]);
  await L.putRun({ id: "new", createdAt: Date.now() });
  assert.equal(await L.getRun("old"), null);
  assert.equal(await st.get("code:1234"), undefined);
  assert.deepEqual((await L.recentRuns()).map((r) => r.id), ["new"]);
  const code = await L.claimCode("new");
  assert.match(code, /^\d{4}$/);
  assert.equal((await L.findByCode(code)).id, "new");
  assert.equal((await L.updateRun("new", { status: "done" })).status, "done");
  await L.setNote("x", { a: 1 });
  await L.setNote("x", { a: 2 });
  assert.deepEqual(await L.takeNote("x"), { a: 1 });
  assert.deepEqual(await L.takeNote("x"), { a: 2 });
  assert.equal(await L.takeNote("x"), null);
});
