import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { noteAsked, privateDir, putBackUnasked, takeQuestions, takeRedo } from "../src/lib/privateQuestions";
import type { AgentConfig } from "../src/lib/types";

const agent = (id: string, ...prompts: string[]) =>
  ({ id, name: id, description: "d", adapter: "mcp", endpoint: `https://${id}.example.com/mcp`, tasks: prompts.map((p, i) => ({ id: `t${i}`, prompt: p, criteria: "c" })) }) as AgentConfig;

function setup(agents: AgentConfig[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "private-"));
  const data = path.join(root, "data");
  const bank = path.join(root, "bank");
  const put = (f: string, x: unknown) => (fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }), fs.writeFileSync(path.join(root, f), JSON.stringify(x)));
  const get = (f: string) => (fs.existsSync(path.join(root, f)) ? JSON.parse(fs.readFileSync(path.join(root, f), "utf8")) : null);
  put("data/agents.json", agents);
  fs.mkdirSync(bank);
  return { root, data, bank, put, get };
}
const plan = (id: string) => ({ agentId: id, reason: "r", ask: ["t0"], rejudge: [], run: { date: "2026-12-29", tasks: [] } });

test("the bank is only read while hidden tasks are on", () => {
  assert.equal(privateDir({ TASK_BANK_DIR: os.tmpdir() }), null);
  assert.equal(privateDir({ HIDDEN_TASKS: "1" }), null);
  assert.equal(privateDir({ HIDDEN_TASKS: "1", TASK_BANK_DIR: os.tmpdir() }), os.tmpdir());
});

test("a waiting set is found by id or address, and taken once", () => {
  const { bank, put } = setup([]);
  put("bank/questions/a.json", agent("a", "new"));
  put("bank/questions/b.json", agent("b", "new b"));
  assert.equal(takeQuestions({ endpoint: "https://other.example.com/mcp" }, bank), null);
  assert.equal(takeQuestions({ endpoint: "https://a.example.com/mcp" }, bank)!.tasks[0].prompt, "new");
  assert.equal(takeQuestions({ id: "a" }, bank), null);
  assert.equal(takeQuestions({ id: "b" }, bank)!.id, "b");
  put("bank/questions/c.json", { ...agent("c"), tasks: [] });
  assert.throws(() => takeQuestions({ id: "c" }, bank), /malformed/);
});

test("nothing was asked: new questions go to the bank and the public entry is as before", () => {
  const { data, bank, put, get } = setup([agent("old", "asked long ago")]);
  const before = get("data/agents.json");
  put("data/agents.json", [agent("old", "secret 1"), agent("fresh", "secret 2")]);
  assert.deepEqual(putBackUnasked(data, bank, before, [], new Set()), ["fresh", "old"]);
  assert.deepEqual(get("data/agents.json"), before);
  assert.equal(takeQuestions({ id: "old" }, bank)!.tasks[0].prompt, "secret 1");
  assert.equal(takeQuestions({ endpoint: "https://fresh.example.com/mcp" }, bank)!.tasks[0].prompt, "secret 2");
});

test("questions that were asked stay public, and another agent's don't", () => {
  const { root, data, bank, put, get } = setup([]);
  const now = [agent("a", "asked"), agent("b", "not asked")];
  put("data/agents.json", now);
  const file = path.join(root, "asked.txt");
  noteAsked("a", file);
  assert.deepEqual(putBackUnasked(data, bank, [], [], new Set(fs.readFileSync(file, "utf8").split("\n").filter(Boolean))), ["b"]);
  assert.deepEqual(get("data/agents.json"), [now[0]]);
  assert.equal(get("bank/questions/a.json"), null);
});

test("a redo plan comes in with its new wording, and goes back whole when nothing was asked", () => {
  const { data, bank, put, get } = setup([agent("a", "first wording")]);
  const before = get("data/agents.json");
  const whole = { ...plan("a"), tasks: agent("a", "new wording").tasks };
  put("bank/redo/a.json", whole);
  assert.deepEqual(takeRedo(["a"], data, bank), { taken: ["a"], choose: [] });
  assert.equal(get("bank/redo/a.json"), null);
  assert.deepEqual(get("data/redo/a.json"), plan("a"));
  assert.equal(get("data/agents.json")[0].tasks[0].prompt, "new wording");
  assert.deepEqual(putBackUnasked(data, bank, before, [], new Set()), ["a"]);
  assert.deepEqual(get("bank/redo/a.json"), whole);
  assert.equal(get("bank/questions/a.json"), null);
  assert.equal(get("data/redo/a.json"), null);
  assert.deepEqual(get("data/agents.json"), before);
});

test("a redo that ran keeps its plan here, and several plans need naming", () => {
  const { data, bank, put, get } = setup([agent("a", "q"), agent("b", "q")]);
  const before = get("data/agents.json");
  put("bank/redo/a.json", plan("a"));
  put("bank/redo/b.json", plan("b"));
  assert.deepEqual(takeRedo([], data, bank), { taken: [], choose: ["a", "b"] });
  assert.ok(get("bank/redo/a.json"));
  takeRedo(["a"], data, bank);
  assert.deepEqual(putBackUnasked(data, bank, before, [], new Set(["a"])), []);
  assert.ok(get("data/redo/a.json"));
  assert.ok(get("bank/redo/b.json"));
});

test("every workflow that can write or take questions puts unasked ones back before saving in public", () => {
  for (const f of ["auto-grade.yml", "near-seller.yml", "redo.yml"]) {
    const y = fs.readFileSync(path.join(".github/workflows", f), "utf8");
    const back = y.indexOf("private-questions.ts put-back");
    const bank = y.search(/save-results\.sh" "[^\n]*" [^\n]*questions$/m);
    const pub = y.search(/save-results\.sh "[^"]*" data$/m);
    assert.ok(back > 0 && back < bank && bank < pub, f);
    // Once for the run itself and once for put-back.
    assert.equal(y.match(/ASKED_FILE: \$\{\{ runner\.temp \}\}\/asked\.txt/g)?.length, 2, f);
  }
});
