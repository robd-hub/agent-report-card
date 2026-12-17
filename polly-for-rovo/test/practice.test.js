import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRACTICE_PROMPT } from "../src/lib/practice.js";

test("the practice agent's Rovo prompt and the in-app copy are the same", () => {
  assert.equal(readFileSync(new URL("../resources/prompts/practice.txt", import.meta.url), "utf8").trim(), PRACTICE_PROMPT.trim());
});
