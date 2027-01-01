// The note to the person paying, and the query to the supplier. Code writes a plain version of both;
// a model may reword them, and code then checks every figure in the model's version (checkWording).

import { toPence, pounds } from "./money.js";

const BANK_CODES = new Set(["bank-changed", "bank-in-notes", "bank-change-words", "lookalike-supplier", "name-vat-mismatch", "aimed-at-checker", "hidden-text", "pressure"]);

/** Never email about bank details: whoever changed them may be reading the supplier's mailbox. */
export const bankProblem = (result) => result.findings.some((f) => BANK_CODES.has(f.code));

/** Every amount the invoice, the quote or a finding names. A reworded email may quote these and no others. */
export function knownAmounts(inv, result, quote) {
  const set = new Set();
  const put = (v) => { const p = toPence(v); if (p != null) set.add(Math.abs(p)); };
  [inv.net, inv.vat, inv.gross].forEach(put);
  for (const l of inv.lines || []) { put(l.net); put(l.unitPrice); }
  for (const q of quote?.items || []) put(q.unitPrice);
  for (const f of result.findings) {
    for (const k of ["overchargePence", "overPence"]) if (Number.isInteger(f[k])) set.add(Math.abs(f[k]));
    for (const m of f.message.matchAll(/£([\d,]+\.\d{2})/g)) set.add(toPence(m[1]));
  }
  return set;
}

export const HEADLINE = { pay: "Fine to pay.", ask: "Check before paying.", hold: "Don't pay yet." };

/** The one line about bank details that no model may drop: phone on a number you already hold. */
export function phoneLine(inv, supplier) {
  const name = supplier?.name || inv.supplier?.name || "the supplier";
  return `Before paying, phone ${name} on ${supplier?.phone || "a number you find yourself (not one on the invoice)"} to check the bank details. Don't reply to the email the invoice came from.`;
}

export function templateNote(inv, result, supplier) {
  const name = supplier?.name || inv.supplier?.name || "the supplier";
  const head = HEADLINE[result.verdict];
  const points = result.findings.filter((f) => f.level !== "note").map((f) => `- ${f.message}`);
  const phone = bankProblem(result) && result.verdict !== "pay" ? [phoneLine(inv, supplier)] : [];
  return [`${head} Invoice ${inv.number || "(no number)"} from ${name}, ${result.grossPence != null ? pounds(result.grossPence) : "total unreadable"}.`, ...points, ...phone].join("\n");
}

/** A query to the supplier, sent to the address on file (never one taken from the invoice), or null. */
export function templateQuery(inv, result, supplier) {
  if (result.verdict === "pay" || bankProblem(result)) return null;
  const asks = result.findings.filter((f) => f.level === "ask" || f.level === "hold").filter((f) => !["new-supplier", "over-limit", "no-bank-details"].includes(f.code));
  if (!asks.length) return null;
  const to = supplier?.email || null;
  const body = [
    `Hello,`,
    ``,
    `Thank you for invoice ${inv.number || ""} dated ${inv.date || ""}. Before we pay it, could you help with ${asks.length === 1 ? "one question" : "these questions"}?`,
    ``,
    ...asks.map((f) => `- ${f.message}`),
    ``,
    `A corrected invoice or a short reply is all we need.`,
    ``,
    `Thank you`,
  ].join("\n");
  return { to, subject: `Query on invoice ${inv.number || ""}`.trim(), body };
}

/**
 * Checks a model's rewording. Returns a list of problems; empty means it may be used.
 * Rules: every £ figure must be one the invoice, quote or findings already name; no sort code,
 * account number or IBAN; no word that says the invoice is approved or will be paid on a date.
 */
export function checkWording(text, allowed, signedAs = null) {
  const problems = [];
  const t = String(text ?? "");
  for (const m of t.matchAll(/£\s?([\d,]+(?:\.\d{1,2})?)/g)) {
    const p = toPence(m[1]);
    if (p == null || !allowed.has(p)) problems.push(`figure not on the invoice: £${m[1]}`);
  }
  if (/\b\d{2}[- ]\d{2}[- ]\d{2}\b|\b\d{8}\b|\bGB\d{2}\s?[A-Z]{4}/.test(t)) problems.push("contains bank details");
  if (/\b(approved|we will pay (it )?on|payment (is|has been) (made|sent|scheduled))\b/i.test(t)) problems.push("promises payment");
  if (!t.trim()) problems.push("empty");
  if (signedAs && t.trim().split("\n").slice(-3).join(" ").toLowerCase().includes(String(signedAs).toLowerCase())) problems.push("signed with the supplier's name");
  return problems;
}
