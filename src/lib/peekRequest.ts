/**
 * Checks by plain code on the request a Polly Peek or Deep Peek is about to send to a tool server (1 Jan 2027).
 *
 * The question writer is told these rules (REAL_REQUEST_RULE in src/lib/lite.ts), but being told is not being held to
 * them. Of the 228 core checks failed in December's two big Deep Peek runs, 13 had asked about example.com, and a few about a
 * stay that was over or for a summary or comparison that one raw tool reply can't be.
 */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = `(${MONTHS.join("|")})`;

const PLACEHOLDER = /\bexample\.(com|org|net|edu)\b|\b(your|my)[-_ ]?(domain|company|website|site|api[-_ ]?key)\b(?=\.|["'\s]*$)|\bYOUR_[A-Z_]+\b|\bplaceholder\b|\blorem ipsum\b|^<[^<>]+>$/im;

/** Requests for something booked or planned ahead, where a date that has passed has no right answer. */
const AHEAD = /\b(hotels?|flights?|check[-_ ]?(in|out)|book(ing)?s? (a|an|for)|reserv(e|ation)s?|itinerar(y|ies)|forecasts?|upcoming|depart(ure|ing|s)?|nights|concerts?|things to do)\b/i;

/** Work one raw tool reply can't do, unless the tool says it does it. */
const WRITING = /(?:^|[.,;:?] ?|\b(?:and|then|or|to) )(summar|compar|explain|recommend|analy)(?:i[sz]e|e|y[sz]e)?\b|\bhow\b.*\b(compar)es?\b/i;

/** The dates a text names, as YYYY-MM-DD. A month without a day counts as its last day. */
export function datesIn(text: string): string[] {
  const out = [...text.matchAll(/\b(20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/g)].map((m) => m[0]);
  const add = (year: string, month: string, day: string) => out.push(`${year}-${String(MONTHS.indexOf(month.toLowerCase()) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`);
  let rest = text.replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH},? (20\\d\\d)\\b`, "gi"), (_, d, m, y) => (add(y, m, d), " "));
  rest = rest.replace(new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?,? (20\\d\\d)\\b`, "gi"), (_, m, d, y) => (add(y, m, d), " "));
  for (const m of rest.matchAll(new RegExp(`\\b${MONTH},? (20\\d\\d)\\b`, "gi"))) add(m[2], m[1], "31");
  return out;
}

/**
 * Why a request would be unfair to ask, in words the writer can act on, or null when it is fine. `tools` is the name and
 * description of the tool (or tools) it is for.
 */
export function requestProblem(request: string, args: Record<string, unknown>, tools: string, now: Date): string | null {
  const values = Object.values(args).map((v) => (typeof v === "string" ? v : JSON.stringify(v) ?? ""));
  if ([request, ...values].some((v) => PLACEHOLDER.test(v))) return "it uses a placeholder such as example.com instead of something real";
  const asked = `${request}\n${JSON.stringify(args)}`;
  const today = now.toISOString().slice(0, 10);
  const last = datesIn(asked).sort().at(-1);
  // Word breaks don't fall at "_", so check_in and get_hotels are read as words.
  if (last && last < today && !/\b(histor|past|archive)/i.test(asked + tools) && AHEAD.test(`${asked}\n${tools.split("\n").length > 1 ? "" : tools}`.replace(/_/g, " "))) return `it asks about something planned ahead on a date that has passed (today is ${today})`;
  const told = tools.toLowerCase();
  const verb = request.match(WRITING);
  if (verb && !told.includes((verb[1] ?? verb[2]).toLowerCase())) return "it asks for a summary, comparison, explanation, recommendation or analysis, which none of the tools says it gives; ask only for facts one call returns";
  return null;
}

/** What a Peek marks by when the writer's own description held a remembered value. */
export const PLAIN_CRITERIA = "The result holds the facts the request asks for, about the thing it names.";

/**
 * The writer's description of a good result, or PLAIN_CRITERIA when it names a figure or a name that is in neither the
 * request nor the tools. Nobody looks such a value up for a Peek, so it came from the model's memory and can't be marked by.
 */
export function withoutMemory(criteria: string, known: string): string {
  const source = known.toLowerCase();
  const figures = criteria.match(/\d[\d.,:/-]*\d|\d/g) ?? [];
  // Names: capitalised words that don't start a sentence.
  const names = [...criteria.matchAll(/(?<=[\p{L}\d,;:)"'(] ?["'(]?)(?<![.!?]["')]? ?["'(]?)\b\p{Lu}[\p{L}\d-]+/gu)].map((m) => m[0]);
  return [...figures, ...names].every((v) => source.includes(v.toLowerCase())) ? criteria : PLAIN_CRITERIA;
}
