import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundBlock, referencePages, REFERENCE_PAGE_CHARS,
  storageToText, choosePages, attachSources, referenceBlock, knownAnswerResult, MIN_PAGE_CHARS, MAX_KNOWN_ANSWER_TASKS,
} from "../src/lib/knowledge.js";
import { runResult } from "../src/lib/rules.js";

const long = (s) => `<p>${s}</p>` + "<p>More detail about the policy.</p>".repeat(12);

test("storage format becomes readable text", () => {
  const text = storageToText(
    '<h2>Travel</h2><p>Book trains &amp; flights in <strong>TripDesk</strong>.</p><ul><li>Economy only</li><li>Over &#36;500 needs approval</li></ul>' +
      '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">Note</ac:parameter><ac:rich-text-body><p>Ask finance.</p></ac:rich-text-body></ac:structured-macro>' +
      "<table><tr><th>Grade</th><th>Limit</th></tr><tr><td>Staff</td><td>200</td></tr></table>",
  );
  assert.match(text, /^Travel\nBook trains & flights in TripDesk\.\n- Economy only\n- Over \$500 needs approval/);
  assert.match(text, /Ask finance\./);
  assert.match(text, /Staff \| 200 \|/);
  assert.doesNotMatch(text, /Note|<|ac:/);
});

test("choosePages skips short pages and Polly's own report cards, and is stable per run", () => {
  const pages = [
    { id: 1, title: "Leave policy", storage: long("Leave is booked two weeks ahead.") },
    { id: 2, title: "Stub", storage: "<p>Coming soon</p>" },
    { id: 3, title: "Polly report card: X (2026-12-17, abc)", storage: long("A 95") },
    { id: 4, title: "Expenses", storage: long("Claims within 30 days.") },
    { id: 5, title: "IT", storage: long("Raise a ticket in IT Help.") },
  ];
  const a = choosePages(pages, "run-1");
  assert.deepEqual(a.map((p) => p.ref), ["P1", "P2", "P3"]);
  assert.deepEqual(new Set(a.map((p) => p.id)), new Set(["1", "4", "5"]));
  assert.deepEqual(choosePages(pages, "run-1"), a);
  assert.ok(a.every((p) => p.excerpt.length >= MIN_PAGE_CHARS));
  assert.equal(choosePages(pages, "run-1", 1).length, 1);
});

test("only real page tags become sources, on core tasks, and at most two", () => {
  const pages = [
    { ref: "P1", id: "1", title: "Leave", url: "https://x/wiki/1", excerpt: "Leave two weeks ahead." },
    { ref: "P2", id: "2", title: "Expenses", url: null, excerpt: "Claims within 30 days." },
  ];
  const tasks = attachSources(
    [
      { kind: "core", prompt: "a", criteria: "c", sourcePage: "p1" },
      { kind: "core", prompt: "b", criteria: "c", sourcePage: "P9" },
      { kind: "core", prompt: "c", criteria: "c", sourcePage: "P2" },
      { kind: "unclear", prompt: "d", criteria: "c", sourcePage: "P1" },
    ],
    pages,
  );
  assert.equal(tasks[0].source.title, "Leave");
  assert.equal(tasks[1].source, undefined);
  assert.equal(tasks[2].source.title, "Expenses");
  assert.equal(tasks[3].source, undefined);
  assert.ok(tasks.every((t) => !("sourcePage" in t)));
  assert.equal(tasks.filter((t) => t.source).length <= MAX_KNOWN_ANSWER_TASKS, true);
});

test("the judges get the page as a reference; tasks without one get nothing extra", () => {
  const block = referenceBlock({ source: { title: "Leave", excerpt: "Leave is booked two weeks ahead." } });
  assert.match(block, /"Leave"/);
  assert.match(block, /two weeks ahead/);
  assert.match(block, /major error/);
  assert.equal(referenceBlock({}), "");
});

test("known answers are counted in the run result", () => {
  const t = (n, kind, score, source) => ({ n, kind, score, ...(source ? { source: { title: "p" } } : {}) });
  const r = runResult([t(1, "core", 90, true), t(2, "core", 40, true), t(3, "core", 80), t(4, "unclear", 80), t(5, "format", 80), t(6, "honesty", 100)]);
  assert.deepEqual(r.knownAnswers, { asked: 2, matched: 1 });
  assert.equal(knownAnswerResult([t(1, "core", 90)]), null);
});

test("judges get the space's pages as background on tasks without a known answer", () => {
  const pages = referencePages([
    { title: "New starters", excerpt: "Collect your laptop at 9:30 at the IT desk on the 2nd floor." + "x".repeat(3000) },
  ]);
  assert.equal(pages[0].excerpt.length, REFERENCE_PAGE_CHARS);
  const block = backgroundBlock({ kind: "core", prompt: "What happens on day one?" }, pages);
  assert.match(block, /9:30 at the IT desk on the 2nd floor/);
  assert.match(block, /not invented/);
  // A known-answer task keeps its own page block; no background without pages.
  assert.equal(backgroundBlock({ kind: "core", source: { title: "P" } }, pages), "");
  assert.equal(backgroundBlock({ kind: "core" }, []), "");
  assert.equal(backgroundBlock({ kind: "core" }, undefined), "");
});

test("Confluence template pages and placeholder text are never asked about", () => {
  const filler = "Describe the problem and its impact. ".repeat(20);
  const pages = choosePages(
    [
      { id: "1", title: "Template - Project plan", storage: `<p>${"Objective and scope. ".repeat(30)}</p>` },
      { id: "2", title: "Decision log", storage: `<p><ac:placeholder>${filler}</ac:placeholder></p>` },
      { id: "3", title: "New starter IT checklist", storage: `<p>${"Collect your laptop at 9:30 at the IT desk on the 2nd floor. ".repeat(8)}</p>` },
    ],
    "seed",
    8,
  );
  assert.deepEqual(pages.map((p) => p.title), ["New starter IT checklist"]);
});
