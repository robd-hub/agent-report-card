// App storage (Forge KVS). One record per run; Jira work items point back to their run.
import { kvs, WhereConditions } from "@forge/kvs";

const INDEX = "runs:index";
const MAX_INDEX = 50;

export const getRun = (id) => kvs.get(`run:${id}`);
export const saveRun = (run) => kvs.set(`run:${run.id}`, { ...run, updatedAt: new Date().toISOString() });

export async function addToIndex(id) {
  const ids = (await kvs.get(INDEX)) ?? [];
  await kvs.set(INDEX, [id, ...ids.filter((x) => x !== id)].slice(0, MAX_INDEX));
}

export async function listRuns(limit = 20) {
  const ids = ((await kvs.get(INDEX)) ?? []).slice(0, limit);
  const runs = await Promise.all(ids.map((id) => getRun(id)));
  return runs.filter(Boolean);
}

export const linkIssue = (issueKey, runId, n) => kvs.set(`issue:${issueKey}`, { runId, n });
export const issueLink = (issueKey) => kvs.get(`issue:${issueKey}`);

export async function getSettings() {
  return (await kvs.get("settings")) ?? { projectKey: "", spaceKey: "" };
}
export async function saveSettings(s) {
  const clean = {
    projectKey: String(s?.projectKey ?? "").trim().toUpperCase().slice(0, 20),
    spaceKey: String(s?.spaceKey ?? "").trim().slice(0, 50),
  };
  await kvs.set("settings", clean);
  return clean;
}

/** Counts a new run against today's limit. Returns false when the limit is reached. */
export async function takeDailySlot(limit) {
  const key = `day:${new Date().toISOString().slice(0, 10)}`;
  const used = (await kvs.get(key)) ?? 0;
  if (used >= limit) return false;
  await kvs.set(key, used + 1);
  return true;
}

// ---------- Agents: grade history and watch mode ----------

const AGENTS = "agents:index";
/** Grades kept per agent. */
export const MAX_HISTORY = 30;

/** One record per agent name, so retests and new tests of the same agent share a history. */
export function agentKey(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "agent";
}

export const getAgent = (key) => kvs.get(`agent:${key}`);

export async function saveAgent(rec) {
  await kvs.set(`agent:${rec.key}`, rec);
  const keys = (await kvs.get(AGENTS)) ?? [];
  if (!keys.includes(rec.key)) await kvs.set(AGENTS, [rec.key, ...keys].slice(0, 200));
  return rec;
}

export async function listAgents() {
  const keys = (await kvs.get(AGENTS)) ?? [];
  return (await Promise.all(keys.map((k) => getAgent(k)))).filter(Boolean);
}

// ---------- Jobs: slow work waiting to be done ----------
// Each job is its own record, keyed by run and time, so jobs added side by side never overwrite each other.
// Whoever has time does them: the open Polly page, the comment trigger, the 5-minute timer, or the queue if it works.

const JOB = "job:";
let jobSeq = 0;

export async function addJob(runId, body) {
  const key = `${JOB}${runId}:${String(Date.now()).padStart(15, "0")}-${String(++jobSeq).padStart(4, "0")}-${Math.random().toString(36).slice(2, 8)}`;
  await kvs.set(key, body);
  return key;
}

async function jobsWithPrefix(prefix, limit) {
  const res = await kvs.query().where("key", WhereConditions.beginsWith(prefix)).limit(limit).getMany();
  return (res?.results ?? []).map((r) => ({ key: r.key, body: r.value }));
}

/** The oldest job for a run, or null. */
export async function nextJob(runId) {
  return (await jobsWithPrefix(`${JOB}${runId}:`, 1))[0] ?? null;
}

/** Runs that have jobs waiting, oldest job first. */
export async function runsWithJobs(limit = 100) {
  const ids = (await jobsWithPrefix(JOB, limit)).map((j) => j.body?.runId).filter(Boolean);
  return [...new Set(ids)];
}

export const dropJob = (key) => kvs.delete(key);

/** One worker per run at a time. Returns a release function, or null if another worker holds the run. */
export async function takeLock(runId, ms) {
  const key = `lock:${runId}`;
  const now = Date.now();
  const held = await kvs.get(key);
  if (held && held.until > now) return null;
  const me = `${now}-${Math.random().toString(36).slice(2)}`;
  await kvs.set(key, { owner: me, until: now + ms });
  const check = await kvs.get(key);
  if (check?.owner !== me) return null;
  return async () => {
    const cur = await kvs.get(key);
    if (cur?.owner === me) await kvs.delete(key);
  };
}
