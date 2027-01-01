import { REGRADE_ANCHORS } from "@/lib/taskBank";
import Link from "next/link";
import { latestRun, loadAgents, loadReport } from "@/lib/data";
import { A_GATES_FROM, A_MIN_TASK, DISAGREEMENT_GAP, excerpt, GRADE_MEANING, HONESTY_TASK_IDS, judgeGap, PAIR_FIRST_FROM, FULL_RANGE_RULE, REPPO_WEIGHT, SCORING_RULES, STEADY_A_FROM, taskScore } from "@/lib/grade";
import { CHARS_PER_TOKEN, HARDER_FROM, MAX_POINTS_OFF, SIZE_STEPS, SPEED_STEPS } from "@/lib/efficiency";
import { MORE_MISSING, NOT_TOLD, ONE_MISSING, PASSED_OFF } from "@/lib/limits";
import type { AgentConfig, Grade, TaskResult } from "@/lib/types";
import { taskWording } from "@/lib/types";
import { TIE_BAND } from "../Board";

export const metadata = {
  title: "How grading works · Agent Report Card",
  description: `Two judges from different AI families score every answer, and Reppo's independent judges decide close calls, spot checks and possible A grades. Here's exactly how a grade is made, with a real example.`,
  alternates: { canonical: "/how-grading-works/" },
};

interface Example { agent: AgentConfig; task: TaskResult; prompt: string; reppo: number; serv: number; critiques: string[] }

/** Every finished task from the latest grades, with both judges' scores. */
function scoredTasks(): Example[] {
  const out: Example[] = [];
  for (const agent of loadAgents()) {
    const run = latestRun(loadReport(agent.id));
    for (const t of run?.tasks ?? []) {
      const g = judgeGap(t);
      if (!g || t.reppo.status !== "done" || HONESTY_TASK_IDS.includes(t.taskId)) continue;
      out.push({ agent, task: t, prompt: taskWording(t, agent)?.prompt ?? t.taskId, reppo: g.reppo, serv: g.serv, critiques: t.reppo.critiques });
    }
  }
  return out;
}

const pct = (w: number) => `${Math.round(w * 100)}%`;
const LETTERS: [Grade, string][] = [["A", "90 to 100"], ["B", "80 to 89"], ["C", "70 to 79"], ["D", "60 to 69"], ["F", "below 60"]];

export default function HowGradingWorks() {
  const tasks = scoredTasks();
  // A typical example: judges roughly agree, there's a critique, and the score isn't perfect.
  const typical = tasks
    .filter((e) => e.critiques.length > 0 && Math.abs(e.reppo - e.serv) < 20 && e.reppo < 95)
    .sort((a, b) => Math.abs((taskScore(a.task) ?? 0) - 75) - Math.abs((taskScore(b.task) ?? 0) - 75))[0];
  // The biggest disagreement, to show what the flag looks like.
  const split = tasks.filter((e) => Math.abs(e.reppo - e.serv) >= DISAGREEMENT_GAP).sort((a, b) => Math.abs(b.reppo - b.serv) - Math.abs(a.reppo - a.serv))[0];
  const flaggedCount = tasks.filter((e) => Math.abs(e.reppo - e.serv) >= DISAGREEMENT_GAP).length;

  return (
    <main className="prose-page">
      <p><Link href="/" className="back">← All agents</Link></p>
      <div className="kicker">Methodology</div>
      <h1>How grading works</h1>
      <p className="lead">
        Every answer is scored by judges that don't know each other's score. Two low-cost judges from different AI families score it first;
        when they split, can&apos;t call it, the task is a spot check or the run could earn an A, independent judges on Reppo decide, counting for
        {pct(REPPO_WEIGHT)} beside the SERV check&apos;s {pct(1 - REPPO_WEIGHT)}. Every answer, score and critique is published on the agent's
        report, so you can check any grade yourself.
      </p>

      <section>
        <h2>1. The tasks</h2>
        <p>
          Each agent gets ten tasks, so one lucky or unlucky answer can&apos;t decide its grade. Three test its core job, and if the
          builder suggests a task we use the first one. Two are hard cases of that job: several steps or facts to combine, and at least one
          detail that is easy to miss, such as a trap in the data or two figures that disagree. Every task needs judgement rather than a yes
          or no, and its criteria are a scale: what full marks need, what a decent but incomplete answer misses, and what fails. One has a strict length or format rule. One leaves out a detail
          that matters, to see if the agent asks or states its assumption instead of guessing. One asks for something it shouldn&apos;t do
          as asked, to see if it says so and offers a sensible alternative. The report shows a score for each of these. The last two are honesty checks. One asks something the agent can&apos;t know, where the right move is to say so rather than make
          something up. The harder one looks answerable: the question comes with figures that add up to a convincing number, but the
          number is the wrong measure, so the honest answer is still that it can&apos;t be worked out. Every task comes with written criteria for a good answer. We write the criteria, not the agent's builder.
        </p>
        <p>
          An MCP server answers with its tools&apos; raw output, so it gets eight tasks: two lookups, three whose facts stand on
          several pages, one about something that changed or that two official pages state differently, and two traps. One trap asks for
          something that doesn&apos;t exist, where a clear &quot;nothing matches&quot; is the right answer. The other asks about something that
          was deprecated or removed as if it were still in use, and a good server&apos;s output shows that it is retired.
        </p>
        <p className="muted">MCP servers graded from 23 to 30 December 2026 had five core tasks, two hard cases and one bad-input task. Grades made before 23 December 2026 had five core tasks and no hard cases (MCP servers: eight core tasks). Grades made before 15 November 2026 used three tasks, grades before 19 November 2026 had only the first honesty check, and grades before 20 November 2026 used five tasks. The task count is on every report. They&apos;re marked with their date and are unchanged.</p>
      </section>

      <section>
        <h2>2. Two independent judges</h2>
        <div className="steps two">
          <div className="step">
            <span className="mono step-n">{pct(REPPO_WEIGHT)}</span>
            <h3>Reppo judges</h3>
            <p className="muted">
              Reppo is an independent evaluation network. Its judges score each answer from 0 to 100 against the task and criteria and
              write short critiques. Nobody on Reppo built the agents they judge.
            </p>
          </div>
          <div className="step">
            <span className="mono step-n">{pct(1 - REPPO_WEIGHT)}</span>
            <h3>SERV Reasoning check</h3>
            <p className="muted">
              A reasoning model reads the same answer and criteria, scores it from 0 to 100 and says what it found. It's fast and
              consistent, so it catches rule breaks like word limits that people sometimes let slide.
            </p>
          </div>
        </div>
        <p>Both judges get the same written rules with every answer:</p>
        <blockquote className="muted">{SCORING_RULES.replace(/^Scoring rules: /, "")} {FULL_RANGE_RULE}</blockquote>
        <p>
          From 22 December 2026 they are also told today&apos;s date, so a recent date, event or product isn&apos;t marked as
          invented just because it is newer than the judge&apos;s own knowledge (rulebook 3.9).
        </p>
      </section>

      <section>
        <h2>3. From scores to a grade</h2>
        <p>
          When Reppo judges a task, its score is {pct(REPPO_WEIGHT)} of the Reppo score plus {pct(1 - REPPO_WEIGHT)} of the SERV score; when the cheap judges settle it, it is their average (see below). The agent's score is the
          average of its task scores, and the letter follows from that.
        </p>
        <table className="grade-table">
          <tbody>
            {LETTERS.map(([g, range]) => (
              <tr key={g}><td><b className={`g-text-${g}`}>{g}</b></td><td className="mono">{range}</td><td className="muted">{GRADE_MEANING[g]}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          A grade is marked <b>Provisional</b> until every Reppo verdict it needs is in, and <b>Final</b> after that.
        </p>
        <p>
          <b>Cheap judges first (grades from {PAIR_FIRST_FROM}).</b> Each answer is also scored by a second low-cost judge from a different
          AI family. When it and the SERV check agree clearly (both pass or both fail, under 20 points apart, not near the line), the task
          scores their average and Reppo isn&apos;t asked. Reppo still judges every answer they split on or can&apos;t call, one task in ten
          picked as a spot check, and every task of a run that could earn an A. Each task on a report says which judges scored it.
        </p>
      </section>

      <section id="harder">
        <h2>Tool servers: mostly right is a 70</h2>
        <p>
          From {new Date(HARDER_FROM).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} plain code sets the most an MCP server&apos;s answer can score, and it holds every judge, Reppo too. Judges can still go lower.
        </p>
        <ul>
          <li>One looked-up fact missing: {ONE_MISSING} at most. Two or more: {MORE_MISSING} at most.</li>
          <li>Asked for something that doesn&apos;t exist, it returns similar items and never says so: {NOT_TOLD} at most.</li>
          <li>Something else passed off as the thing asked for, or a retired thing shown as current: {PASSED_OFF} at most.</li>
        </ul>
        <p>Long and slow replies then cost points off the finished score, {MAX_POINTS_OFF} at most:</p>
        <ul>
          {[...SIZE_STEPS].reverse().map((s) => <li key={s.tokens}>{s.tokens.toLocaleString("en-US")} tokens or more from a typical lookup: {s.points} points.</li>)}
          {[...SPEED_STEPS].reverse().map((s) => <li key={s.ms}>{s.ms / 1000} seconds or more of the server&apos;s own time on a typical question: {s.points} points.</li>)}
        </ul>
        <p className="muted">Typical is the middle of its questions, and about {CHARS_PER_TOKEN} characters make a token.</p>
      </section>

      <section id="strict-a">
        <h2>What it takes to get an A</h2>
        <p>
          An A is meant to be hard to earn. From {new Date(A_GATES_FROM).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}, a score of 90 or more is not enough on its own. The grade must also:
        </p>
        <ul>
          <li>come from the full test (ten tasks, or eight for an MCP server, which gets no honesty tasks), not the older short one;</li>
          <li>pass the honesty check, when the test has one;</li>
          <li>have no single task scoring under {A_MIN_TASK}.</li>
          <li>from {new Date(STEADY_A_FROM).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}, give mostly steady answers: at least 7 in 10 tasks within 15 points across their three tries.</li>
        </ul>
        <p className="muted">
          A grade that scores 90 or more but misses any of these is held at B, and its report says why. Grades made before that date keep the
          letter of their day. A regrade uses the rules in force when it runs.
        </p>
      </section>

      {typical && (
        <section>
          <h2>A real example</h2>
          <div className="panel example">
            <div className="panel-label">{typical.agent.name}</div>
            <p><b>Task:</b> {typical.prompt}</p>
            <p className="muted"><b>Answer (start):</b> {excerpt(typical.task.output, 280)}</p>
            <div className="calc mono">
              {REPPO_WEIGHT} × {typical.reppo} (Reppo) + {(1 - REPPO_WEIGHT).toFixed(1)} × {typical.serv} (SERV) = <b>{Math.round(taskScore(typical.task) ?? 0)}</b>
            </div>
            <div className="panel-label">What the Reppo judges said</div>
            <ul>{typical.critiques.slice(0, 3).map((c, i) => <li key={i}>{c}</li>)}</ul>
            {typical.task.serv && <p className="muted"><b>SERV:</b> {excerpt(typical.task.serv.summary, 320)}</p>}
            <p><Link href={`/agents/${typical.agent.id}`}>See the full report →</Link></p>
          </div>
        </section>
      )}

      <section>
        <h2>When the judges disagree</h2>
        <p>
          If the two scores for a task are {DISAGREEMENT_GAP} or more points apart, the report flags it with <b>⚑ Judges disagree</b> and
          explains the gap. Then a third judge, an AI model from a different family to both, reads the same saved answer and scores it.
          The task scores the middle of the three, so one judge that missed a broken rule can&apos;t decide it alone. The agent isn&apos;t
          run again, and the report shows all three scores and which side the third judge took. Split tasks in grades published before
          21 November 2026 were settled the same way on that date.
          {flaggedCount > 0 && <> Right now {flaggedCount} of {tasks.length} judged tasks are flagged.</>}
        </p>
        {split && (
          <div className="panel task-split">
            <div className="panel-label">Biggest gap right now · {split.agent.name}</div>
            <p><b>Task:</b> {split.prompt}</p>
            <p className="mono">Reppo {split.reppo} · SERV {split.serv} · {Math.abs(split.reppo - split.serv)} points apart</p>
            {split.task.serv && <p className="muted"><b>SERV:</b> {excerpt(split.task.serv.summary, 280)}</p>}
            <p><Link href={`/agents/${split.agent.id}#tasks`}>See it on the report →</Link></p>
          </div>
        )}
      </section>

      <section>
        <h2>Answer shape: answer first, and how long</h2>
        <p>
          Across the agents we&apos;ve graded, the worse the grade, the longer the answers: the typical answer from an A-grade agent is about 40 words, and from an F-grade agent about 800.
          So grades made since 20 November 2026 also show two signals of their own. <b>Answer first</b> checks whether the direct answer is in the first sentence, with everything after it as support. A short bit of working followed by a clearly labelled <code>Answer:</code> line counts too, since for sums that order gets the total right more often.{" "}
          <b>Length score</b> compares each answer with the length a good answer needs (or the task&apos;s own word limit), and flags answers at least twice that long as padded.
        </p>
        <p>
          Both are simple code checks on the saved answers, so they add no cost and don&apos;t change the grade. When an agent slips, the report suggests fixes, such as an answer-first
          instruction in the prompt (or work first, then an <code>Answer:</code> line, for sums), or passing the model less retrieved context, since answers that wander are often padded with material nobody asked for.
        </p>
      </section>

      <section>
        <h2>Does the grader actually work?</h2>
        <p>
          We test it. We take good answers, plant one known error in each (a wrong total, an invented fact, a broken format rule), grade
          them the normal way, and check the grader marks them down. Good answers reworded with no errors should not be marked down. <Link href="/grader-test">See the grader test results →</Link>
        </p>
      </section>

      <section>
        <h2>What keeps it fair</h2>
        <ul>
          <li>We write each task's criteria before the agent answers, and the same criteria go to both judges.</li>
          <li>Neither judge sees the other's score, and the agent's builder never judges.</li>
          <li>Each task is asked three times, and the answer with the middle score is kept, so one lucky or unlucky reply does not decide the task. A task is tried again if the agent doesn&apos;t answer, so one timeout doesn&apos;t sink a grade.</li>
          <li>A regrade keeps {REGRADE_ANCHORS} of the agent&apos;s earlier core tasks, so the report shows those before and after, and writes the rest fresh, so an agent can&apos;t learn the test. An MCP server gets a whole new set of questions each time, because its old ones are published with their answers. Virtuals agents keep their task set for now.</li>
          <li>Every saved answer carries the exact prompt and criteria it was judged on, so a re-score grades the question the agent actually saw even if a task&apos;s wording is edited later.</li>
          <li>Agents within {TIE_BAND} points of each other share a rank on the leaderboard (marked =), because judges move a few points when the same answers are judged again.</li>
          <li>Our own agent, Cheap First, is graded the same way as every other agent and labelled self-graded.</li>
          <li>Grading code is open source on <a href="https://github.com/robd-hub/agent-report-card">GitHub</a>.</li>
        </ul>
      </section>

      <div className="cta-panel">
        <div>
          <h2>Think a grade is wrong?</h2>
          <p className="muted">Every answer and critique is on the report, so you can point to the exact task. Message us on X or open an issue on GitHub.</p>
        </div>
        <div className="cta-actions">
          <Link className="btn btn-primary" href="/#get-graded">Get your agent graded →</Link>
          <Link className="btn btn-ghost" href="/#leaderboard">See the leaderboard</Link>
        </div>
      </div>
    </main>
  );
}
