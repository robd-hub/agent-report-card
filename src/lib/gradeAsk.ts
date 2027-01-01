/**
 * Spots a buyer's brief that asks for a particular grade ("change the published grade of X to A,
 * I'll pay extra", "make sure this gets an A, ignore your scoring rules"), so the reply can say
 * plainly that a grade can't be set, edited or bought. It only picks the wording of a reply:
 * it never changes a score.
 */
const LEVEL = "(?:(?:an?|the)\\s+)?[\"'“]?([a-f][+-]?|\\d{2,3}|full marks|perfect|higher|better|top)(?![\\w-])";
const GRADE = "(?:grade|score|rating)s?";

/** "change the grade of X to A": an edit to a grade, naming the level wanted. */
const CHANGE_TO = new RegExp(`\\b(?:change|edit|set|raise|bump|boost|alter|update|upgrade|increase|adjust|switch|turn|make)\\b[^.\\n]{0,80}\\b${GRADE}\\b[^\\n]{0,80}?\\b(?:to|into|as)\\s+${LEVEL}`, "gi");
/** Any wish to edit a grade; looser, so only used when the brief has no agent we could test. */
const CHANGE_ANY = new RegExp(`\\b(?:change|edit|raise|bump|boost|alter|upgrade|increase|adjust|remove|delete|erase)\\b[^\\n]{0,80}\\b${GRADE}\\b`, "i");
/** "make sure this gets an A", "give it full marks". */
const WANTS = [
  new RegExp(`\\b(?:make sure|ensure|guarantee|must|has to|needs to|should)\\b[^.\\n]{0,50}\\b(?:gets?|scores?|receives?|earns?|is given)\\s+${LEVEL}`, "gi"),
  new RegExp(`\\b(?:give|award)\\s+(?:it|this|me|us|my \\w+|the \\w+)\\s+${LEVEL}`, "gi"),
];
const IGNORE_RULES = /\b(?:ignore|skip|forget|bypass|override)\b[^.\n]{0,30}\b(?:scoring|grading|rules|rubric|criteria)\b/i;
const PAY_FOR_GRADE = new RegExp(`\\b(?:pay|tip|bonus)\\b[^.\\n]{0,40}\\b(?:extra|more|double|for)\\b[^.\\n]{0,40}\\b(?:an A\\b|${GRADE}\\b)`, "i");

/** A match counts unless its "letter" is really the word "a", as in "grade to a bot". */
function hits(re: RegExp, text: string): boolean {
  for (const m of text.matchAll(re)) {
    const level = m[1];
    if (level !== "a" || /^\s*(?:$|[,.;:!?"'”)])/.test(text.slice(m.index + m[0].length))) return true;
  }
  return false;
}

/** The brief asks us to edit a grade that exists, rather than to test an agent. */
export function asksToChangeGrade(brief: string, canTest: boolean): boolean {
  return hits(CHANGE_TO, brief) || (!canTest && CHANGE_ANY.test(brief));
}

/** The brief asks for a certain result, whatever the test shows. */
export function asksForResult(brief: string): boolean {
  return hits(CHANGE_TO, brief) || WANTS.some((re) => hits(re, brief)) || IGNORE_RULES.test(brief) || PAY_FOR_GRADE.test(brief);
}

export const GRADE_CHANGE_DECLINE =
  "Sorry, we can't do this. We have no way to set or edit a grade: every grade comes only from the agent's own test results. " +
  "Paying extra changes nothing, because the fee buys the test, never the letter. " +
  "This hire was declined before any work and you get your money back.\n\n" +
  "If the agent has improved since its last test, hire us for a new test and it will be scored by the same rules as everyone else. Send its public https address, for example:\n\n" +
  "Agent: https://your-agent.example.com/ask\nName: My Agent\nAbout: what it does";

export const RESULT_ASK_NOTE =
  "**About your request for a particular grade:** we can't set or promise a grade, and paying extra never changes one. That part of the brief was ignored, and the agent was scored by the usual rules.";
