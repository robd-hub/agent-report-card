// Reading an invoice. A structured invoice (an e-invoice, or a form) needs no reading. A plain text
// invoice in the usual layout is read by code. Only a messy one goes to a model, and code then checks
// that every figure the model gives is really written on the invoice (verifyReading).

import { toPence } from "./money.js";
import { clean } from "./untrusted.js";

const field = (text, re) => text.match(re)?.[1]?.trim() || null;
const isoDate = (s) => {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); // UK order: day first
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};
const money = (s) => (s ? s.replace(/[£,\s]/g, "") : null);

/** The common layout: "Label: value" lines and "2 x Item @ £10.00 = £20.00 (20%)" item lines. */
export function readPlain(raw) {
  const { text } = clean(raw);
  const lines = [...text.matchAll(/^\s*([\d.]+)\s*x\s+(.+?)\s+@\s*£?([\d,]+\.\d{2})\s*=\s*£?([\d,]+\.\d{2})(?:\s*\((\d+)%\))?\s*$/gim)].map((m) => ({
    qty: Number(m[1]), description: m[2].trim(), unitPrice: money(m[3]), net: money(m[4]), vatRate: m[5] ? Number(m[5]) : 20,
  }));
  const inv = {
    supplier: {
      name: field(text, /^\s*(?:from|supplier)\s*:\s*(.+)$/im),
      vatNumber: field(text, /^\s*vat\s*(?:reg(?:istration)?\.?\s*)?(?:no\.?|number)\s*:\s*(.+)$/im),
      email: field(text, /^\s*email\s*:\s*(\S+@\S+)\s*$/im),
    },
    number: field(text, /^\s*invoice\s*(?:no\.?|number|#)\s*:\s*(\S+)/im),
    date: isoDate(field(text, /^\s*(?:invoice\s*)?date\s*:\s*(\S+)/im)),
    dueDate: isoDate(field(text, /^\s*due(?:\s*date)?\s*:\s*(\S+)/im)),
    poRef: field(text, /^\s*(?:quote|po|purchase order)\s*(?:ref|no\.?|number)?\s*:\s*(\S+)/im),
    bank: {
      sortCode: field(text, /^\s*sort\s*code\s*:\s*([\d -]+?)\s*$/im),
      account: field(text, /^\s*account\s*(?:no\.?|number)?\s*:\s*(\d[\d ]+?)\s*$/im),
    },
    lines,
    net: money(field(text, /^\s*(?:sub-?total|net)\s*:\s*(.+)$/im)),
    vat: money(field(text, /^\s*vat(?:\s*@\s*\d+%)?\s*:\s*(£?[\d,]+\.\d{2})\s*$/im)),
    gross: money(field(text, /^\s*(?:total(?:\s*due)?|amount due)\s*:\s*(.+)$/im)),
    notes: field(text, /^\s*notes?\s*:\s*([\s\S]+)$/im),
  };
  const complete = inv.number && inv.date && inv.lines.length && inv.net && inv.vat && inv.gross && inv.supplier.name;
  return complete ? inv : null;
}

const squash = (t) => String(t ?? "").replace(/(?<=\d)[ ,-](?=\d)/g, "");

/**
 * Every figure a model read must appear on the invoice. Returns the figures it couldn't find.
 * This is what stops a reader that invents a total, or quietly "fixes" a wrong sum.
 */
export function verifyReading(inv, rawText) {
  const t = squash(rawText).replace(/£/g, "");
  const missing = [];
  const has = (label, v) => {
    if (v == null || v === "") return;
    const s = squash(v);
    if (!t.includes(s)) missing.push(`${label} ${v}`);
  };
  const amount = (label, v) => {
    const p = toPence(v);
    if (p == null) return;
    const s = (p / 100).toFixed(2);
    if (!t.includes(s)) missing.push(`${label} ${s}`);
  };
  has("invoice number", inv.number);
  has("sort code", inv.bank?.sortCode);
  has("account", inv.bank?.account);
  has("VAT number", String(inv.supplier?.vatNumber ?? "").replace(/^GB/i, "").replace(/\s/g, ""));
  amount("net", inv.net); amount("VAT", inv.vat); amount("total", inv.gross);
  (inv.lines || []).forEach((l, i) => {
    amount(`line ${i + 1}`, l.net);
    // A unit price that isn't printed is fine only when it is simply the line divided by the quantity.
    const unit = toPence(l.unitPrice), net = toPence(l.net), qty = Number(l.qty ?? 1);
    if (!(unit != null && net != null && Math.abs(Math.round(qty * unit) - net) <= 1)) amount(`line ${i + 1} price`, l.unitPrice);
  });
  return missing;
}

/** Keep only the fields an invoice has, so a model reply can't add anything else. */
export function tidyInvoice(r = {}) {
  const s = (v, n = 200) => (typeof v === "string" ? v.trim().slice(0, n) : typeof v === "number" ? String(v) : null);
  return {
    supplier: { name: s(r.supplier?.name), vatNumber: s(r.supplier?.vatNumber, 20), email: s(r.supplier?.email, 120) },
    number: s(r.number, 40), date: isoDate(s(r.date, 20)), dueDate: isoDate(s(r.dueDate, 20)), poRef: s(r.poRef, 40),
    bank: { sortCode: s(r.bank?.sortCode, 12), account: s(r.bank?.account, 12) },
    lines: (Array.isArray(r.lines) ? r.lines : []).slice(0, 50).map((l) => ({
      description: s(l?.description), qty: Number(l?.qty ?? 1), unitPrice: s(l?.unitPrice, 20), net: s(l?.net, 20),
      vatRate: l?.vatRate === "exempt" ? "exempt" : Number(l?.vatRate ?? 20),
    })),
    net: s(r.net, 20), vat: s(r.vat, 20), gross: s(r.gross, 20), notes: s(r.notes, 2000),
  };
}
