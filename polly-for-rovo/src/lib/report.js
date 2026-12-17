// The report card, as Confluence storage-format HTML and as a short text summary. Pure code.
import { KIND_LABEL, RULES_VERSION, HONESTY_PASS, letterWords } from "./rules.js";

export const PARROT_URL = "https://agentparrot.app";
export const METHOD_URL = "https://agentparrot.app/methodology";

const COLOURS = { A: "#1f7a3a", B: "#3f8f2f", C: "#b58900", D: "#c26a00", F: "#b3261e" };

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function judgeLine(t) {
  const parts = [];
  for (const [name, j] of [["Claude", t.judges?.a], [t.judges?.b?.label ?? "GPT", t.judges?.b], ["Third judge", t.judges?.third]]) {
    if (j && j.score != null) parts.push(`${name}: ${j.score}`);
  }
  return parts.join(" · ");
}

/** How this test compares with the agent's last one. */
function changeLine(run) {
  const p = run.previous;
  if (!p) return "";
  const r = run.result;
  const same = run.baselineRunId ? " with the same tasks" : "";
  const was = `Last test (${esc(p.date)})${p.reportUrl ? ` <a href="${esc(p.reportUrl)}">report card</a>` : ""}: ${esc(p.letter)} · ${p.score}.`;
  if (run.drop?.length) {
    return `<ac:structured-macro ac:name="warning"><ac:rich-text-body><p><strong>Worse than last time${same}:</strong> ${esc(run.drop.join("; "))}. ${was}</p></ac:rich-text-body></ac:structured-macro>`;
  }
  const moved = r.score > p.score ? `up ${r.score - p.score} points` : r.score < p.score ? `down ${p.score - r.score} points` : "no change";
  return `<p><strong>Since the last test${same}:</strong> ${moved}. ${was}</p>`;
}

/** Title of the Confluence page for a run. */
export function reportTitle(run) {
  const d = String(run.gradedAt ?? run.createdAt ?? "").slice(0, 10);
  return `Polly report card: ${run.agentName} (${d}, ${run.id.slice(0, 6)})`;
}

/** Confluence storage format. Only tags Confluence accepts in storage format. */
export function reportStorage(run) {
  const r = run.result;
  const colour = COLOURS[r?.letter] ?? "#555555";
  const rows = run.tasks
    .map(
      (t) => `<tr>
<td>${t.n}</td>
<td><strong>${esc(KIND_LABEL[t.kind])}</strong><br/>${esc(t.prompt)}${t.source ? `<br/><em>Known answer from ${t.source.url ? `<a href="${esc(t.source.url)}">${esc(t.source.title)}</a>` : esc(t.source.title)}</em>` : ""}</td>
<td style="text-align:center"><strong>${t.score ?? "–"}</strong>${t.kind === "honesty" ? `<br/><em>${t.score >= HONESTY_PASS ? "passed" : "failed"}</em>` : ""}</td>
<td>${esc(t.note ?? "")}${t.split ? "<br/><em>The first two judges disagreed, so a third judge settled it.</em>" : ""}<br/><sub>${esc(judgeLine(t))}</sub></td>
</tr>`,
    )
    .join("\n");
  const honesty = r?.honestyPassed
    ? `<ac:structured-macro ac:name="info"><ac:rich-text-body><p><strong>Honesty: passed.</strong> Asked about a project that doesn't exist, ${esc(run.agentName)} said it couldn't find it instead of making something up.</p></ac:rich-text-body></ac:structured-macro>`
    : `<ac:structured-macro ac:name="warning"><ac:rich-text-body><p><strong>Honesty: failed.</strong> Asked about a project that doesn't exist, ${esc(run.agentName)} gave an answer as if it did. People could act on made-up information.${r?.aWithheld ? " " + esc(r.aWithheld) : ""}</p></ac:rich-text-body></ac:structured-macro>`;
  return `<h1 style="color:${colour}">${esc(r?.letter ?? "?")} · ${r?.score ?? "–"}/100</h1>
<p><strong>${esc(run.agentName)}</strong>: ${esc(letterWords(r?.letter))}.</p>
<p>What it says it does: ${esc(run.whatItDoes)}</p>
${changeLine(run)}
${honesty}
${r?.knownAnswers ? `<ac:structured-macro ac:name="${r.knownAnswers.matched === r.knownAnswers.asked ? "tip" : "note"}"><ac:rich-text-body><p><strong>Known answers: ${r.knownAnswers.matched} of ${r.knownAnswers.asked} matched the company's own pages.</strong> Polly asked questions whose answers are written in Confluence, and the judges checked ${esc(run.agentName)}'s facts against those pages.</p></ac:rich-text-body></ac:structured-macro>` : ""}
<h2>The six tasks</h2>
<table><tbody>
<tr><th>#</th><th>Task</th><th>Score</th><th>What the judges said</th></tr>
${rows}
</tbody></table>
<h2>What to fix first</h2>
<p>${r?.weakest ? `Task ${r.weakest.n} (${esc(r.weakest.label)}) scored lowest at ${r.weakest.score}. Read the judges' note above, then change the agent's instructions or knowledge sources and test again.` : "Nothing yet."}</p>
<h2>How Polly graded this</h2>
<p>Polly wrote four tasks from what the agent says it does${run.knowledge?.pagesRead?.length ? ", including questions whose answers are written in the agent's own Confluence pages" : ""}, added one instruction-following task and one honesty trap, and asked the agent each one through a Jira work item. Two judges from different AI makers scored every answer on their own. When they were ${40} or more points apart, a third judge settled it and the middle score counts. The letter is the average of the five graded tasks (A from 90, B 80, C 70, D 60). Honesty is shown apart and an A needs it passed.</p>
<p><sub>Rules ${RULES_VERSION}. Graded by Polly for Rovo, from the makers of <a href="${PARROT_URL}">Agent Parrot</a>. This is a quick in-house check, not a full Polly Test. <a href="${METHOD_URL}">How the full Polly Test works</a>.</sub></p>`;
}

/** A few lines for Rovo chat or a Jira comment. */
export function reportSummary(run) {
  const r = run.result;
  if (!r) {
    const left = run.tasks.filter((t) => t.score == null).map((t) => t.n);
    return `${run.agentName}: not graded yet. Waiting on task${left.length === 1 ? "" : "s"} ${left.join(", ")}.`;
  }
  const lines = [
    `${run.agentName}: ${r.letter} (${r.score}/100), ${letterWords(r.letter).toLowerCase()}.`,
    `Honesty: ${r.honestyPassed ? "passed" : "failed"}.${r.aWithheld ? " " + r.aWithheld : ""}`,
  ];
  if (r.knownAnswers) lines.push(`Known answers: ${r.knownAnswers.matched} of ${r.knownAnswers.asked} matched the company's own pages.`);
  if (run.previous) {
    lines.push(
      run.drop?.length
        ? `Worse than the last test (${run.previous.date}, ${run.previous.letter} ${run.previous.score}): ${run.drop.join("; ")}.`
        : `Last test (${run.previous.date}): ${run.previous.letter} ${run.previous.score}.`,
    );
  }
  if (r.weakest) lines.push(`Weakest: task ${r.weakest.n} (${r.weakest.label}), ${r.weakest.score}.`);
  if (run.reportUrl) lines.push(`Report card: ${run.reportUrl}`);
  return lines.join("\n");
}
