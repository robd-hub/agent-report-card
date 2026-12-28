import { test } from "node:test";
import assert from "node:assert/strict";
import { envNumber } from "../src/lib/envNumber";
import { SpendLedger } from "../src/lib/paidAgents";
import { readJsonObject } from "../src/server/http";
import { POST as hirePOST, testing } from "../src/server/hire";
import { POST as requestPOST } from "../src/server/request";

test("a money cap with a typo falls back to its default instead of switching off", () => {
  assert.equal(envNumber(undefined, 2), 2);
  assert.equal(envNumber("", 2), 2);
  assert.equal(envNumber("  ", 2), 2);
  assert.equal(envNumber("$1", 2), 2);
  assert.equal(envNumber("1,50", 2), 2);
  assert.equal(envNumber("-5", 2), 2);
  assert.equal(envNumber("Infinity", 2), 2);
  assert.equal(envNumber("0", 2), 0, "zero is a real cap: pay nothing");
  assert.equal(envNumber(" 0.75 ", 2), 0.75);
});

test("a spend ledger with a broken cap pays nothing", () => {
  const broken = new SpendLedger(Number("$1"), 3);
  assert.match(broken.problem("x402:a", 0.01) ?? "", /cap/);
  const broken2 = new SpendLedger(1, Number.NaN);
  assert.match(broken2.problem("x402:a", 0.01) ?? "", /cap/);
  const fine = new SpendLedger(1, 3);
  assert.equal(fine.problem("x402:a", 1), null);
  assert.match(fine.problem("x402:a", 1.01) ?? "", /limit/);
  fine.add("x402:a", 1); fine.add("x402:a", 1); fine.add("x402:a", 1);
  assert.match(fine.problem("x402:a", 0.01) ?? "", /past/);
});

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://grader.designimp.com/api/x/", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body });

test("readJsonObject takes objects only", async () => {
  assert.deepEqual(await readJsonObject(post('{"a":1}')), { a: 1 });
  for (const bad of ["null", "[1]", '"hi"', "3", "{broken", ""]) assert.equal(await readJsonObject(post(bad)), null, bad);
});

test("hire: a JSON body that isn't an object is refused with 400 before anything is paid", async () => {
  const env = { ...process.env };
  const secret = "h".repeat(32);
  Object.assign(process.env, { HIRE_ENABLED: "1", HIRE_SECRET: secret });
  testing.hire = async () => { throw new Error("must not hire"); };
  try {
    for (const bad of ["null", "[]", '"job"']) {
      const res = await hirePOST(post(bad, { Authorization: `Bearer ${secret}`, "X-Forwarded-For": `10.9.9.${bad.length}` }));
      assert.equal(res.status, 400, bad);
    }
  } finally {
    process.env = env;
    testing.hire = undefined;
  }
});

test("request form: a null body is a 400, not a crash", async () => {
  const env = { ...process.env };
  process.env.GITHUB_TOKEN = "test-token-not-used";
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("no network in tests"); };
  try {
    const res = await requestPOST(post("null", { "X-Forwarded-For": "10.8.8.8" }));
    assert.equal(res.status, 400);
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
  }
});

import { isPublicHttpsUrl } from "../src/lib/adapters";

test("public address check: trailing dots and reserved ranges are refused", () => {
  for (const bad of [
    "https://localhost./", "https://metadata.google.internal./", "https://printer.local./x", "https://router.home.arpa/",
    "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://10.0.0.1/", "https://169.254.169.254/latest",
    "https://192.168.1.1/", "https://100.64.0.1/", "https://192.0.0.8/", "https://198.18.0.1/", "https://224.0.0.1/", "https://255.255.255.255/",
    "https://[::1]/", "http://example.com/", "https://user:pw@example.com/", "https://intranet/",
  ]) assert.equal(isPublicHttpsUrl(bad), false, bad);
  for (const good of ["https://example.com/", "https://api.example.com./mcp", "https://8.8.8.8/", "https://192.1.0.1/"]) assert.equal(isPublicHttpsUrl(good), true, good);
});
