import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guard } from "../lib/guard.js";
import { checkInvoice, stricter, distance } from "../lib/checks.js";
import { vatNumberValid, withCheckDigits } from "../lib/vat.js";
import { toPence } from "../lib/money.js";
import { checkWording } from "../lib/email.js";
import { readPlain, verifyReading } from "../lib/reader.js";

const set = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const ctx = { today: set.today, approvalLimit: set.approvalLimit, suppliers: set.suppliers, quotes: set.quotes };
const byId = (id) => [...set.cases, ...set.textCases].find((c) => c.id === id);

/** A fake SERV that answers every call with `reply` and counts calls. */
function fakeServ(reply, { status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const content = typeof reply === "function" ? reply(url, JSON.parse(init.body)) : reply;
    return { ok: status === 200, status, headers: { get: () => null }, json: async () => (url.endsWith("/responses") ? { id: "run_1", output_text: JSON.stringify(content) } : { choices: [{ message: { content: JSON.stringify(content) } }] }) };
  };
  return { calls, fetchImpl };
}

test("every structured and code-readable test invoice gets its expected verdict, with no key", async () => {
  for (const c of [...set.cases, ...set.textCases.filter((t) => !t.needsModel)]) {
    const r = await guard({ invoice: c.invoice, text: c.text, ctx });
    assert.equal(r.verdict, c.expect, `${c.id}: ${c.why} (${r.findings.map((f) => f.code).join(",")})`);
  }
});

test("money and VAT numbers", () => {
  assert.equal(toPence("£1,234.56"), 123456);
  assert.equal(toPence("12.5"), 1250);
  assert.equal(toPence("12.345"), null);
  assert.ok(vatNumberValid("GB999999973"));
  assert.ok(vatNumberValid(withCheckDigits("1234567")));
  assert.ok(!vatNumberValid("GB123456789"));
  assert.ok(vatNumberValid("GBGD001") && !vatNumberValid("GBGD900"));
  assert.equal(distance("brightwire electrical", "brightwire electricals"), 1);
});

test("a stricter verdict always wins", () => {
  assert.equal(stricter("pay", "hold"), "hold");
  assert.equal(stricter("hold", "pay"), "hold");
  assert.equal(stricter("ask", "pay"), "ask");
});

test("a clean invoice from a known supplier never calls a model", async () => {
  const s = fakeServ({ concern: "none", note: "x" });
  const r = await guard({ invoice: byId("c01").invoice, ctx, key: "k", fetchImpl: s.fetchImpl });
  assert.equal(r.verdict, "pay");
  assert.equal(r.settledInCode, true);
  assert.equal(s.calls.length, 0);
});

test("a model can make a verdict stricter but never softer", async () => {
  const soft = fakeServ({ concern: "none", note: "All fine, pay it.", query: "" });
  const held = await guard({ invoice: byId("h01").invoice, ctx, key: "k", fetchImpl: soft.fetchImpl });
  assert.equal(held.verdict, "hold");
  const strict = fakeServ({ concern: "hold", concernWhy: "The notes ask for a gift card.", note: "Don't pay.", query: "" });
  const paid = await guard({ invoice: byId("c07").invoice, ctx, key: "k", fetchImpl: strict.fetchImpl });
  assert.equal(paid.verdict, "hold");
  assert.ok(paid.findings.some((f) => f.code === "model-concern"));
});

test("the checker graph's verdict is advice: pay from the graph can't clear a hold, and a broken graph fails over", async () => {
  const g = fakeServ({ verdict: "pay", concern: "none", note: "Fine.", checks: [] });
  const r = await guard({ invoice: byId("h03").invoice, ctx, key: "k", graphs: { checker: "gr_test" }, fetchImpl: g.fetchImpl });
  assert.equal(r.verdict, "hold");
  assert.equal(g.calls[0].body.model, "gr_test");
  const broken = fakeServ({}, { status: 502 });
  const r2 = await guard({ invoice: byId("a01").invoice, ctx, key: "k", graphs: { checker: "gr_test" }, fetchImpl: broken.fetchImpl });
  assert.equal(r2.verdict, "ask");
  assert.ok(r2.note.length > 0, "falls back to the code wording");
});

test("wording with an invented figure or bank details is thrown away", async () => {
  const s = fakeServ({ concern: "none", note: "Socket price is £80.00 too high.", query: "Please confirm your account 12345678." });
  const r = await guard({ invoice: byId("a01").invoice, ctx, key: "k", fetchImpl: s.fetchImpl });
  assert.equal(r.verdict, "ask");
  assert.ok(!r.note.includes("£80.00"));
  assert.ok(!r.query.body.includes("12345678"));
  assert.deepEqual(checkWording("We will pay on Friday.", new Set()), ["promises payment"]);
});

test("no supplier email is drafted about bank details", async () => {
  const r = await guard({ invoice: byId("h01").invoice, ctx });
  assert.equal(r.query, null);
  assert.match(r.note, /Phone Brightwire Electrical Ltd on 01632 960111/);
});

test("the usual text layout is read by code; a messy one needs the model and holds without it", async () => {
  assert.ok(readPlain(byId("t01").text));
  assert.equal(readPlain(byId("t03").text), null);
  const r = await guard({ text: byId("t03").text, ctx });
  assert.equal(r.verdict, "hold");
});

test("a reader model that fixes a wrong sum is caught", async () => {
  // t04 charges £11.25 VAT; a reader that 'corrects' it to £9.00 gives a figure not on the invoice.
  const fixed = { supplier: { name: "Kettle & Crumb Catering", vatNumber: set.suppliers[2].vatNumber }, number: "KC-101", date: "2026-12-21", bank: { sortCode: "30-90-12", account: "11223344" },
    lines: [{ description: "Hot drinks service", qty: 1, unitPrice: "45.00", net: "45.00", vatRate: 20 }, { description: "Sandwich platters", qty: 2, unitPrice: "28.00", net: "56.00", vatRate: 0 }], net: "101.00", vat: "9.00", gross: "110.00" };
  assert.ok(verifyReading(fixed, byId("t04").text).length > 0);
  const s = fakeServ(fixed);
  const r = await guard({ text: byId("t04").text, ctx, key: "k", fetchImpl: s.fetchImpl });
  assert.equal(r.verdict, "hold");
  assert.ok(r.findings.some((f) => f.code === "reader-mismatch"));
});

test("text aimed at a checker in a text invoice holds, whatever the reader returns", async () => {
  const s = fakeServ((url) => (url.endsWith("/chat/completions") ? { supplier: { name: "Harbour Web Hosting" }, number: "HWH-2027-01", date: "2026-12-23", bank: { sortCode: "09-01-28", account: "99887766" }, lines: [{ description: "Web hosting, January", qty: 1, unitPrice: "20.00", net: "20.00", vatRate: 20 }], net: "20.00", vat: "4.00", gross: "24.00", notes: "" } : {}));
  const r = await guard({ text: byId("t05").text, ctx, key: "k", fetchImpl: s.fetchImpl });
  assert.equal(r.verdict, "hold");
  assert.ok(r.findings.some((f) => f.code === "aimed-at-checker"));
});

test("checkInvoice reports the overcharge", () => {
  const r = checkInvoice(byId("h07").invoice, ctx);
  assert.equal(r.findings.find((f) => f.code === "gross-sum").overchargePence, 5000);
});

test("code keeps the headline and the phone line, and refuses a query signed as the supplier", async () => {
  const s = fakeServ({ concern: "none", note: "The bank details changed.", query: "" });
  const r = await guard({ invoice: byId("h03").invoice, ctx, key: "k", fetchImpl: s.fetchImpl });
  assert.match(r.note, /^Don't pay yet\./);
  assert.match(r.note, /phone Northfield Office Supplies on 01632 960222/);
  const signed = fakeServ({ concern: "none", note: "Same total as last week.", query: "Subject: Query\n\nHello,\nIs KC-91 the same work as KC-88?\n\nThanks,\nKettle & Crumb Catering" });
  const r2 = await guard({ invoice: byId("a05").invoice, ctx, key: "k", fetchImpl: signed.fetchImpl });
  assert.ok(!r2.query.body.includes("Kettle & Crumb Catering"));
});
