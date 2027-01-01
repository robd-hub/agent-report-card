import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { peekFault } from "../src/lib/ownFault";

test("a Peek that SERV refused for lack of credit is our fault, not the server's", () => {
  assert.equal(peekFault([{ score: null, summary: "We couldn't write a task for it: SERV Reasoning returned 402: Insufficient credits" }]), "out-of-credit");
  assert.equal(peekFault([{ score: null, summary: "The tool call didn't finish: SERV Reasoning returned 402: x" }]), "out-of-credit");
});

test("a judge that SERV refused for lack of credit is caught in its bracketed wording too", () => {
  const judgeFailed = "The judge couldn't score this one (SERV Reasoning returned 402: Insufficient credits).";
  assert.equal(peekFault([{ score: 80, summary: "Fine." }, { score: null, summary: judgeFailed }]), "out-of-credit");
  assert.equal(peekFault([{ score: null, summary: "The judge couldn't score this one (SERV Reasoning returned 500: busy)." }]), "backend");
  assert.equal(peekFault([{ score: null, summary: "It said (The server returned 402 Payment Required)." }]), null);
});

test("a server's own failure, or a scored task that mentions a 402, is not", () => {
  assert.equal(peekFault([{ score: null, summary: "The tool call didn't finish: The server returned 402" }]), null);
  assert.equal(peekFault([{ score: 20, summary: "It said: SERV Reasoning returned 402: x" }]), null);
  assert.equal(peekFault([]), null);
});

test("the daily Peek runs unless it is switched off, and a missing variable doesn't switch it off", () => {
  const lines = readFileSync(".github/workflows/peek-daily.yml", "utf8").split("\n").filter((l) => !l.trim().startsWith("#"));
  assert.ok(lines.some((l) => l.includes('- cron: "40 3 * * *"')));
  assert.ok(lines.some((l) => l.includes("if: vars.PEEK_DAILY_OFF != '1'")));
  assert.ok(!lines.some((l) => l.includes("!= '0'")));
});

test("the daily Peek stops at 40 servers unless the variable says otherwise", () => {
  const yml = readFileSync(".github/workflows/peek-daily.yml", "utf8");
  assert.ok(yml.includes("MAX: ${{ vars.PEEK_DAILY_MAX || 40 }}"));
});
