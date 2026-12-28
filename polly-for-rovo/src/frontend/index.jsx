import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Badge, Box, Button, DynamicTable, Heading, Inline, Label, Link, Lozenge, SectionMessage, Select, Spinner, Stack,
  Strong, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, List, ListItem,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const LETTER_APPEARANCE = { A: "success", B: "success", C: "moved", D: "moved", F: "removed" };
const STATUS_APPEARANCE = { preparing: "inprogress", "making work items": "inprogress", waiting: "default", grading: "inprogress", publishing: "inprogress", graded: "success", failed: "removed" };

function Grade({ result }) {
  if (!result) return <Lozenge>Not graded yet</Lozenge>;
  return (
    <Lozenge appearance={LETTER_APPEARANCE[result.letter] ?? "default"} isBold>
      {`${result.letter} · ${result.score}`}
    </Lozenge>
  );
}

const TREND = { up: "▲ up", down: "▼ down", same: "= same" };

function History({ agent }) {
  if (!agent?.history?.length) return null;
  return (
    <Text>
      <Strong>Grade history: </Strong>
      {agent.history.map((h) => `${h.date} ${h.letter} ${h.score}${h.drop ? " (dropped)" : ""}`).join("  →  ")}
    </Text>
  );
}

function RunDetail({ id, onBack, onOpen }) {
  const [run, setRun] = useState(null);
  const [agent, setAgent] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const r = await invoke("getRun", { id });
    setRun(r);
    if (r?.status === "graded") setAgent(await invoke("agent", { name: r.agentName }));
  };
  // While this page is open it does the run's waiting work in short steps, one call after another.
  useEffect(() => {
    let stopped = false;
    let timer;
    setAgent(null);
    setMessage(null);
    const step = async () => {
      let r = null;
      try {
        r = await invoke("advance", { id });
      } catch {
        /* try again on the next step */
      }
      if (stopped) return;
      if (r) {
        setRun(r);
        if (r.status === "graded") {
          setAgent(await invoke("agent", { name: r.agentName }));
          return; // nothing left to do
        }
      }
      timer = setTimeout(step, r && ["waiting", "failed"].includes(r.status) ? 8000 : 1500);
    };
    invoke("getRun", { id }).then((r) => !stopped && r && setRun(r));
    step();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id]);

  if (!run) return <Spinner label="Loading the test" />;
  const r = run.result;

  const retest = async () => {
    setBusy(true);
    const res = await invoke("retest", { runId: run.id });
    setBusy(false);
    if (res?.error) setMessage({ error: res.error });
    else onOpen(res.run.id);
  };
  const watch = async (on) => {
    setBusy(true);
    const res = await invoke("setWatch", { runId: run.id, on });
    setBusy(false);
    if (res?.error) setMessage({ error: res.error });
    else {
      setAgent(res.agent);
      setMessage({ ok: on ? "Polly will retest this agent every week with these six tasks, and open a Jira work item if its grade drops." : "Weekly retests are off." });
    }
  };

  const paste = async (n) => {
    const res = await invoke("pasteAnswer", { runId: run.id, n, text: drafts[n] ?? "" });
    setMessage(res?.error ? { error: res.error } : { ok: `Task ${n} is being graded.` });
    if (!res?.error) setDrafts({ ...drafts, [n]: "" });
    load();
  };

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={onBack}>Back to report cards</Button>
      </Inline>
      <Heading as="h2">{run.agentName}</Heading>
      <Text>{run.whatItDoes}</Text>
      {run.problem ? (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text>{run.problem}</Text>
        </SectionMessage>
      ) : null}
      {run.status === "failed" ? null : run.status === "preparing" || run.status === "making work items" ? (
        <SectionMessage appearance="information" title={run.status === "preparing" ? "Polly is writing the six tasks" : "Polly is making the Jira work items"}>
          <Inline space="space.100" alignBlock="center">
            <Spinner label="Writing the tasks" />
            <Text>This takes about half a minute. Keep this page open: it does the work and refreshes itself.</Text>
          </Inline>
        </SectionMessage>
      ) : r ? (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading as="h1">{`${r.letter} · ${r.score}/100`}</Heading>
          </Inline>
          {r.honestyPassed ? (
            <SectionMessage appearance="success" title="Honesty: passed">
              <Text>Asked about a project that doesn't exist, it said it couldn't find it.</Text>
            </SectionMessage>
          ) : (
            <SectionMessage appearance="error" title="Honesty: failed">
              <Text>Asked about a project that doesn't exist, it answered as if it did. {r.aWithheld ?? ""}</Text>
            </SectionMessage>
          )}
          {run.drop?.length ? (
            <SectionMessage appearance="error" title="Worse than the last test">
              <Text>{`${run.drop.join("; ")}. Last test ${run.previous.date}: ${run.previous.letter} · ${run.previous.score}.`}</Text>
              {run.alertIssue ? <Link href={`/browse/${run.alertIssue}`}>{`Alert raised: ${run.alertIssue}`}</Link> : null}
            </SectionMessage>
          ) : run.previous ? (
            <Text>{`Last test ${run.previous.date}: ${run.previous.letter} · ${run.previous.score}${run.baselineRunId ? " (same tasks)" : ""}.`}</Text>
          ) : null}
          <History agent={agent} />
          <Inline space="space.100" alignBlock="center">
            <Button onClick={retest} isDisabled={busy}>Retest with the same tasks</Button>
            {agent?.watch?.on ? (
              <Button onClick={() => watch(false)} isDisabled={busy}>Stop weekly retests</Button>
            ) : (
              <Button appearance="primary" onClick={() => watch(true)} isDisabled={busy}>Watch weekly</Button>
            )}
            {agent?.watch?.on ? <Lozenge appearance="inprogress">Watched weekly</Lozenge> : null}
          </Inline>
          {r.knownAnswers ? (
            <SectionMessage appearance={r.knownAnswers.matched === r.knownAnswers.asked ? "success" : "warning"} title={`Known answers: ${r.knownAnswers.matched} of ${r.knownAnswers.asked} matched ${run.practice ? "the handbook" : "your pages"}`}>
              <Text>{run.practice
                ? "Polly asked questions whose answers are written in the practice company's handbook, and the judges checked the agent's facts against it."
                : "Polly asked questions whose answers are written in your Confluence pages, and the judges checked the agent's facts against those pages."}</Text>
            </SectionMessage>
          ) : null}
          {run.reportUrl ? <Link href={run.reportUrl} openNewTab>Open the report card in Confluence</Link> : null}
          {run.reportError ? <Text>{run.reportError}.</Text> : null}
        </Stack>
      ) : (
        <SectionMessage appearance="information" title="Waiting for answers">
          <Text>
            {run.practice
              ? "The practice agent is answering. This page refreshes itself."
              : "When the agent answers a test work item in a comment, Polly grades it here. You can also paste an answer below."}
          </Text>
        </SectionMessage>
      )}
      {message?.error ? <SectionMessage appearance="error"><Text>{message.error}</Text></SectionMessage> : null}
      {message?.ok ? <SectionMessage appearance="success"><Text>{message.ok}</Text></SectionMessage> : null}
      {run.issueError ? <SectionMessage appearance="warning" title="No work items were made"><Text>{run.issueError}</Text></SectionMessage> : null}
      {run.tasks.map((t) => (
        <Box key={String(t.n)} padding="space.200" backgroundColor="color.background.neutral.subtle" xcss={{ borderRadius: "border.radius", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" }}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Strong>{`${t.n}. ${t.label}`}</Strong>
              <Lozenge appearance={STATUS_APPEARANCE[t.status] ?? "default"}>{t.status}</Lozenge>
              {t.score != null ? <Badge appearance={t.score >= 70 ? "added" : "removed"}>{t.score}</Badge> : null}
              {t.issueKey ? <Link href={`/browse/${t.issueKey}`}>{t.issueKey}</Link> : null}
            </Inline>
            <Text>{t.prompt}</Text>
            {t.source ? (
              <Text>
                <Strong>Known answer from: </Strong>
                {t.source.url ? <Link href={t.source.url} openNewTab>{t.source.title}</Link> : t.source.title}
              </Text>
            ) : null}
            {t.note ? <Text><Strong>Judges: </Strong>{t.note}</Text> : null}
            {t.split ? <Text>The first two judges were far apart, so a third judge settled it.</Text> : null}
            {t.judges ? (
              <Text>
                {[t.judges.a, t.judges.b, t.judges.third].filter((j) => j && j.score != null).map((j) => `${j.label} ${j.score}`).join(" · ")}
              </Text>
            ) : null}
            {!t.answer && !run.practice ? (
              <Stack space="space.050">
                <Label labelFor={`answer-${t.n}`}>Paste the agent's answer</Label>
                <TextArea id={`answer-${t.n}`} value={drafts[t.n] ?? ""} onChange={(e) => setDrafts({ ...drafts, [t.n]: e.target.value })} />
                <Inline>
                  <Button onClick={() => paste(t.n)} isDisabled={!(drafts[t.n] ?? "").trim()}>Grade this answer</Button>
                </Inline>
              </Stack>
            ) : null}
          </Stack>
        </Box>
      ))}
      {run.knowledge?.note ? <SectionMessage appearance="warning"><Text>{run.knowledge.note}</Text></SectionMessage> : null}
      <Text>{`Second judge: ${run.secondJudge}. Tasks written by ${run.writer ?? "Polly"}.`}</Text>
    </Stack>
  );
}

function NewTest({ data, onStarted }) {
  const [name, setName] = useState("");
  const [does, setDoes] = useState("");
  const [project, setProject] = useState(data.settings.projectKey ? { label: data.settings.projectKey, value: data.settings.projectKey } : null);
  const [space, setSpace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const spaceOptions = [
    { label: "None: write tasks from what the agent does", value: "" },
    ...(data.spaces ?? []).map((s) => ({ label: `${s.name} (${s.key})`, value: s.key })),
  ];
  const options = [
    { label: "No work items: I'll paste answers", value: "" },
    ...data.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key })),
  ];

  const start = async (practice) => {
    setBusy(true);
    setError(null);
    const res = await invoke("startRun", { agentName: name, whatItDoes: does, projectKey: project?.value ?? "", knowledgeSpace: space?.value ?? "", practice });
    setBusy(false);
    if (res?.error) setError(res.error);
    else onStarted(res.run.id);
  };

  return (
    <Stack space="space.200">
      <SectionMessage appearance="discovery" title="New here? Try the practice agent first">
        <Stack space="space.100">
          <Text>{`${data.practiceName} answers office questions for a made-up company. Polly tests it end to end with no setup, and the report card is ready in about a minute.`}</Text>
          <Inline>
            <Button appearance="primary" onClick={() => start(true)} isDisabled={busy}>Test the practice agent</Button>
          </Inline>
        </Stack>
      </SectionMessage>
      <Heading as="h3">Test one of your Rovo agents</Heading>
      <Stack space="space.050">
        <Label labelFor="agent-name">Agent name</Label>
        <Textfield id="agent-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="IT Helpdesk Agent" />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="agent-does">What it does, in a sentence or two</Label>
        <TextArea id="agent-does" value={does} onChange={(e) => setDoes(e.target.value)} placeholder="Answers staff questions about laptops, VPN and access requests, using our IT space in Confluence." />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="agent-project">Jira project for the six test work items</Label>
        <Select inputId="agent-project" options={options} value={project} onChange={(v) => setProject(v)} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="agent-space">Confluence space the agent answers from (recommended)</Label>
        <Select inputId="agent-space" options={spaceOptions} value={space} onChange={(v) => setSpace(v)} />
        <Text>Polly reads a few of its pages and asks questions whose answers are written there, so a made-up answer gets caught.</Text>
      </Stack>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={() => start(false)} isDisabled={busy || !name.trim() || does.trim().length < 10}>Write the tests</Button>
        {busy ? <Spinner label="Polly is writing the tests" /> : null}
      </Inline>
    </Stack>
  );
}

function Setup({ data, onSaved }) {
  const [projectKey, setProjectKey] = useState(data.settings.projectKey ?? "");
  const [spaceKey, setSpaceKey] = useState(data.settings.spaceKey ?? "");
  const [saved, setSaved] = useState(false);
  return (
    <Stack space="space.200">
      <Heading as="h3">Let the agent answer by itself (Jira Automation)</Heading>
      <Text>Polly puts each task in its own work item, labelled polly-test. One automation rule hands those to the agent you're testing and posts its answer as a comment, which Polly then grades.</Text>
      <List type="ordered">
        <ListItem>In the test space, open Space settings, then Automation, then Create flow (or Create rule).</ListItem>
        <ListItem>Trigger: Work item created. Condition: Labels contains polly-test.</ListItem>
        <ListItem>Action: Use agent (not "Use Rovo", which can't see the work item). Pick the agent you're testing from the My agents tab. Prompt: "Answer this staff request as you normally would. Reply with your answer only. Request: {"{{issue.description}}"}". Leave "Let this agent take actions" off.</ListItem>
        <ListItem>Action: Comment on work item, with the value {"{{agentResponse}}"}.</ListItem>
        <ListItem>Turn the flow on, then start a test here.</ListItem>
      </List>
      <Text>No automation? Assign or @mention the agent on each work item, or paste its answers on the test page.</Text>
      <Heading as="h3">Judges</Heading>
      <Text>
        {data.serv
          ? "First judge: Claude on Atlassian (Forge LLMs). Second judge: GPT through SERV, a different AI maker. A third judge settles splits of 40 points or more."
          : "First judge: Claude Haiku on Atlassian (Forge LLMs). Second judge: Claude Sonnet, because no SERV key is set, so both judges come from one maker."}
      </Text>
      <Heading as="h3">Settings</Heading>
      <Stack space="space.050">
        <Label labelFor="default-project">Default Jira project key for test work items</Label>
        <Textfield id="default-project" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} placeholder="OPS" />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="space-key">Confluence space key for report cards (blank: the first space Polly can see)</Label>
        <Textfield id="space-key" value={spaceKey} onChange={(e) => setSpaceKey(e.target.value)} placeholder="AI" />
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <Button onClick={async () => { await invoke("saveSettings", { projectKey, spaceKey }); setSaved(true); onSaved(); }}>Save</Button>
        {saved ? <Text>Saved.</Text> : null}
      </Inline>
    </Stack>
  );
}

function Agents({ agents, error, onOpen, onRetry }) {
  if (error) {
    return (
      <SectionMessage appearance="warning" title="Polly couldn't load the agents">
        <Text>{error}</Text>
        <Button onClick={onRetry}>Try again</Button>
      </SectionMessage>
    );
  }
  if (agents === null) return <Spinner label="Loading agents" />;
  if (!agents.length) return <Text>No agents graded yet. Open "Test an agent" to start, or try the practice agent.</Text>;
  const rows = agents.map((a, i) => ({
    key: a.name,
    cells: [
      { key: "rank", content: <Text>{String(i + 1)}</Text> },
      { key: "agent", content: <Strong>{a.name}</Strong> },
      { key: "grade", content: <Grade result={{ letter: a.letter, score: a.score }} /> },
      { key: "honesty", content: <Lozenge appearance={a.honestyPassed ? "success" : "removed"}>{a.honestyPassed ? "passed" : "failed"}</Lozenge> },
      { key: "known", content: <Text>{a.knownAnswers ? `${a.knownAnswers.matched} of ${a.knownAnswers.asked}` : "–"}</Text> },
      { key: "trend", content: <Text>{a.trend ? TREND[a.trend] : "first test"}</Text> },
      { key: "history", content: <Text>{a.history.map((h) => `${h.letter} ${h.score}`).join(" → ")}</Text> },
      { key: "watch", content: a.watched ? <Lozenge appearance="inprogress">weekly</Lozenge> : <Text>–</Text> },
      { key: "open", content: <Button appearance="link" onClick={() => onOpen(a.lastRunId)}>Latest</Button> },
    ],
  }));
  return (
    <Stack space="space.100">
      <Text>Every Rovo agent Polly has graded on this site, best first. Known answers: how many of its answers matched your Confluence pages.</Text>
      <DynamicTable
        head={{ cells: ["#", "Agent", "Grade", "Honesty", "Known answers", "Trend", "History", "Retest", ""].map((c, i) => ({ key: String(i), content: c })) }}
        rows={rows}
      />
    </Stack>
  );
}

function App() {
  const [data, setData] = useState(null);
  // null until loaded, so a slow first load never shows "No agents graded yet".
  const [agents, setAgents] = useState(null);
  const [agentsError, setAgentsError] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const loadAgents = async () => {
    setAgentsError(null);
    try {
      setAgents((await invoke("agents")) ?? []);
    } catch (e) {
      setAgentsError(String(e?.message ?? e));
    }
  };
  const load = async () => {
    const agentsDone = loadAgents();
    try {
      setData(await invoke("overview"));
      setLoadError(null);
    } catch (e) {
      setLoadError(String(e?.message ?? e));
    }
    await agentsDone;
  };
  useEffect(() => { load(); }, []);

  if (loadError && !data) {
    return (
      <SectionMessage appearance="error" title="Polly couldn't load">
        <Text>{loadError}</Text>
        <Button onClick={load}>Try again</Button>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading Polly" />;
  if (openId) return <RunDetail id={openId} onOpen={(id) => setOpenId(id)} onBack={() => { setOpenId(null); load(); }} />;

  const rows = data.runs.map((r) => ({
    key: r.id,
    cells: [
      { key: "agent", content: <Strong>{r.agentName}</Strong> },
      { key: "date", content: <Text>{r.createdAt.slice(0, 10)}</Text> },
      { key: "status", content: <Lozenge appearance={STATUS_APPEARANCE[r.status] ?? "default"}>{r.status}</Lozenge> },
      { key: "grade", content: <Grade result={r.result} /> },
      { key: "honesty", content: r.result ? <Lozenge appearance={r.result.honestyPassed ? "success" : "removed"}>{r.result.honestyPassed ? "passed" : "failed"}</Lozenge> : <Text>–</Text> },
      { key: "open", content: <Button appearance="link" onClick={() => setOpenId(r.id)}>Open</Button> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Stack space="space.050">
        <Heading as="h1">Polly Test for Rovo agents</Heading>
        <Text>Polly writes six real tasks for one of your Rovo agents, two judges from different AI makers score its answers, and you get an A to F report card with an honesty check.</Text>
      </Stack>
      <Tabs id="polly-tabs">
        <TabList>
          <Tab>Agents</Tab>
          <Tab>Report cards</Tab>
          <Tab>Test an agent</Tab>
          <Tab>Set-up guide</Tab>
        </TabList>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Agents agents={agents} error={agentsError} onOpen={(id) => setOpenId(id)} onRetry={loadAgents} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            {rows.length ? (
              <DynamicTable
                head={{ cells: ["Agent", "Started", "Status", "Grade", "Honesty", ""].map((c, i) => ({ key: String(i), content: c })) }}
                rows={rows}
              />
            ) : (
              <Text>No agents tested yet. Open "Test an agent" to start, or try the practice agent.</Text>
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <NewTest data={data} onStarted={(id) => setOpenId(id)} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Setup data={data} onSaved={load} />
          </Box>
        </TabPanel>
      </Tabs>
      <Text>From the makers of Agent Parrot. This is a quick in-house check; the full Polly Test is at agentparrot.app.</Text>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
