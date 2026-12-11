import { test } from "node:test";
import assert from "node:assert/strict";
import { loadAgents, ratedAgents } from "../src/lib/data";
import { badgeCardSvg, badgePillSvg, badgeSvg } from "../src/lib/badge";

test("withdrawn agents leave the rated list but keep their record", () => {
  const all = loadAgents();
  const rated = ratedAgents();
  const withdrawn = all.filter((a) => a.withdrawn);
  assert.equal(rated.length + withdrawn.length, all.length);
  for (const a of rated) assert.equal(a.withdrawn, undefined);
  for (const a of withdrawn) {
    assert.match(a.withdrawn!.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(a.withdrawn!.reason.length > 10, `${a.id} says why`);
  }
});

test("the old OpenServ marketplace agents are withdrawn, and no other kind", () => {
  for (const a of loadAgents()) assert.equal(!!a.withdrawn, a.adapter === "openserv-marketplace", a.id);
});

test("a withdrawn badge never shows the old letter", () => {
  assert.match(badgeSvg(null, undefined, true), /Withdrawn/);
  assert.match(badgePillSvg(null, "dark", undefined, true), /withdrawn/);
  assert.match(badgeCardSvg(null, "light", undefined, true), /Rating withdrawn/);
});
