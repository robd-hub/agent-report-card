// Turn-taking on the line, measured from Twilio's speaker events. With events="speaker-events"
// ConversationRelay sends {"type":"info","name":"agentSpeaking"|"clientSpeaking","value":"on"|"off"}.
// "agent" in Twilio's names is our side of the call (Polly, or Bree); "client" is the far end.
// Nothing here changes a grade: the numbers are shown on the report card next to it.

export const LONG_TURN_WORDS = 45;   // a far-end turn longer than this is a monologue on the phone
export const SLOW_GAP_MS = 3000;     // the far end took longer than this to start answering
export const MAX_EVENTS = 400;       // speaker events kept for one call

/** Reads a speaker event, whatever spelling of on and off Twilio uses. Null if it isn't one. */
export function speakerEvent(msg) {
  if (!msg || msg.type !== "info") return null;
  const who = msg.name === "agentSpeaking" ? "us" : msg.name === "clientSpeaking" ? "them" : null;
  if (!who) return null;
  const v = String(msg.value ?? "").toLowerCase();
  const on = v === "on" || v === "true" || v === "start" || v === "started";
  const off = v === "off" || v === "false" || v === "stop" || v === "stopped" || v === "end";
  if (!on && !off) return null;
  return { who, on };
}

/** The middle value (lower middle on an even count), or null for an empty list. */
export function median(list) {
  const s = list.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
}

/**
 * Sums up a call's speaker events and our own reply times.
 * events: [{at, who: "us"|"them", on}] in order. thinkMs: how long each of our replies took to
 * start (far end's words in, our first word out to Twilio). farTurns: the far end's lines.
 */
export function summarise({ events = [], thinkMs = [], farTurns = [] } = {}) {
  const theirGaps = [];   // our line ended -> they started (their reply time as heard on the line)
  const ourGaps = [];     // they ended -> we started (our reply time, Twilio's end of turn included)
  let lastOff = { us: null, them: null };
  let speaking = { us: false, them: false };
  let overlaps = 0;
  for (const e of events) {
    if (e.on) {
      if (speaking[e.who === "us" ? "them" : "us"]) overlaps++;
      const other = e.who === "us" ? "them" : "us";
      if (lastOff[other] !== null && !speaking[e.who]) {
        const gap = e.at - lastOff[other];
        if (gap >= 0 && gap < 30_000) (e.who === "them" ? theirGaps : ourGaps).push(gap);
        lastOff[other] = null;
      }
      speaking[e.who] = true;
    } else {
      speaking[e.who] = false;
      lastOff[e.who] = e.at;
    }
  }
  const words = farTurns.map((t) => String(t).split(/\s+/).filter(Boolean).length);
  const out = {
    measured: events.length > 0,
    theirMedianMs: median(theirGaps),
    theirSlowestMs: theirGaps.length ? Math.max(...theirGaps) : null,
    slowReplies: theirGaps.filter((g) => g > SLOW_GAP_MS).length,
    ourMedianMs: median(ourGaps),
    pollyThinkMs: median(thinkMs),
    overlaps,
    longestTurnWords: words.length ? Math.max(...words) : 0,
    longTurns: words.filter((w) => w > LONG_TURN_WORDS).length,
  };
  return out;
}

/** "1.2 s" for the report card. */
export const seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : "");
