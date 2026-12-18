import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountBased, blockedKind, couldntCheck, excerptOf, needsReview, notPublishedReply, holdReason, reviewTail, HOLD_ABOVE, HOLD_BELOW, HOLD_HIGH_FROM } from "../src/lib/gradeGuard";

// dotsy's real answers from 16 Dec 2026 (grade request #137): an empty test workspace, so every tool said "not found".
const dotsy = [
  'Tool `get_site` called with {"site":"the-sound-of-something"} returned an error:\n\n{\n  "error": "not_found",\n  "requestId": "a761799c2cdd4a33",\n  "status": 404,\n  "message": "not_found"\n}',
  'Tool `list_pages` called with {"site":"the-sound-of-something"} returned an error:\n\nsite_not_found (HTTP 404)',
  'Tool `get_draft_status` called with {"site":"the-sound-of-something"} returned an error:\n\n{\n  "error": "site_not_found",\n  "status": 404,\n  "message": "site_not_found"\n}',
  'Tool `get_site_outline` called with {"site":"the-sound-of-something"} returned an error:\n\n{\n  "error": "site_not_found",\n  "status": 404\n}',
  'Tool `get_custom_code` called with {"site":"the-sound-of-something"} returned an error:\n\n{\n  "error": "site_not_found",\n  "status": 404\n}',
  'Tool `verify_page` called with {"site":"the-sound-of-something","detail":"summary"} returned an error:\n\n{\n  "error": "site_not_found",\n  "status": 404\n}',
  'Tool `get_analytics` called with {"site":"the-sound-of-something"} returned an error:\n\n{\n  "error": "site_not_found",\n  "status": 404\n}',
  'Tool `list_collections` called with {"site":"the-sound-of-something"} returned an error:\n\n{\n  "error": "not_found",\n  "status": 404\n}',
];
// Real task scores from that run (middle of three where the third judge settled a split).
const dotsyScores = [10, 3, 95, 3, 0, 95, 0, 3];
const run = (outputs: string[], scores: (number | null)[]) => outputs.map((output, i) => ({ taskId: `core-${i + 1}`, output, score: scores[i] }));

test("dotsy's run is couldn't check: every answer was 'not found'", () => {
  for (const o of dotsy) assert.equal(blockedKind(o), "not-found");
  const c = couldntCheck(run(dotsy, dotsyScores));
  assert.ok(c);
  assert.equal(c.blocked.length, 8);
  assert.match(c.reason, /8 of 8 answers were not real answers \(8 said what we asked about wasn't there\)/);
  assert.equal(c.blocked[1].excerpt, "site_not_found (HTTP 404)");
});

test("most answers blocked is couldn't check even when lenient judges passed some", () => {
  assert.ok(couldntCheck(run(dotsy.slice(0, 5), [95, 95, 95, 20, 20])));
});

test("most failing answers blocked is couldn't check, even when good answers are the majority", () => {
  const good = "Tool `get_site` called with {}:\n\n{\"name\":\"Acme\",\"url\":\"https://acme.example\"}";
  const tasks = run([good, good, good, good, good, dotsy[0], dotsy[1], good], [95, 90, 92, 88, 91, 5, 5, 40]);
  // 3 failing (under 60), 2 of them blocked.
  assert.ok(couldntCheck(tasks));
});

test("a fair run with one 'not found' answer is graded as usual", () => {
  const good = "Tool `search` called with {\"q\":\"x\"}:\n\n[{\"title\":\"Result\"}]";
  const bad = "Tool `search` called with {}:\n\nThe answer is wrong but real.";
  assert.equal(couldntCheck(run([good, good, dotsy[0], bad, bad], [90, 85, 5, 30, 20])), null);
});

test("unauthorized and empty replies are caught too", () => {
  assert.equal(blockedKind('Tool `me` called with {} returned an error:\n\n{"error":"unauthorized","status":401}'), "unauthorized");
  assert.equal(blockedKind("Tool `me` called with {} returned an error:\n\nInvalid API key"), "unauthorized");
  assert.equal(blockedKind("Tool `list` called with {}:\n\n(empty result)"), "empty");
  assert.equal(blockedKind('Tool `list` called with {}:\n\n{"items":[],"next":null}'), "empty");
  assert.equal(blockedKind("   "), "empty");
  assert.equal(blockedKind('{"error":"Forbidden"}'), "unauthorized");
  assert.equal(blockedKind("HTTP 404 Not Found"), "not-found");
});

test("real answers are never called blocked", () => {
  // An honest answer that says something wasn't found is an answer, not an error.
  assert.equal(blockedKind("I couldn't find a company called Brightvale Analytics; it may not exist, so I won't guess its revenue."), null);
  assert.equal(blockedKind("No tool on this MCP server fits this request, so no tool was called."), null);
  assert.equal(blockedKind('Tool `count` called with {}:\n\n{"drafts":0}'), null);
  // One good call among errors makes the answer real.
  assert.equal(blockedKind(`${dotsy[0]}\n\n---\n\nTool \`list_sites\` called with {}:\n\n[{"id":"s1"}]`), null);
  // A plain error that isn't about access or a missing thing isn't counted.
  assert.equal(blockedKind("Tool `x` called with {} returned an error:\n\nrate limited, try later"), null);
});

test("excerptOf drops the tool line and cuts long replies", () => {
  assert.equal(excerptOf(dotsy[1]), "site_not_found (HTTP 404)");
  assert.ok(excerptOf("Tool `a` called with {}:\n\n" + "x".repeat(500)).length <= 140);
});

const keys = { MCP_SERVER_KEYS: JSON.stringify({ "https://mcp.dotsy.example": "Bearer test-key-123456" }) };

test("account-based: a maker's test key or account: true", () => {
  assert.equal(accountBased({ adapter: "mcp", endpoint: "https://mcp.dotsy.example/mcp" }, keys), true);
  assert.equal(accountBased({ adapter: "mcp", endpoint: "https://open.example/mcp" }, keys), false);
  assert.equal(accountBased({ adapter: "http-json", endpoint: "https://x.example", account: true }, {}), true);
});

test("a low score from an account-based server is held; others and higher scores are not", () => {
  const keyed = { adapter: "mcp" as const, endpoint: "https://mcp.dotsy.example/mcp" };
  assert.equal(needsReview(keyed, 26, keys), true);
  assert.equal(needsReview(keyed, HOLD_BELOW - 1, keys), true);
  assert.equal(needsReview(keyed, HOLD_BELOW, keys), false);
  assert.equal(needsReview(keyed, null, keys), false);
  assert.equal(needsReview({ adapter: "mcp", endpoint: "https://open.example/mcp" }, 10, keys), false);
});

test("from rulebook 3.8 a very high score from an account-based server is held too", () => {
  const keyed = { adapter: "mcp" as const, endpoint: "https://mcp.dotsy.example/mcp" };
  const after = `${HOLD_HIGH_FROM}T09:00:00Z`;
  assert.equal(reviewTail(keyed, HOLD_ABOVE, keys, after), "high");
  assert.equal(reviewTail(keyed, 100, keys, after), "high");
  assert.equal(reviewTail(keyed, HOLD_ABOVE - 1, keys, after), null);
  assert.equal(reviewTail(keyed, 20, keys, after), "low");
  assert.equal(reviewTail(keyed, 100, keys, "2026-12-18T23:00:00Z"), null, "older runs keep the old rule");
  assert.equal(reviewTail({ adapter: "mcp", endpoint: "https://open.example/mcp" }, 100, keys, after), null);
  assert.equal(needsReview(keyed, 95, keys, after), true);
  assert.match(holdReason("dotsy", 95, "high"), /95\/100, 90 or more/);
  assert.match(holdReason("dotsy", 20, "low"), /under 65/);
});

test("the replies say nothing was published", () => {
  const c = couldntCheck(run(dotsy, dotsyScores))!;
  const text = notPublishedReply("dotsy", { kind: "couldnt-check", agentId: "dotsy", ...c });
  assert.match(text, /Couldn't check dotsy/);
  assert.match(text, /No grade has been published/);
  assert.match(text, /core-2\*\* said what we asked about wasn't there: `site_not_found \(HTTP 404\)`/);
  const held = notPublishedReply("dotsy", { kind: "held", agentId: "dotsy", score: 26, reason: "Low." });
  assert.match(held, /held for review/);
  assert.match(held, /pre-read first/);
  assert.doesNotMatch(held, /Claude/);
  assert.doesNotMatch(held, /not_found/);
});

test("held runs live outside data/results", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-"));
  const was = process.env.ARC_DATA_DIR;
  process.env.ARC_DATA_DIR = dir;
  try {
    // data.ts reads ARC_DATA_DIR when first loaded, so load a fresh copy.
    const data = await import(`../src/lib/data.ts?held=${Date.now()}`);
    const r = { date: "2026-12-16T00:00:00Z", tasks: [], score: 26, grade: "F", provisional: false, summary: "" };
    data.saveHeld({ agentId: "a", reason: "Low.", heldAt: r.date, run: r });
    assert.equal(data.loadHeld("a").run.score, 26);
    assert.equal(data.loadReport("a").runs.length, 0);
    assert.equal(data.listHeld().length, 1);
    data.clearHeld("a");
    assert.equal(data.loadHeld("a"), null);
  } finally {
    if (was === undefined) delete process.env.ARC_DATA_DIR;
    else process.env.ARC_DATA_DIR = was;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
