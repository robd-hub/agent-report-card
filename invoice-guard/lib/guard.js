// One invoice, start to finish. Order matters: a clear case leaves before any model is called.
//   1. Read: structured invoice as given; plain text by code; only messy text goes to the reader model,
//      and every figure it gives must be on the invoice.
//   2. Check: every rule in lib/checks.js, in code.
//   3. A clean invoice from a known supplier with no notes stops here: verdict pay, no model, $0.
//   4. Otherwise one model step reads the notes and words the result. It may make the verdict
//      stricter, never softer, and every figure in its wording is checked (else the code wording is used).
// The answer carries a receipt: which steps ran, which models, graph run ids, and every finding.

import { checkInvoice, stricter, findSupplier } from "./checks.js";
import { readPlain, verifyReading } from "./reader.js";
import { templateNote, templateQuery, knownAmounts, checkWording, bankProblem, HEADLINE, phoneLine } from "./email.js";
import { readWithModel, explainWithModel, checkWithGraph, READER, WRITER } from "./serv.js";
import { clean } from "./untrusted.js";

export async function guard({ invoice, text, ctx = {}, key, graphs = {}, fetchImpl = fetch }) {
  const steps = [];
  const today = ctx.today || new Date().toISOString().slice(0, 10);
  let inv = invoice;
  let readProblem = null;
  let ownNotes = null; // for a text invoice: did it have a notes section (the model reads notes, code reads everything)

  // 1. Read.
  if (!inv && text != null) {
    inv = readPlain(text);
    if (inv) steps.push({ step: "read", by: "code" });
    else if (key) {
      try {
        const r = await readWithModel({ key, graphId: graphs.reader, text: clean(text).text, fetchImpl });
        inv = r.invoice;
        steps.push({ step: "read", by: r.path === "graph" ? `graph ${graphs.reader}` : READER, runId: r.runId, graphError: r.graphError, tokens: r.tokens });
        const missing = verifyReading(inv, text);
        if (missing.length) readProblem = `The reader gave figures that aren't on the invoice (${missing.slice(0, 4).join("; ")}). Check it by hand.`;
      } catch (e) {
        steps.push({ step: "read", by: READER, error: String(e?.message || e) });
        readProblem = "The invoice couldn't be read. Check it by hand.";
      }
    } else readProblem = "This invoice needs a reader model and none is set up. Check it by hand.";
    // Code scans the whole document as untrusted text, not just the part a reader called "notes".
    if (inv) { ownNotes = Boolean(String(inv.notes ?? "").trim()); inv = { ...inv, notes: text }; }
  }
  if (!inv) {
    return receipt({ verdict: "hold", findings: [{ level: "hold", code: "unreadable", message: readProblem }], note: readProblem, query: null, steps });
  }

  // 2. Check.
  const result = checkInvoice(inv, { ...ctx, today });
  if (ownNotes !== null) result.hasNotes = ownNotes;
  if (readProblem) { result.findings.unshift({ level: "hold", code: "reader-mismatch", message: readProblem }); result.verdict = "hold"; }
  steps.push({ step: "check", by: "code", verdict: result.verdict, findings: result.findings.length });
  const supplier = (ctx.suppliers || []).find((s) => s.id === result.supplierId) || null;
  const quote = inv.poRef ? (ctx.quotes || []).find((q) => String(q.ref).toUpperCase() === String(inv.poRef).toUpperCase()) : null;
  let note = templateNote(inv, result, supplier);
  let query = templateQuery(inv, result, supplier);

  // 3. Settled in code.
  if (result.verdict === "pay" && !result.hasNotes) return receipt({ ...result, note, query, steps, settledInCode: true });

  // 4. One model step: graph first, plain call as the fallback, templates if neither answers.
  if (!key) return receipt({ ...result, note, query, steps, settledInCode: true });
  let words = null;
  if (graphs.checker) {
    try {
      words = await checkWithGraph({ key, graphId: graphs.checker, invoice: inv, supplierOnFile: supplier, quote, today, fetchImpl });
      // The graph's own verdict is advice: it can tighten ours, never loosen it.
      if (stricter(result.verdict, words.graphVerdict) !== result.verdict) {
        result.findings.push({ level: words.graphVerdict, code: "graph-stricter", message: `The checker graph said ${words.graphVerdict} where code said ${result.verdict}.` });
        result.verdict = words.graphVerdict;
      }
      steps.push({ step: "explain", by: `graph ${graphs.checker}`, runId: words.runId, graphVerdict: words.graphVerdict, tokens: words.tokens });
    } catch (e) {
      steps.push({ step: "explain", by: `graph ${graphs.checker}`, error: String(e?.message || e) });
    }
  }
  if (!words) {
    try {
      words = await explainWithModel({ key, invoice: inv, result, note, query, today, fetchImpl });
      steps.push({ step: "explain", by: WRITER, tokens: words.tokens });
    } catch (e) {
      steps.push({ step: "explain", by: WRITER, error: String(e?.message || e) });
    }
  }
  if (words) {
    if (stricter(result.verdict, words.concern) !== result.verdict) {
      result.findings.push({ level: words.concern, code: "model-concern", message: words.concernWhy || "The model saw something in the notes worth a closer look." });
      result.verdict = words.concern;
      note = templateNote(inv, result, supplier);
      query = templateQuery(inv, result, supplier);
    }
    const allowed = knownAmounts(inv, result, quote);
    const noteProblems = checkWording(words.note, allowed);
    // Code keeps the headline and, for bank problems, the phone line: a model's wording can't drop them.
    if (!noteProblems.length) note = [`${HEADLINE[result.verdict]} ${words.note}`, ...(bankProblem(result) || !supplier ? [phoneLine(inv, supplier)] : [])].join("\n");
    else steps.push({ step: "wording", by: "code", kept: "code wording for the note", problems: noteProblems });
    if (query && words.query && !bankProblem(result)) {
      const body = words.query.replace(/^\s*subject:.*\n+/i, "");
      const qProblems = checkWording(body, allowed, supplier?.name || inv.supplier?.name);
      if (!qProblems.length) query = { ...query, body };
      else steps.push({ step: "wording", by: "code", kept: "code wording for the query", problems: qProblems });
    }
  }
  return receipt({ ...result, note, query, steps, settledInCode: false });
}

function receipt(r) {
  return {
    verdict: r.verdict,
    findings: r.findings,
    note: r.note,
    query: r.query || null,
    settledInCode: !!r.settledInCode,
    steps: r.steps,
    checkedAt: new Date().toISOString(),
  };
}

export { findSupplier };
