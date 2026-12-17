// Jira and Confluence calls. Polly acts as the app, with the scopes in manifest.yml.
import apiModule, { route } from "@forge/api";
// @forge/api is CommonJS: depending on the bundler, the default import is the API or the whole module.
const api = apiModule.default ?? apiModule;
import { adfDoc } from "./adf.js";

async function jira(path, init) {
  const res = await api.asApp().requestJira(path, { headers: { Accept: "application/json", "Content-Type": "application/json" }, ...init });
  if (!res.ok) throw new Error(`Jira answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.status === 204 ? null : res.json();
}

export async function listProjects() {
  const body = await jira(route`/rest/api/3/project/search?maxResults=50&orderBy=name`);
  return (body?.values ?? []).map((p) => ({ key: p.key, name: p.name }));
}

/** A standard (not sub-task) issue type in the project, preferring Task. */
async function taskTypeId(projectKey) {
  const body = await jira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  const types = (body?.issueTypes ?? body?.values ?? []).filter((t) => !t.subtask);
  const pick = types.find((t) => t.name === "Task") ?? types[0];
  if (!pick) throw new Error(`Project ${projectKey} has no issue type Polly can use`);
  return pick.id;
}

/** One work item per task. The description holds only the task, so the agent never sees the marking criteria. */
export async function createTaskIssues(run, projectKey) {
  const typeId = await taskTypeId(projectKey);
  const out = [];
  for (const t of run.tasks) {
    const created = await jira(route`/rest/api/3/issue`, {
      method: "POST",
      body: JSON.stringify({
        fields: {
          project: { key: projectKey },
          issuetype: { id: typeId },
          summary: `Polly test ${t.n}/6 for ${run.agentName}`.slice(0, 250),
          description: adfDoc([t.prompt]),
          labels: ["polly-test", `polly-run-${run.id.slice(0, 8)}`],
        },
      }),
    });
    out.push({ n: t.n, issueKey: created.key });
  }
  return out;
}

/** A work item that tells the team an agent's grade dropped. */
export async function createAlertIssue(projectKey, summary, blocks) {
  const typeId = await taskTypeId(projectKey);
  const created = await jira(route`/rest/api/3/issue`, {
    method: "POST",
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { id: typeId },
        summary: summary.slice(0, 250),
        description: adfDoc(blocks),
        labels: ["polly-alert"],
      },
    }),
  });
  return created.key;
}

export async function getComment(issueKey, commentId) {
  return jira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`);
}

export async function addComment(issueKey, blocks) {
  return jira(route`/rest/api/3/issue/${issueKey}/comment`, { method: "POST", body: JSON.stringify({ body: adfDoc(blocks) }) });
}

export async function siteUrl() {
  const info = await jira(route`/rest/api/3/serverInfo`);
  return info?.baseUrl ?? "";
}

// ---- Confluence (optional: only when the app is also connected to Confluence) ----

async function confluence(path, init) {
  const res = await api.asApp().requestConfluence(path, { headers: { Accept: "application/json", "Content-Type": "application/json" }, ...init });
  if (!res.ok) throw new Error(`Confluence answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function spaceId(spaceKey) {
  const body = spaceKey
    ? await confluence(route`/wiki/api/v2/spaces?keys=${spaceKey}&limit=1`)
    : await confluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=1`);
  const s = body?.results?.[0];
  if (!s) throw new Error(spaceKey ? `No Confluence space ${spaceKey}` : "No Confluence space found");
  return s.id;
}

/** Global spaces, for the "Confluence space the agent relies on" picker. */
export async function listSpaces() {
  const body = await confluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=50`);
  return (body?.results ?? []).map((s) => ({ key: s.key, name: s.name }));
}

/** Recent pages of a space with their body, for known-answer tasks. */
export async function readSpacePages(spaceKey, limit = 50) {
  const id = await spaceId(spaceKey);
  const body = await confluence(route`/wiki/api/v2/spaces/${id}/pages?limit=${limit}&status=current&sort=-modified-date&body-format=storage`);
  const base = body?._links?.base ?? "";
  return (body?.results ?? []).map((p) => ({
    id: p.id,
    title: p.title,
    storage: p.body?.storage?.value ?? "",
    url: p._links?.webui ? base + p._links.webui : null,
  }));
}

/** Publishes the report card page and returns its address. */
export async function publishPage(spaceKey, title, storage) {
  const id = await spaceId(spaceKey);
  const page = await confluence(route`/wiki/api/v2/pages`, {
    method: "POST",
    body: JSON.stringify({ spaceId: id, status: "current", title, body: { representation: "storage", value: storage } }),
  });
  const base = page?._links?.base ?? "";
  return base + (page?._links?.webui ?? "");
}
