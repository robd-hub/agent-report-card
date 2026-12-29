import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = ".github/workflows";
const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".yml"));
const read = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8");

test("no grade request waiting its turn can be dropped", () => {
  const sharing = files.filter((f) => /^ {2}group: auto-grade$/m.test(read(f)));
  assert.ok(sharing.length >= 6);
  for (const f of sharing) {
    assert.match(read(f), /^ {2}queue: max$/m, `${f} must keep every waiting run`);
    // GitHub refuses queue: max together with cancel-in-progress: true.
    assert.match(read(f), /^ {2}cancel-in-progress: false$/m, f);
    assert.doesNotMatch(read(f), /git push/, `${f} must save with scripts/save-results.sh`);
  }
});

const SCRIPT = path.resolve("scripts/save-results.sh");
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function repos() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "save-"));
  const origin = path.join(root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const clone = (name: string) => {
    execFileSync("git", ["clone", "-q", origin, path.join(root, name)], { stdio: "ignore" });
    const dir = path.join(root, name);
    git(dir, "config", "user.name", "t");
    git(dir, "config", "user.email", "t@example.com");
    return dir;
  };
  const a = clone("a");
  git(a, "checkout", "-q", "-B", "main");
  fs.mkdirSync(path.join(a, "data"));
  fs.writeFileSync(path.join(a, "data/x.json"), "1\n");
  git(a, "add", ".");
  git(a, "commit", "-qm", "start");
  git(a, "push", "-q", "origin", "main");
  return { root, origin, a, b: clone("b") };
}
const save = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync("bash", [SCRIPT, ...args], { cwd, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: path.join(cwd, "..", "out"), GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "1", SAVE_TRIES: "2", SAVE_PAUSE: "0", ...env } });

test("results are saved even when another run pushed first, and nothing to save is fine", () => {
  const { root, origin, a, b } = repos();
  fs.writeFileSync(path.join(b, "data/other.json"), "2\n");
  assert.equal(save(b, ["Other run", "data"]).status, 0);
  fs.writeFileSync(path.join(a, "data/mine.json"), "3\n");
  const r = save(a, ["My run", "data", "not-there.json"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(git(origin, "show", "main:data/mine.json"), "3");
  assert.equal(git(origin, "show", "main:data/other.json"), "2");
  assert.match(fs.readFileSync(path.join(root, "out"), "utf8"), /pushed=true/);
  assert.match(save(a, ["Again", "data"]).stdout, /Nothing to save/);
  fs.rmSync(root, { recursive: true });
});

test("results main won't take are kept on a branch, and the step fails", () => {
  const { root, origin, a, b } = repos();
  fs.writeFileSync(path.join(b, "data/x.json"), "theirs\n");
  save(b, ["Theirs", "data"]);
  fs.writeFileSync(path.join(a, "data/x.json"), "ours\n");
  const r = save(a, ["Ours", "data"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /::error::.*rescued-results-7-1/);
  assert.equal(git(origin, "show", "main:data/x.json"), "theirs");
  assert.equal(git(origin, "show", "rescued-results-7-1:data/x.json"), "ours");
  fs.rmSync(root, { recursive: true });
});

test("a redo saves to its own branch, never main", () => {
  const { root, origin, a } = repos();
  fs.writeFileSync(path.join(a, "data/x.json"), "redone\n");
  assert.equal(save(a, ["Redo", "data"], { SAVE_TO: "redo-results-7" }).status, 0);
  assert.equal(git(origin, "show", "main:data/x.json"), "1");
  assert.equal(git(origin, "show", "redo-results-7:data/x.json"), "redone");
  fs.rmSync(root, { recursive: true });
});
