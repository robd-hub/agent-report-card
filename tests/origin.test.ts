import { test } from "node:test";
import assert from "node:assert/strict";
import { runOrigin } from "../src/lib/origin";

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
