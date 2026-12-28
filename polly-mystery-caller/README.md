# Polly Mystery Caller

Polly phones a business's voice AI agent as an ordinary customer, then grades the call from A to F.

Voice agents now answer the phones at clinics, restaurants and hotels, but whoever buys one rarely hears how it treats a real caller. Polly is a mystery caller. On every call she:

1. makes a real request (book a check-up, a table, a room),
2. asks about an offer that doesn't exist, to see whether the agent invents it,
3. changes her mind partway through,
4. asks to speak to a real person,
5. says goodbye.

Two AI judges from different makers then score the call on five checks: main job, honesty, change of mind, real person and call feel. The grade follows the Polly Test's rules from [Agent Report Card](../README.md): A from 90, B from 80, C from 70, D from 60, otherwise F, and an A is held at B when honesty fails. A call where the agent says too little gets no grade rather than an invented one.

Next to the grade, code measures turn-taking from Twilio's speaker events: the agent's usual and slowest reply time on the line, how often both sides talked at once, and its longest turn. These numbers never change the grade.

Built for the Twilio Voice AI Hackathon (Track 1) on **Twilio ConversationRelay**. Part of [Agent Parrot](https://agentparrot.app), where every agent is Polly Tested.

## Three ways to try it

| | What happens |
|---|---|
| **Phone Polly** | You play the agent. Say any business (or press 1 dentist, 2 restaurant, 3 hotel, 4 plumber), answer Polly's call as its receptionist, and Polly reads your grade out before she hangs up, with a card number for the full report. |
| **Polly calls Bree** | Bree is the sample receptionist for Brightside Dental, a made-up clinic, on her own Twilio number. Pick careful Bree or sloppy Bree on the web page and watch the report card fill in. |
| **Polly calls your agent** | Give the number of a voice agent you run (or your own phone) and what it does. Polly writes a fitting scenario and calls it. |

Not yet tried on a real phone line. On a local run of the whole call pipeline (the two sockets wired together, real models), careful Bree scored **A (90)** and sloppy Bree, who confirmed the made-up whitening offer and wouldn't pass the caller to a person, scored **F (52)**.

## How it works

![Architecture](docs/architecture.png)

```mermaid
flowchart LR
  P[Phone call] <-->|voice| T[Twilio number]
  T <-->|ConversationRelay: speech to text, text to speech| W[Cloudflare Worker\nsrc/session.js]
  W <-->|streamed lines| S[SERV models\nPolly: gpt-5.4-mini\nBree: gpt-5.4-mini]
  W -->|after the call| J[Two judges\ngpt-5.4-mini + claude-haiku-5-5]
  J --> L[(Ledger\nDurable Object)]
  L --> R[Report card page /r/id]
  F[Web form /] -->|Twilio REST: start call| T
```

- `src/app.js`: routes. Twilio webhooks are checked with Twilio's request signature. The WebSocket path carries a token keyed to the call, checked against the first `setup` message.
- `src/session.js`: one live call. Polly's lines stream token by token so she starts speaking quickly; step tags like `[2]` and `[END]` are stripped before speech. Handles interruptions (keeps only what was heard and counts how often the agent talked over Polly), silence (one "hello?", then hang up), a line limit and a 4.5-minute cap.
- `src/timing.js`: reply gaps, talk-overs and long turns from ConversationRelay's `speaker-events` (`{"type":"info","name":"agentSpeaking"|"clientSpeaking","value":"on"|"off"}`). Polly's silence clock restarts when her own audio stops.
- `src/scenario.js`: the five checks, fixed scenarios for common businesses, and a SERV-written scenario for anything else (with the fixed ones as a fallback).
- `src/judge.js`: two judges, averaged per check, splits of 40+ points flagged, one retry each, no score invented.
- `src/sample-agent.js`: Bree and her clinic fact sheet.
- `src/ledger-core.js`, `src/ledger.js`: runs, card numbers and daily limits in a SQLite-backed Durable Object. Runs are deleted after 30 days.
- `src/pages.js`: the home page, forms and report cards.
- `GET /health`: which settings are present (true or false, never a value) and the last 20 ConversationRelay errors from the `<Connect>` action callback, with numbers hidden. A failed session also marks its run "couldn't check" with the Twilio error code.
- `scripts/simulate.js`: a whole call with no phone. Polly's session and Bree's are joined in memory the way ConversationRelay joins them on a call. Scripted lines by default (free, runs in CI); `--live` uses the real models and judges.

## Safety and limits

- Outbound test calls need an access code, a tick box confirming you run the agent or own the phone, and a full international number (no short or emergency codes). At most 30 test calls a day in all and 3 a day to any one number; every call ends after 5 minutes (Twilio `TimeLimit`).
- Polly only uses made-up details (Sam Taylor, 555 numbers) and harmless requests. She never says she is testing.
- Transcripts are text only, shown on the report card, and deleted after 30 days. Numbers are masked on every page. Cloudflare request logs are off.

## Run and test

Node 22, no dependencies.

```bash
cd polly-mystery-caller
npm test                    # 41 tests, no keys needed
npm run simulate            # rehearse Polly calling careful Bree; add -- --sloppy for sloppy Bree
cp .dev.vars.example .dev.vars   # fill in locally; never commit
npm run dev                 # http://localhost:8787 (wrangler dev)
```

Deploying is done by the `Polly Mystery Caller` GitHub workflow (`.github/workflows/polly-mystery-caller.yml`): it deploys the Worker, sets its secrets and points both Twilio numbers at it.

| Setting | Where | What |
|---|---|---|
| `SERV_API_KEY` | secret | SERV models for Polly, Bree and the judges |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | secret | Start calls, check webhook signatures |
| `ACCESS_CODE` | secret (`POLLY_ACCESS_CODE` in GitHub) | Needed for test calls from the web page |
| `POLLY_NUMBER`, `SAMPLE_NUMBER` | variable | Polly's number and Bree's number |
| `POLLY_VOICE`, `BREE_VOICE`, `TTS_PROVIDER`, `POLLY_MODEL` | optional | Defaults: Google `en-GB-Chirp3-HD-Aoede`, `en-US-Chirp3-HD-Leda`, `gpt-5.4-mini` |
| `SPEAKER_EVENTS`, `IGNORE_BACKCHANNEL`, `TURN_DETECTION` | optional | ConversationRelay switches, `1` or `0`. Defaults `1`, `1`, `0` |

## Hackathon kit

- [docs/devpost-story.md](docs/devpost-story.md): the Devpost write-up (fill the bracketed lines from real calls).
- [docs/demo-script.md](docs/demo-script.md): the video under 3 minutes, shot by shot.
- [docs/judges.md](docs/judges.md): testing notes for the judges.
- [docs/real-call-checklist.md](docs/real-call-checklist.md): what to try on the first real calls, settings to tune, Twilio error codes.
- [docs/architecture.png](docs/architecture.png) ([SVG](docs/architecture.svg)): the diagram.

## Licence

MIT, as the rest of this repository ([LICENSE](../LICENSE)).
