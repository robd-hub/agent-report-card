/**
 * Tells our own failures (the SERV account that picks tools and judges answers is out of credit
 * or down) from the graded agent's. On 18 Dec 2026 SERV refused every call with a 402 and the
 * reply told the buyer that the agent "didn't answer", which was wrong and unfair to it.
 */
import { servChat, servConfigured } from "./serv";

/**
 * Errors thrown by src/lib/serv.ts itself, never text a graded agent sent back. The message can
 * start a line, follow a colon, or sit in brackets: a Peek's judge failure reads "The judge
 * couldn't score this one (SERV Reasoning returned 402 ...)", and before 29 Dec 2026 that slipped
 * through and was published as "Couldn't check" instead of being dropped.
 */
const OUT_OF_CREDIT = /(?:^|: |Error: |\()SERV Reasoning returned 402\b/m;
const OWN = /(?:^|: |Error: |\()(?:SERV Reasoning (?:returned \d{3}|could not be reached)|SERV_API_KEY is not set|SERV check did not return JSON|The test driver (?:didn't choose|chose) a tool)/m;

export type OwnFault = "out-of-credit" | "backend";

/** Reads the grader's error lines ("task-1: ..."): ours, or null when the agent itself failed. */
export function ownFault(errors: string): OwnFault | null {
  return OUT_OF_CREDIT.test(errors) ? "out-of-credit" : OWN.test(errors) ? "backend" : null;
}

/** The same for a Polly Peek, read from the tasks it couldn't score. */
export function peekFault(tasks: { score: number | null; summary: string }[]): OwnFault | null {
  return ownFault(tasks.filter((t) => t.score === null).map((t) => t.summary).join("\n"));
}

/**
 * Whether a Polly Peek or Deep Peek was spoiled by us rather than the server: SERV failed, or the task writer, the driver or
 * the judge gave nothing usable. Such a result is never saved, sent or shown as the server's (rulebook 4.6). Reads only
 * the lines our own code writes for a check that has no score.
 */
export function peekOurs(lines: string[]): OwnFault | null {
  const text = lines.join("\n");
  if (/SERV Reasoning returned (401|402|403)\b/.test(text)) return "out-of-credit";
  return /SERV Reasoning (returned \d{3}|could not be reached)|SERV_API_KEY is not set|SERV's reply was empty|We couldn't write (a task|the checks)|The judge('s score didn't| couldn't score| gave no score)|The test driver |The lite check used up/.test(text) ? "backend" : null;
}

/** What a buyer is told; says plainly whose fault it was, with no account details. */
export function ownFaultReply(agentName: string, fault: OwnFault): string {
  return (
    `We couldn't grade ${agentName} because of a problem on our side: ` +
    (fault === "out-of-credit" ? "the service we use to run and judge the tests was out of credit. " : "the service we use to run and judge the tests failed. ") +
    `This says nothing about ${agentName}, no grade was given and nothing was published.`
  );
}

/**
 * True when SERV refuses a tiny call for lack of credit. Asked before a hire is started, so we
 * don't take on a test we can't run. Any other error is left for the test itself to meet.
 * It only sees an empty account: a nearly empty one can still run dry partway.
 */
export async function outOfCredit(chat: typeof servChat = servChat): Promise<boolean> {
  if (chat === servChat && !servConfigured()) return false;
  try {
    await chat("Reply with OK.", "OK?", undefined, { maxTokens: 256 });
    return false;
  } catch (e) {
    return ownFault((e as Error).message) === "out-of-credit";
  }
}
