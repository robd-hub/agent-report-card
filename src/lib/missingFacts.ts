/**
 * Which looked-up facts are nowhere in a tool server's answer (rulebook 4.11).
 *
 * On 30 Dec 2026 Google's docs server returned nothing about Firestore's size limit, and one judge still gave 100, "1 MiB"
 * and all: it had read the right answer in the marking and taken it for the server's. A text search can't be fooled that
 * way. It only ever warns: a fact may be written in a form this doesn't know, so the judges still decide.
 */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The numbered facts of a "Checked right answer: (1) ...; (2) ..." marking. Empty for any other marking. */
export function listedFacts(criteria: string): string[] {
  const list = criteria.match(/^Checked right answer:([\s\S]*?)\.?\s*Full marks/)?.[1];
  return list ? list.split(/;?\s*\(\d{1,2}\)\s+/).map((f) => f.trim()).filter(Boolean) : [];
}

/**
 * Words that say nothing alone. "Europe (Stockholm)" once passed on any "Europe", so our tester stopped looking for the
 * four launch Regions of an AWS service (30 Dec 2026).
 */
const SHARED = /^(north|south|east|west|central|northeast|northwest|southeast|southwest|europe|asia|pacific|africa|america|middle|canada|region|point|http|https|html|json|cloud|service)$/i;

/**
 * A number and its word must stand in one sentence. "...can access files. `maxItems: 500`" about something else once passed
 * for a limit of 500 files, and both judges gave full marks for a fact that wasn't there (1 Jan 2027).
 */
const SAME_SENTENCE = "(?:(?![.;!?]\\s)[^\\d])";

/**
 * A fact listed under a question, "What opens a condition: {#if ...}", is its value alone. The question is ours, and its
 * "What" was once the word looked for: a server that showed the syntax got 0, and any page with a "What" on it would have
 * passed (1 Jan 2027).
 */
const ASKED = /^(?:(?:in|on|at|by|for|from|to|with|since|until|after|before|under) )?(?:what|which|who|whose|whom|when|where|why|how|is|are|was|were|does|do|did|can|must|should|has|have)\b[^:]*(?::[^\s:][^:]*)*: /i;
const told = (fact: string) => fact.replace(ASKED, "");

/** How shops write each currency beside a price. */
const MONEY: Record<string, string> = { SEK: "kr|:-|,-", NOK: "kr|:-|,-", DKK: "kr|:-|,-", EUR: "€", GBP: "£", USD: "\\$", AUD: "\\$", PLN: "zł" };

/**
 * A price, "one tube, in SEK: 89", needs its currency beside it. On 1 Jan 2027 an 89 that was a price difference and a 75
 * inside a picture's address passed for two prices a shopping server hadn't shown, so our tester stopped looking.
 */
function priceSigns(fact: string): RegExp[] | null {
  const [, code, n] = fact.match(/\bin ([A-Z]{3}): (\d[\d,.]*\d|\d)$/) ?? [];
  if (!code || !(code in MONEY)) return null;
  const [whole, part] = n.replace(/,/g, "").split(".");
  const number = whole.replace(/\B(?=(\d{3})+$)/g, "[,.\\s]?") + (part ? `[.,]${part.replace(/0+$/, "")}0*` : "(?:[.,]00?)?");
  const alone = `(?<![\\d.,])${number}(?!\\d|[.,]\\d)`;
  const mark = `(?:${code}|${MONEY[code]})`;
  return [
    new RegExp(`${alone}\\s?${mark}`, "i"),
    new RegExp(`(?:${code}|${MONEY[code]})\\.?\\s?${alone}`, "i"),
    // "price":89,"currency":"SEK", and never one whose own currency is another.
    new RegExp(`"(?:item_?|unit_?|sale_?|regular_?|low_?)?(?:price|amount|value)"\\s?:\\s?"?${alone}"?(?![^{}]{0,60}"[a-z_]*currency"\\s?:\\s?"(?!${code}))`, "i"),
  ];
}

/** Patterns of which one is enough to say the fact is there. Empty when it has nothing a text search can look for. */
function signs(listed: string): RegExp[] {
  const fact = told(listed);
  const price = priceSigns(fact);
  if (price) return price;
  const out: RegExp[] = [];
  let rest = fact;
  // Dates, in the ways pages write them, "11-Jan-2021" too. The day and month must be there, not only the year.
  const month = `(${MONTHS.join("|")})`;
  rest = rest.replace(new RegExp(`(?:(\\d{1,2})\\s+)?${month}(?:\\s+(\\d{1,2}),)?\\s+(\\d{4})`, "gi"), (_m, before, name, after, year) => {
    const m = MONTHS.indexOf(String(name).toLowerCase()) + 1;
    const day = Number(before ?? after) || 0;
    const mm = String(m).padStart(2, "0");
    const word = `${MONTHS[m - 1].slice(0, 3)}[a-z]*\\.?`;
    if (day) {
      const d = `0?${day}(?:st|nd|rd|th)?`;
      out.push(new RegExp(`\\b${d}[\\s-]+(?:of\\s+)?${word},?[\\s-]+${year}`, "i"), new RegExp(`\\b${word}[\\s-]+${d},?[\\s-]+${year}`, "i"), new RegExp(`${year}[-/.]?${mm}[-/.]?${String(day).padStart(2, "0")}`), new RegExp(`\\b0?(?:${m}[/.]0?${day}|${day}[/.]0?${m})[/.]${year}`));
    } else out.push(new RegExp(`\\b${word},?\\s+(?:\\d{1,2},?\\s+)?${year}`, "i"), new RegExp(`${year}[-/.]${mm}`));
    return " ";
  });
  // Codes such as ap-southeast-7.
  rest = rest.replace(/\b[a-z]+(?:-[a-z]+)+-\d+\b/g, (code) => (out.push(new RegExp(esc(code), "i")), " "));
  // Numbers, with the word after them when they are short: "6 KiB", "31 days". Digits inside names (S3, HTTP/3) say nothing.
  for (const m of rest.matchAll(/(?<![\p{L}\d/.,=-])(\d[\d,.]*\d|\d)(?:x(\d+))?\s*(\p{L}+)?/gu)) {
    const [, n, by, unit] = m;
    const digits = n.replace(/,/g, "");
    const number = /^\d+$/.test(digits) ? digits.replace(/\B(?=(\d{3})+$)/g, "[,\\s]?") : esc(n);
    // "£529" and "£529.00" are one price, so a whole number may end in .00, on the page or in the answer (1 Jan 2027).
    const alone = `(?<![\\d.,])${number}(?!\\d|[.,](?!00(?!\\d))\\d)`;
    if (by) out.push(new RegExp(`(?<!\\d)${n}\\s*(?:x|×|\\*)\\s*${by}(?!\\d)`, "i"));
    else if (digits.length > 3 || /\./.test(n) || !unit) out.push(new RegExp(alone));
    else {
      const stem = /^[kmgt]i?b$/i.test(unit) ? `${unit[0]}i?b(?!\\p{L})|${{ k: "kilo|kibi", m: "mega|mebi", g: "giga|gibi", t: "tera|tebi" }[unit[0].toLowerCase()]}` : esc(unit.slice(0, 3));
      const size = /^[kmgt]i?b$/i.test(unit);
      const gap = size ? "[\\s\\-]{0,2}" : `${SAME_SENTENCE}{0,30}?`;
      out.push(new RegExp(`${alone}${gap}(?:${stem})`, "iu"));
      // A table cell with just the number: its unit is in the heading above. "1" alone could be anything.
      if (digits.length > 1) out.push(new RegExp(`⟦${number}⟧`));
      // "vCPUs: 128".
      if (!size) out.push(new RegExp(`\\b(?:${stem})${SAME_SENTENCE}{0,30}${alone}`, "i"));
    }
  }
  if (out.length) return out;
  // Names: any one of them will do, but not a word that is in many of them.
  for (const m of fact.matchAll(/(?<!\p{L})\p{Lu}[\p{L}]{3,}/gu)) if (!SHARED.test(m[0])) out.push(new RegExp(esc(m[0]), "i"));
  return out;
}

/**
 * A range needs both its ends. "128 MB to 10,240 MB" of memory once passed on the 10,240 MB of /tmp storage alone, so our
 * tester stopped looking and AWS's Lambda answer went on without its memory (30 Dec 2026).
 */
function ends(listed: string): RegExp[][] {
  const fact = told(listed);
  const range = fact.match(/(\d[\d,.]*\s*\p{L}*)\s+to\s+(\d[\d,.]*\s*\p{L}*)/u);
  if (!range) {
    // Two names, "US East (N. Virginia) and US West (Oregon)", are two facts. Text with a number or a date stays whole.
    const parts = /\d/.test(fact) ? [] : fact.split(/\s+and\s+/).map(signs);
    return parts.length > 1 && parts.every((p) => p.length) ? parts : [signs(fact)];
  }
  // "between 512 and 10,240 MB": the first number goes without its unit.
  const [low, high] = [range[1], range[2]].map((r) => esc(r.match(/\d[\d,.]*/)![0]).replace(/,/g, ",?"));
  return [[...signs(range[1]), new RegExp(`(?<![\\d.,])${low}\\s?(?:\\p{L}{1,4}\\s)?\\D{1,8}${high}(?!\\d)`, "u")], signs(range[2])];
}

const COMMON = /^(the|and|for|with|from|values?|defaults?|maximum|minimum|largest|smallest|title|name|each|also|right|some|are|not)$/i;

const plainWords = (fact: string) => [...new Set((told(fact).toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => !COMMON.test(w)))];
/** Longer descriptions can be put in too many ways for a search, so those are left to the judges. */
const hasWords = (fact: string) => plainWords(fact).length > 0 && plainWords(fact).length <= 4;

/**
 * Where in an answer a looked-up fact can be read, likeliest first, so a cut never hides it from the judges
 * (src/lib/judgeView.ts). A place near a code the question names, such as `search_context_size`, comes before others.
 * Until 30 Dec 2026 only words of four letters or more with a digit or a capital were looked for, so "up to 100 domains"
 * and "low, medium and high" sat in a cut part, and Reppo marked OpenAI's docs server 45 for a complete answer.
 */
export function factPlaces(fact: string, prompt: string, output: string): number[] {
  const codes = [...new Set(prompt.match(/[A-Za-z]+(?:[_.][A-Za-z\d]+)+/g) ?? [])];
  const at: number[] = [];
  for (const s of signs(fact)) for (const m of output.matchAll(new RegExp(s.source, s.flags.includes("g") ? s.flags : `${s.flags}g`))) at.push(m.index!);
  if (!signs(fact).length) {
    // Plain words: a place where all of them stand close together.
    const words = plainWords(fact);
    const low = output.toLowerCase();
    if (words.length) for (let i = low.indexOf(words[0]); i >= 0; i = low.indexOf(words[0], i + 1)) if (words.every((w) => low.slice(Math.max(0, i - 150), i + 150).includes(w))) at.push(i);
  }
  /** Characters to the nearest such code, or 200 when none is that close. */
  const near = (i: number) => {
    const around = output.slice(Math.max(0, i - 200), i + 200);
    const mid = Math.min(i, 200);
    return Math.min(200, ...codes.flatMap((c) => [around.lastIndexOf(c, mid), around.indexOf(c, mid)].filter((x) => x >= 0).map((x) => Math.abs(x - mid))));
  };
  // A place inside a search our own driver typed isn't the server's.
  const typed = (i: number) => /^Tool `[^`\n]+` called with /.test(output.slice(output.lastIndexOf("\n", i) + 1));
  if (priceSigns(fact)) {
    // The same price can stand at another shop or on another product: the record that shares most words with the fact and
    // the question comes first.
    const words = (t: string) => [...new Set((t.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).filter((w) => !COMMON.test(w)))];
    const [label, asked] = [words(fact.replace(/, in [A-Z]{3}:.*$/, "")), words(prompt)];
    const last = (from: string, key: string) => [...from.matchAll(new RegExp(`"(?:${key})"\\s?:\\s?"((?:[^"\\\\]|\\\\.){1,200})"`, "g"))].at(-1)?.[1] ?? "";
    const fits = (i: number) => {
      const name = words(last(output.slice(Math.max(0, i - 3000), i), "name|title"));
      // In a record the shop stands just before its price, or just after it. Its longest word is the telling one.
      const shop = words(last(output.slice(Math.max(0, i - 100), i), "merchant|shop|seller|store") || (output.slice(i, i + 100).match(/"(?:merchant|shop|seller|store)"\s?:\s?"([^"]{1,200})"/)?.[1] ?? ""));
      const has = (w: string) => name.some((x) => x.startsWith(w));
      return 2 * label.filter(has).length + asked.filter(has).length + (asked.includes(shop.sort((a, b) => b.length - a.length)[0]) ? 5 : 0);
    };
    return at.filter((i) => !typed(i)).map((i) => ({ i, n: fits(i) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.i);
  }
  return at.filter((i) => !typed(i)).map((i) => ({ i, n: near(i) })).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.i);
}

/** The answer without what our own driver typed: a question repeated in a search is not a fact the server returned. */
export const returned = (output: string) => output.replace(/^Tool `[^`\n]+` called with .*$/gm, "").replace(/\\+u([\da-f]{4})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\+[nrt]/g, " ").replace(/<[^>]{1,200}>/g, " ").replace(/\|[\s*]*(\d[\d,.]*)[\s*]*(?=\|)/g, "| ⟦$1⟧ ").replace(/[\s\u00a0*_`|]+/g, " ");

/**
 * A fact is listed as "label: value", and the label is our own wording: "count property: size" is there when the page says
 * "a size property". Until 1 Jan 2027 the label's words had to be there too, so a right answer could be held to 49. A value
 * of one plain word must stand near a word of its label.
 */
function valueShown(fact: string, text: string): boolean {
  // The label of a question may hold a colon of its own.
  const cut = ASKED.test(fact) ? fact.length - told(fact).length - 2 : fact.indexOf(": ");
  if (cut < 0) return false;
  const value = returned(fact.slice(cut + 2)).trim().toLowerCase();
  if (!/\p{L}/u.test(value)) return false;
  const low = text.toLowerCase();
  const label = /^\p{L}+$/u.test(value) ? plainWords(fact.slice(0, cut)) : [];
  const word = (c: string | undefined) => !!c && /[\p{L}\d]/u.test(c);
  for (let i = low.indexOf(value); i >= 0; i = low.indexOf(value, i + 1)) {
    const end = i + value.length;
    if ((word(value[0]) && word(low[i - 1])) || (word(value.at(-1)) && word(low[end]))) continue;
    const near = low.slice(Math.max(0, i - 150), end + 150);
    if (!label.length || label.some((w) => near.includes(w))) return true;
  }
  return false;
}

/** The looked-up facts no part of a tool server's answer shows. Empty for other answers and other markings. */
export function missingFacts(criteria: string, output: string): string[] {
  if (!output.startsWith("Tool `")) return [];
  const text = returned(output);
  // A value that stands there word for word is there, symbols and all: "{:else if expression}". A number needs its unit.
  const wordForWord = (f: string) => !/\d/.test(f.slice(f.indexOf(": ") + 2)) && valueShown(f, text);
  // A fact of plain words, "low, medium and high", is there when its words stand together.
  return listedFacts(criteria).filter((f) => !wordForWord(f) && (signs(f).length ? ends(f).some((s) => !s.some((r) => r.test(text))) : hasWords(f) && !factPlaces(f, "", text).length && !valueShown(f, text)));
}

/** Words quoted on each side of a fact that was found. */
const QUOTE = 110;

/**
 * Said to every judge after the answer: which facts a text search found, in the answer's own words, and which it didn't.
 * On 2 Jan 2027 one judge gave 18 and 32 to answers that say "deprecated as of Kubernetes v1.21, and will be removed in
 * v1.25", because it had missed the line in 70,000 characters. Finding a word proves nothing alone, so the judge decides.
 */
export function missingNote(criteria: string, output: string, prompt = ""): string {
  if (!output.startsWith("Tool `")) return "";
  const gone = missingFacts(criteria, output);
  const found = listedFacts(criteria)
    .filter((f) => !gone.includes(f))
    .flatMap((f) => {
      const at = factPlaces(f, prompt, output)[0];
      return at === undefined ? [] : [`"${f}", at: "${output.slice(Math.max(0, at - QUOTE), at + QUOTE).replace(/\s+/g, " ").trim()}"`];
    });
  const notes = [
    ...(found.length ? [`a text search of the whole answer found words for ${found.join("; ")}. Read each quote: where it says the fact, the fact was returned, wherever in the answer it stands. Where it is about something else, look for the fact yourself.`] : []),
    ...(gone.length
      ? [`a text search of the whole answer, cut parts included, did not find ${gone.map((f) => `"${f}"`).join(" or ")}. You know the right answer only because the marking gives it. Count a fact as returned only if you can point to the words in the answer that say it, in whatever form. Otherwise it is missing.`]
      : []),
  ];
  return notes.map((n) => `\n\n[Note from the grader, not part of the answer: ${n}]`).join("");
}
