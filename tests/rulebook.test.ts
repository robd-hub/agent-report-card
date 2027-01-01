import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { A_GATES_FROM, STEADY_A_FROM, DATE_AWARE_FROM, SCORING_RULES, scoringRules, PAIR_CLEAR_FAIL_FROM, PAIR_FIRST_FROM } from "../src/lib/grade";
import { HOLD_HIGH_FROM } from "../src/lib/gradeGuard";
import { STRETCH_FROM } from "../src/lib/taskKinds";
import { PRECHECK_FROM } from "../src/lib/precheck";
import { CURRENT_RULEBOOK, RULEBOOK, currentJudges, rulebookFor } from "../src/lib/rulebook";

test("rulebook versions are in date order with unique version numbers", () => {
  const dates = RULEBOOK.map((v) => v.from);
  assert.deepEqual([...dates].sort(), dates);
  assert.equal(new Set(RULEBOOK.map((v) => v.version)).size, RULEBOOK.length);
  for (const v of RULEBOOK) {
    assert.match(v.from, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(v.version, /^\d+\.\d+$/);
    assert.ok(v.changes.length > 0, `${v.version} lists its changes`);
  }
});

test("every dated grading rule in the code has a rulebook version starting that day", () => {
  const starts = new Set(RULEBOOK.map((v) => v.from));
  assert.ok(starts.has(A_GATES_FROM), "stricter A rules");
  assert.ok(starts.has(PAIR_FIRST_FROM), "cheap judges first");
  assert.ok(starts.has(PAIR_CLEAR_FAIL_FROM), "clear fails settled by the pair");
  assert.ok(starts.has(HOLD_HIGH_FROM), "very high scores reviewed like very low ones");
  assert.ok(starts.has(DATE_AWARE_FROM), "judges told today's date");
  assert.ok(starts.has(STRETCH_FROM), "tougher tests with hard cases");
  assert.ok(starts.has(PRECHECK_FROM), "code check before the judges");
  assert.ok(starts.has(STEADY_A_FROM), "an A needs steady answers");
});

test("rulebookFor picks the version in force on a run's date", () => {
  assert.equal(rulebookFor("2026-11-04T12:00:00Z").version, "1.0");
  assert.equal(rulebookFor("2026-12-01T23:59:59Z").version, "2.1");
  assert.equal(rulebookFor(A_GATES_FROM + "T00:00:00Z").version, "3.0");
  assert.equal(rulebookFor("2026-12-10T09:00:00Z").version, "3.0");
  // 3.2 and 3.3 both start on 11 Dec 2026; runs that day carry their own stamp, so the date alone gives the later one.
  assert.equal(rulebookFor("2026-12-11T09:00:00Z").version, "3.3");
  assert.equal(rulebookFor("2030-01-01").version, CURRENT_RULEBOOK.version);
  assert.equal(rulebookFor("2020-01-01").version, RULEBOOK[0].version);
});

test("no saved run is older than the first rulebook version", () => {
  const dir = path.join(process.cwd(), "data", "results");
  for (const f of fs.readdirSync(dir)) {
    for (const r of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).runs) {
      assert.ok(String(r.date).slice(0, 10) >= RULEBOOK[0].from, `${f} ${r.date}`);
    }
  }
});

test("currentJudges names the models and drops the pair when cheap judges first is off", () => {
  const on = currentJudges({ SERV_MODEL: "m-a", PAIR_MODEL_B: "m-b", TIEBREAK_MODEL: "m-c" });
  assert.deepEqual(on, { serv: "m-a", pair: "m-b", tiebreak: "m-c", reppo: true });
  assert.equal(currentJudges({ GRADE_PAIR_FIRST: "0" }).pair, null);
});

test("judges are told today's date from DATE_AWARE_FROM", () => {
  assert.equal(scoringRules(new Date("2026-12-21T12:00:00Z")), SCORING_RULES);
  const on = scoringRules(new Date("2027-01-05T12:00:00Z"));
  assert.ok(on.startsWith(SCORING_RULES));
  assert.match(on, /Today's date is 2027-01-05\./);
});
