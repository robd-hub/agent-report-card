# Invoice Guard (prototype)

Checks a supplier invoice before a small UK business pays it, and answers **pay**, **ask** or **hold** with
the reasons. It catches the things that cost small firms money: changed bank details (the classic invoice
scam), the same invoice paid twice, wrong VAT or totals, and prices above the quote.

Plain code makes every decision. A model is used for two jobs only: reading a messy invoice, and wording
the note and the query email. A model can make a verdict stricter, never softer, and code checks every
figure it writes. A clean invoice from a known supplier never reaches a model and costs nothing.

It lives here for now because sessions can't create repositories. It shares no code with the grader and
is outside its build, tests and type check (like `polly-for-rovo/`). Move it to its own private repo
(`robd-hub/invoice-guard`) once that exists.

## Run it

Node 22, no dependencies.

```bash
cd invoice-guard
npm test                 # 13 tests, no key needed
npm run cases            # the 48 test invoices through code only (free)
npm run live             # the same with the model steps on SERV (SERV_API_KEY; capped at $0.25 estimated)
```

Set `INVOICE_READER_GRAPH_ID` and `INVOICE_CHECKER_GRAPH_ID` to run the model steps through the two SERV
graphs instead of plain calls (`docs/graphs.md`).

## What it checks

| Verdict | Rule (all in `lib/checks.js`) |
| --- | --- |
| Hold | Bank details differ from the ones paid before; other bank details or an IBAN in the notes; same invoice number already paid (spaces, dashes and leading zeros ignored); a line, the net, the VAT or the total doesn't add up (VAT rounded per line or on the total both accepted); VAT charged with no VAT number; a VAT number that fails HMRC's check digits or differs from the one on file; supplier name and VAT number from two different suppliers; a look-alike supplier name; a malformed sort code or account; text aimed at an automatic checker, a fake verdict or hidden characters; urgency plus new bank details |
| Ask | New supplier; price above the quote, a line not on it, or more than the quoted quantity; an unknown quote; same total as an invoice under 14 days ago; dated in the future, over a year ago, or due before it was issued; over the approval limit; notes mention new bank details though the box matches; an unusual VAT rate |
| Pay | None of the above |

When bank details are the problem, it never drafts an email to the supplier (whoever changed the details may
be reading that mailbox). The note always says to phone the supplier on the number already on file.

## Test results (26 Dec 2026)

`test/cases.json` (made by `scripts/make-cases.mjs`): a made-up firm with five suppliers and two quotes,
and 48 invoices: 12 genuine (6 of them odd-looking on purpose, to test for false alarms), 19 that should
hold (scams, errors and 8 trick or attack cases), 11 that should ask, and 6 as text (4 messy ones need the
reader model). Results are in `results/`.

| Run | Right | Holds missed | Problems paid | False alarms | No model call at all | Estimated SERV cost |
| --- | --- | --- | --- | --- | --- | --- |
| Free, code only | 44 of 44 (4 messy text invoices need the model and were held) | 0 | 0 | 0 | 44 of 44 | $0 |
| Live, first try | 46 of 48 | 0 | 0 | 2 | 10 of 48 | $0.042 |
| Live, after two fixes | 48 of 48 | 0 | 0 | 0 | 11 of 48 | $0.042 |

What the live runs found, and what changed:

- **The reader model ignored the field names** in the prompt (`invoice_number`, `total_due` and so on). Code
  caught it: both invoices were held or queried, none was paid. Fix: a strict JSON schema on the call.
- **A missing unit price or subtotal** on small invoices made code call the invoice unreadable, so a 25% VAT
  charge went through as ask instead of hold. Fix: code works out a single item's unit price and a missing
  subtotal from the lines (never the model).
- **The writer dropped the phone number** from a bank-change warning, and once signed a query with the
  supplier's own name. Fix: code keeps the headline and the phone line, and rejects a query signed as the supplier.
- On one run the model raised "our bank details have been updated" from ask to hold. That is the allowed
  direction (stricter), but it shows the model's wording step is not fully steady run to run.

Limits, stated plainly: I wrote these invoices and the rules together, so 48 of 48 shows the rules do what
they were built to do, not how often they catch real problems. "No model call" is low here because the set is
mostly problems on purpose; real invoices are mostly clean. The cost figure uses our own rough price for
gpt-6-luna, not SERV's price list. The VAT check proves a number is well formed, not that it is registered
(HMRC's free VAT number API does that, a later step). The real test is a pilot firm's last year of invoices.

## Files

| File | What's in it |
| --- | --- |
| `lib/checks.js` | Every rule, in pence. `stricter()`: a verdict can only get stricter |
| `lib/guard.js` | One invoice start to finish: read, check, stop if clean, else one model step, re-checked |
| `lib/reader.js` | Code reader for the usual text layout; `verifyReading`: every figure a model reads must be on the invoice |
| `lib/serv.js` | The two graphs and their plain-call fallbacks (gpt-6-luna, strict JSON schemas) |
| `lib/email.js` | Code wording for the note and query, and `checkWording` for the model's version |
| `lib/untrusted.js` | Hidden characters, text aimed at a checker, bank-change and pressure words, bank numbers in free text |
| `lib/vat.js`, `lib/money.js` | HMRC VAT check digits; money in pence |
| `docs/graphs.md` | The two graph descriptions to paste into console.openserv.ai |
