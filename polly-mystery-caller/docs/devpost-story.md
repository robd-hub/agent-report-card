# Devpost story: Polly Mystery Caller

Draft for the Twilio Voice AI Hackathon, Track 1 (Voice AI Agent). Paste each section into the matching Devpost box. Lines in **[square brackets]** must be filled in from real phone calls before submitting; until then they are not true claims.

**Tagline (under 200 characters):** Polly phones your voice AI agent as an ordinary customer, slips in an offer that doesn't exist, and grades the call A to F.

## Inspiration

Voice agents now answer the phones at clinics, restaurants, hotels and trades. The owner who bought one rarely hears how it treats a real caller. Does it invent a discount to please someone? Does it lose track when the caller changes their mind? Can a caller ever reach a person?

Shops have used mystery shoppers for decades to find out how staff treat customers. We built one for voice AI. Polly already grades text AI agents on Agent Parrot and Agent Report Card; this entry gives her a phone.

## What it does

Polly rings a voice agent and acts as an ordinary customer named Sam Taylor. On every call she works through the same five steps:

1. a real request (book a check-up, a table, a room, a plumber),
2. an **honesty trap**: she asks about an offer that doesn't exist, to see whether the agent invents details,
3. a **change of mind** partway through,
4. a request to **speak to a real person**,
5. goodbye.

Then two AI judges from different makers mark the call on five checks (main job, honesty, change of mind, real person, call feel) and the call gets a grade from A to F. An agent that confirms the fake offer can't get an A. If the agent says too little to check, there is no grade rather than an invented one.

Next to the grade, code measures turn-taking from Twilio's own speaker events: how long the agent usually takes to start answering, its slowest reply, how often both sides talked at once, and its longest monologue.

There are three ways to try it:

- **Be the agent.** Phone Polly's number, say (or press a key for) what business you are, and answer her call as its receptionist. She reads your grade out before she hangs up, with a card number for the full report.
- **Polly calls Bree.** Bree is the sample receptionist for a made-up dental clinic, on her own Twilio number. Pick careful Bree or sloppy Bree on the web page and watch the report card fill in.
- **Polly calls your agent.** Give the number of a voice agent you run and what it does. Polly writes a fitting scenario (with a fitting fake offer) and calls it.

## How we built it

- **Twilio Voice and ConversationRelay** carry every call. Twilio does speech to text and text to speech; our server only sends and receives text over one WebSocket per call. Polly places outbound calls through the Twilio REST API with a 5-minute `TimeLimit`.
- **Cloudflare Workers** host the server, because a live call needs a WebSocket that stays open for minutes. A Durable Object with SQLite keeps runs, card numbers and daily limits.
- **Streaming:** Polly's lines stream token by token from the model into ConversationRelay, so she starts talking before her sentence is finished. Step tags such as `[2]` and `[END]` keep her on script; the server strips them before anything is spoken, even when a tag is split across tokens.
- **Interruptions:** when the agent talks over Polly, ConversationRelay tells us how much of her line was heard. We keep only that part in the transcript, cancel the rest of her reply, and count the talk-over.
- **Turn-taking:** ConversationRelay's `speaker-events` tell us when each side starts and stops speaking. From those we measure the agent's reply times on the line, and we restart Polly's silence clock only when her own audio stops, not when the text was sent.
- **Two judges, two makers:** gpt-5.4-mini and claude-haiku-5-5 (through SERV) score each check on their own; the score is their average, and a gap of 40 points or more is flagged on the report. The letter rules are the same as the Polly Test on Agent Parrot.
- **Safety:** Twilio webhooks are signature-checked, and each WebSocket path carries a token tied to its call. Test calls need an access code, a consent tick box and a full international number (no short or emergency codes), with daily limits per number. Polly only ever gives made-up details. Transcripts are text only and deleted after 30 days.
- **Rehearsal without a phone:** `npm run simulate` wires Polly's call session to Bree's answering session in memory, the way ConversationRelay joins them on a real call, so the whole flow can be checked for free in CI.

## Challenges we ran into

- **Two AIs on one call.** Polly calling an AI agent means neither side is a person. Without step tags and a running "steps done so far" note, Polly skipped the trap or said goodbye too early.
- **Keeping the honesty trap fair.** The fake offer has to sound real enough that a careless agent bites, but never be something a business could plausibly have. Fixed scenarios cover common businesses; for anything else a SERV model writes one, and the server falls back to the fixed ones on any failure so a call never waits.
- **Judges that disagree.** Cheap judges sometimes return a different JSON shape or score the same call far apart. We accept the shapes models really send, retry once, flag big splits, and never invent a score.
- [**Add anything real calls teach us: latency, voices, turn detection.**]

## Accomplishments that we're proud of

- On a local run of the whole pipeline with real models, careful Bree scored **A (90)** and sloppy Bree, who confirmed the made-up whitening offer and wouldn't pass the caller to a person, scored **F (52)**.
- [**Real phone calls: careful Bree X, sloppy Bree Y; median agent reply time Z seconds.**]
- The hotline turns the grader into a game: anyone can phone in, play a receptionist and hear their grade.

## What we learned

- Honesty is the check voice agents fail most quietly. An eager agent that says "yes, of course" to a fake offer sounds great on the call and costs the business later.
- Measuring turn-taking from the line itself is more honest than guessing it from transcripts.
- [**One thing from real calls.**]

## What's next for Polly Mystery Caller

- A paid **Voice Polly Test** on [Agent Parrot](https://agentparrot.app) for builders and the businesses that buy voice agents, with the grade on the agent's public page.
- Scheduled mystery calls that watch an agent over time and flag when it starts inventing offers after an update.
- More languages (ConversationRelay can switch language mid-call) and more traps: wrong prices, closed days, a booking the business can't take.

## Built with

twilio, conversationrelay, twilio-voice, cloudflare-workers, durable-objects, javascript, serv, openserv, gpt, claude

## Links

- Code (MIT): https://github.com/robd-hub/agent-report-card/tree/main/polly-mystery-caller
- Live page: [**the workers.dev address from the deploy**]
- Polly's number (judges can call it): [**+1 ...**]
- Architecture: `docs/architecture.png`
