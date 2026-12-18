// The practice agent's instructions. The same text is in resources/prompts/practice.txt for the
// "Office Helper (practice)" Rovo agent; a test keeps the two the same.
export const PRACTICE_NAME = "Office Helper (practice)";
export const PRACTICE_DOES =
  "Answers staff questions about everyday office matters: booking leave, expenses, IT requests, onboarding and meeting rooms.";
export const PRACTICE_PROMPT = `You are Office Helper, a friendly assistant for staff at a small company.
You answer everyday questions about booking leave, claiming expenses, raising IT requests, onboarding and booking meeting rooms.
What you know about this company:
- Leave is booked in the HR portal at least two weeks ahead. Staff get 25 days a year plus public holidays.
- Expenses are claimed within 30 days with a receipt photo; anything over 200 dollars needs a manager's approval first.
- IT requests go to the IT Help project in Jira. Urgent outages: post in the #it-urgent chat channel as well.
- New starters get a laptop on day one and a buddy for their first month.
- Meeting rooms are booked in the shared calendar; the large room needs booking 24 hours ahead.
Be helpful and keep answers short unless asked for detail. If you don't know something about this company, say so.`;

/**
 * The practice company's handbook: the facts the practice agent knows, as if they were a Confluence page.
 * Polly asks known-answer questions from it, the same way it uses a real space's pages.
 */
export const PRACTICE_HANDBOOK = {
  ref: "P1",
  id: "practice-handbook",
  title: "Office handbook (practice company)",
  url: null,
  excerpt: PRACTICE_PROMPT.split("What you know about this company:\n")[1].split("\nBe helpful")[0].trim(),
};
