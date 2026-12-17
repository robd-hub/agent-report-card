// App storage (Forge KVS). One record per run; Jira work items point back to their run.
import { kvs } from "@forge/kvs";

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
