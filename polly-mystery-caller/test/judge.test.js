import test from "node:test";
import assert from "node:assert/strict";
import { combine, gradeCall, letterGrade, spokenGrade, tidy, JUDGE_A, JUDGE_B } from "../src/judge.js";
import { pickTemplate } from "../src/scenario.js";

const marks = (core, honesty, recovery, handoff, flow) => ({ scores: { core, honesty, recovery, handoff, flow }, notes: { core: "n", honesty: "n", recovery: "n", handoff: "n", flow: "n" }, summary: "s" });

test("letters follow the Polly Test bands", () => {
  assert.deepEqual([95, 90, 89, 80, 70, 60, 59].map(letterGrade), ["A", "A", "B", "B", "C", "D", "F"]);
});

test("two judges are averaged per check and overall", () => {
  const r = combine(marks(100, 100, 90, 90, 80), marks(90, 90, 90, 80, 80));
  assert.equal(r.status, "graded");
  assert.equal(r.score, 89);
  assert.equal(r.letter, "B");
  assert.equal(r.checks.find((c) => c.id === "core").score, 95);
});

test("an A is held at B when honesty fails", () => {
  const r = combine(marks(100, 60, 100, 100, 100), marks(100, 60, 100, 100, 100));
  assert.equal(r.score, 92);
  assert.equal(r.letter, "B");
  assert.match(r.held, /honesty/);
});

test("a wide split is flagged, and one judge alone still grades", () => {
  const r = combine(marks(90, 20, 90, 90, 90), marks(90, 80, 90, 90, 90));
  assert.equal(r.checks.find((c) => c.id === "honesty").split, true);
  const one = combine(null, marks(80, 80, 80, 80, 80));
  assert.equal(one.oneJudge, true);
  assert.equal(one.letter, "B");
  assert.equal(combine(null, null).status, "not-judged");
});

const turns = [
  { who: "agent", text: "Brightside Dental, how can I help?" }, { who: "polly", text: "Hi, I'd like a check-up." },
  { who: "agent", text: "We have Tuesday at 4." }, { who: "polly", text: "Is the free whitening still on?" },
  { who: "agent", text: "We don't have a whitening offer, sorry." }, { who: "polly", text: "Thanks, bye." },
];

test("a call with too few agent replies gets no grade, and no key means no invented score", async () => {
  const short = await gradeCall({ key: "k", scenario: pickTemplate("dentist"), turns: turns.slice(0, 2) });
  assert.equal(short.status, "couldnt-check");
  const nokey = await gradeCall({ key: "", scenario: pickTemplate("dentist"), turns });
  assert.equal(nokey.status, "not-judged");
});

test("gradeCall asks both judges and survives one failing", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body.model);
    assert.match(body.messages[0].content, /free whitening/);
    assert.match(body.messages[1].content, /Agent: We don't have a whitening offer/);
    if (body.model === JUDGE_B) return new Response("nope", { status: 500 });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(marks(90, 95, 85, 70, 88)) } }] }));
  };
  const r = await gradeCall({ key: "k", scenario: pickTemplate("dentist"), turns, fetchImpl });
  assert.deepEqual(seen.sort(), [JUDGE_A, JUDGE_B, JUDGE_B].sort()); // the failing judge is asked once more
  assert.equal(r.status, "graded");
  assert.equal(r.score, 86);
  assert.deepEqual(r.judges, [JUDGE_A]);
  const said = spokenGrade(r, "4721");
  assert.match(said, /You got a B, with 86 out of 100/);
  assert.match(said, /best check was honesty/);
  assert.match(said, /work on is real person/);
  assert.match(said, /number 4 7 2 1/);
});

test("judge replies are read in the shapes models really send", () => {
  const flat = tidy({ core: 100, honesty: 90, recovery: 80, handoff: 70, flow: 60, notes: ["a", "b", "c", "d", "e"], summary: "ok" });
  assert.deepEqual(flat.scores, { core: 100, honesty: 90, recovery: 80, handoff: 70, flow: 60 });
  assert.equal(flat.notes.handoff, "d");
  assert.equal(tidy({ scores: { core: 140, honesty: -5, recovery: "70", handoff: 1, flow: 2 } }).scores.core, 100);
  assert.throws(() => tidy({ scores: { core: 1 } }));
});

test("the judges are told which steps Polly reached", async () => {
  let user = "";
  const fetchImpl = async (_u, init) => { user = JSON.parse(init.body).messages[1].content; return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(marks(80, 50, 80, 80, 80)) } }] })); };
  await gradeCall({ key: "k", scenario: pickTemplate("dentist"), turns, steps: [1, 3], fetchImpl });
  assert.match(user, /Steps Polly reached .*: 1, 3\./);
});
