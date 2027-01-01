import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runOrigin } from "../src/lib/origin";
import { whyTested } from "../src/lib/unfinished";

test("paid tests are requested", () => {
  assert.equal(runOrigin({ free: false, makerAsked: false, surveillance: false }), "requested");
});

test("free tests are unsolicited unless the maker asked", () => {
  assert.equal(runOrigin({ free: true, makerAsked: false, surveillance: false }), "unsolicited");
  assert.equal(runOrigin({ free: true, makerAsked: true, surveillance: false }), "requested");
});

test("90-day reviews we queued are unsolicited", () => {
  assert.equal(runOrigin({ free: true, makerAsked: true, surveillance: true }), "unsolicited");
});

test("a paused test carried on later still says why it was made", () => {
  const started = whyTested({ GRADE_ORIGIN: "unsolicited" }, null);
  assert.deepEqual(started, { origin: "unsolicited" });
  assert.deepEqual(whyTested({}, started), { origin: "unsolicited" });
  const review = whyTested({ GRADE_ORIGIN: "unsolicited", GRADE_TRIGGER: "surveillance" }, null);
  assert.deepEqual(whyTested({}, review), { origin: "unsolicited", trigger: "surveillance" });
  assert.deepEqual(whyTested({}, null), {});
});

test("a finished request is closed before its needs-attention label comes off, so no new test starts", () => {
  const code = fs.readFileSync("scripts/finish-provisional.ts", "utf8");
  const closed = code.indexOf('state: "closed"');
  assert.ok(closed > 0 && closed < code.indexOf("labels/needs-attention`"));
});
