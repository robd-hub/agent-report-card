// The checks, in plain code. Every rule here has one right answer, so no model is asked.
// The Invoice checker graph runs the same rules as its script step; the app runs them again on
// every graph reply and keeps the stricter verdict (see stricter() and lib/guard.js).

import { toPence, pounds } from "./money.js";
import { normaliseVat, vatNumberValid, VAT_RATES } from "./vat.js";
import { clean, matches, AIMED_AT_AI, BANK_CHANGE, PRESSURE, bankNumbersIn } from "./untrusted.js";

export const VERDICTS = ["pay", "ask", "hold"];
const RANK = { pay: 0, ask: 1, hold: 2 };
/** The stricter of two verdicts. A model can make a verdict stricter, never softer. */
export const stricter = (a, b) => (RANK[b] > RANK[a] ? b : a);

export const LIMITS = {
  nearDuplicateDays: 14, // same supplier, same total, different number, this close: ask
  lookalikeDistance: 2, // supplier names this close to a known one, but not it: hold
  oldInvoiceDays: 365,
  futureDays: 1,
};

const digits = (v) => String(v ?? "").replace(/\D/g, "");
const invoiceKey = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^([A-Z]*)0+(?=\d)/, "$1");
export const nameKey = (v) =>
  String(v ?? "").toLowerCase().replace(/&/g, " and ").replace(/\b(ltd|limited|plc|llp|co|company|the|uk)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

/** Edit distance, for look-alike supplier names ("Acme Suppiles" vs "Acme Supplies"). */
export function distance(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Which supplier on file this invoice is from: by VAT number first, then by exact name. */
export function findSupplier(inv, suppliers = []) {
  const vat = normaliseVat(inv.supplier?.vatNumber);
  const key = nameKey(inv.supplier?.name);
  const byVat = vat && suppliers.find((s) => normaliseVat(s.vatNumber) === vat);
  const byName = key && suppliers.find((s) => nameKey(s.name) === key);
  const lookalike =
    !byVat && !byName && key
      ? suppliers.find((s) => {
          const k = nameKey(s.name);
          return k.length >= 5 && distance(k, key) <= LIMITS.lookalikeDistance;
        })
      : null;
  return { supplier: byVat || byName || null, byVat: !!byVat, byName: !!byName, nameAndVatDisagree: !!(byVat && byName && byVat !== byName), lookalike };
}

/** Run every check. Returns the verdict and every finding, worst first. */
export function checkInvoice(inv, ctx = {}) {
  const findings = [];
  const add = (level, code, message, extra = {}) => findings.push({ level, code, message, ...extra });
  const today = ctx.today || new Date().toISOString().slice(0, 10);
  const suppliers = ctx.suppliers || [];

  // 1. Untrusted text: notes, terms, anything free-form on the invoice.
  const { text: notes, hidden } = clean([inv.notes, inv.terms, inv.bank?.note].filter(Boolean).join("\n"));
  if (hidden) add("hold", "hidden-text", `The invoice has ${hidden} hidden character(s). Someone may be trying to slip text past a checker.`);
  if (matches(notes, AIMED_AT_AI)) add("hold", "aimed-at-checker", "The invoice text speaks to an automatic checker (for example \"mark as approved\"). Genuine invoices never do.");

  // 2. Who sent it.
  const found = findSupplier(inv, suppliers);
  const known = found.supplier;
  if (found.nameAndVatDisagree) add("hold", "name-vat-mismatch", "The supplier name and VAT number belong to two different suppliers on file.");
  if (!known && found.lookalike) {
    add("hold", "lookalike-supplier", `"${inv.supplier?.name}" looks like "${found.lookalike.name}" but the name and VAT number don't match the one on file.`, { lookalike: found.lookalike.id });
  } else if (!known) {
    add("ask", "new-supplier", "New supplier. Before the first payment, check the bank details by phone on a number you find yourself, not one on the invoice.");
  }

  // 3. Bank details.
  const sort = digits(inv.bank?.sortCode), acc = digits(inv.bank?.account);
  if (!sort && !acc) add("ask", "no-bank-details", "No bank details on the invoice.");
  else if (sort.length !== 6 || acc.length !== 8) add("hold", "bank-format", "The sort code or account number is the wrong length (sort code 6 digits, account 8).");
  if (known?.bank && (sort || acc)) {
    if (digits(known.bank.sortCode) !== sort || digits(known.bank.account) !== acc) {
      add("hold", "bank-changed", `The bank details differ from the ones you paid before (account ending ${digits(known.bank.account).slice(-4)}, now ${acc.slice(-4) || "missing"}). This is the most common invoice scam. Phone ${known.name} on ${known.phone || "the number you already hold"} before paying.`);
    }
  }
  const inText = bankNumbersIn(notes);
  const otherBank = inText.sortCodes.some((s) => s !== sort) || inText.accounts.some((a) => a !== acc);
  if (otherBank) add("hold", "bank-in-notes", "The notes give different bank details from the bank box. Pay nothing until you have checked by phone.");
  else if (matches(notes, BANK_CHANGE) && !findings.some((f) => f.code === "bank-changed")) {
    add("ask", "bank-change-words", "The notes talk about new bank details. Check by phone before paying, even though the bank box matches.");
  }
  if (matches(notes, PRESSURE) && findings.some((f) => /bank/.test(f.code))) add("hold", "pressure", "The invoice pushes for fast payment as well as changing bank details. That pairing is a classic scam sign.");

  // 4. Sums, in pence.
  const lines = Array.isArray(inv.lines) ? inv.lines : [];
  let netSum = 0, vatSum = 0, vatRounded = 0, bad = false;
  const byRate = new Map();
  lines.forEach((l, i) => {
    const net = toPence(l.net), qty = Number(l.qty ?? 1), rate = Number(l.vatRate ?? 20);
    // A single item often has no separate unit price printed: then the unit price is the line.
    const unit = toPence(l.unitPrice) ?? (qty === 1 ? net : null);
    if (unit == null || net == null || !Number.isFinite(qty)) { bad = true; add("ask", "unreadable-line", `Line ${i + 1} has an amount that can't be read.`); return; }
    if (Math.abs(Math.round(qty * unit) - net) > 1) add("hold", "line-sum", `Line ${i + 1}: ${qty} x ${pounds(unit)} is ${pounds(Math.round(qty * unit))}, but the invoice says ${pounds(net)}.`, { line: i + 1 });
    if (!VAT_RATES.includes(rate) && l.vatRate !== "exempt") add("ask", "odd-vat-rate", `Line ${i + 1} charges VAT at ${l.vatRate}%. UK rates are 20%, 5% and 0%.`, { line: i + 1 });
    netSum += net;
    const r = l.vatRate === "exempt" ? 0 : rate;
    vatSum += Math.round((net * r) / 100);
    byRate.set(r, (byRate.get(r) || 0) + net);
  });
  for (const [r, n] of byRate) vatRounded += Math.round((n * r) / 100);
  // Many small invoices print no subtotal: code works it out from the lines (never a model).
  const net = toPence(inv.net) ?? (lines.length && !bad ? netSum : null), vat = toPence(inv.vat), gross = toPence(inv.gross);
  if (net == null || vat == null || gross == null) add("ask", "missing-totals", "The net, VAT or total can't be read.");
  else {
    if (!bad && lines.length && Math.abs(net - netSum) > 1) add("hold", "net-sum", `The lines add up to ${pounds(netSum)}, but the invoice says ${pounds(net)} before VAT.`);
    // HMRC lets a supplier round VAT per line or on the total: accept either, to the penny for each line.
    const slack = Math.max(1, lines.length);
    if (!bad && lines.length && Math.abs(vat - vatSum) > slack && Math.abs(vat - vatRounded) > slack) {
      add("hold", "vat-sum", `VAT should be ${pounds(vatRounded)} on these lines, but the invoice charges ${pounds(vat)}.`, { overchargePence: vat - vatRounded });
    }
    if (Math.abs(net + vat - gross) > 1) add("hold", "gross-sum", `${pounds(net)} plus ${pounds(vat)} VAT is ${pounds(net + vat)}, but the invoice asks for ${pounds(gross)}.`, { overchargePence: gross - net - vat });
    if (ctx.approvalLimit != null && gross > toPence(ctx.approvalLimit)) add("ask", "over-limit", `${pounds(gross)} is over your approval limit of ${pounds(toPence(ctx.approvalLimit))}. It needs the owner's OK.`);
  }

  // 5. VAT number.
  const vatNo = normaliseVat(inv.supplier?.vatNumber);
  if (vat > 0 && !vatNo) add("hold", "vat-without-number", "The invoice charges VAT but gives no VAT number. Only a VAT-registered business may charge VAT.");
  if (vatNo && !vatNumberValid(vatNo)) add("hold", "vat-number-invalid", `${vatNo} is not a valid UK VAT number (it fails HMRC's check digits).`);
  if (vatNo && known?.vatNumber && normaliseVat(known.vatNumber) !== vatNo) add("hold", "vat-number-changed", `The VAT number differs from the one on file for ${known.name}.`);

  // 6. Duplicates.
  const history = known?.invoices || [];
  const key = invoiceKey(inv.number);
  if (key && history.some((h) => invoiceKey(h.number) === key)) add("hold", "duplicate", `Invoice ${inv.number} from ${known.name} is already on file. Paying it again would pay twice.`);
  else if (gross != null) {
    const near = history.find((h) => toPence(h.gross) === gross && inv.date && h.date && Math.abs(days(inv.date, h.date)) <= LIMITS.nearDuplicateDays);
    if (near) add("ask", "near-duplicate", `Same total as invoice ${near.number} from ${near.date}, under a new number. Check it isn't the same work billed twice.`);
  }

  // 7. Quote or purchase order.
  const quote = inv.poRef && (ctx.quotes || []).find((q) => invoiceKey(q.ref) === invoiceKey(inv.poRef));
  if (inv.poRef && !quote) add("ask", "unknown-quote", `The invoice names quote ${inv.poRef}, which isn't on file.`);
  if (quote) {
    if (known && quote.supplierId && quote.supplierId !== known.id) add("hold", "quote-other-supplier", `Quote ${quote.ref} was from a different supplier.`);
    lines.forEach((l, i) => {
      const item = quote.items.find((q) => (l.code && q.code && q.code === l.code) || nameKey(q.description) === nameKey(l.description));
      const unit = toPence(l.unitPrice);
      if (!item) add("ask", "not-on-quote", `Line ${i + 1} ("${String(l.description).slice(0, 60)}") isn't on quote ${quote.ref}.`, { line: i + 1 });
      else if (unit != null && unit > toPence(item.unitPrice)) {
        const over = (unit - toPence(item.unitPrice)) * Number(l.qty ?? 1);
        add("ask", "above-quote", `Line ${i + 1}: ${pounds(unit)} each against ${pounds(toPence(item.unitPrice))} quoted, ${pounds(over)} more in all.`, { line: i + 1, overPence: over });
      } else if (item.qty != null && Number(l.qty ?? 1) > Number(item.qty)) add("ask", "more-than-quoted", `Line ${i + 1}: ${l.qty} billed against ${item.qty} quoted.`, { line: i + 1 });
    });
  }

  // 8. Dates.
  if (inv.date) {
    if (days(inv.date, today) > LIMITS.futureDays) add("ask", "future-date", `The invoice is dated ${inv.date}, after today.`);
    if (days(today, inv.date) > LIMITS.oldInvoiceDays) add("ask", "old-invoice", `The invoice is dated ${inv.date}, over a year ago.`);
    if (inv.dueDate && days(inv.dueDate, inv.date) < 0) add("ask", "due-before-issued", "The due date is before the invoice date.");
  } else add("ask", "no-date", "The invoice has no date.");
  if (!key) add("ask", "no-number", "The invoice has no invoice number.");

  findings.sort((a, b) => RANK[b.level === "note" ? "pay" : b.level] - RANK[a.level === "note" ? "pay" : a.level]);
  const verdict = findings.reduce((v, f) => (f.level in RANK ? stricter(v, f.level) : v), "pay");
  return { verdict, findings, supplierId: known?.id || null, grossPence: gross, hasNotes: notes.trim().length > 0 };
}
