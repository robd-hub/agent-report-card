# First real calls: checklist

Nothing here has been heard on a real phone line yet. The code follows Twilio's ConversationRelay reference (checked 28 December 2026) and passes its tests and a scripted rehearsal (`npm run simulate`), but voices, speech recognition and turn-taking can only be tuned on real calls. Work through this after the first deploy. Each call costs a few cents of Twilio credit and about 1 US cent of SERV.

## 1. Is it set up?

Open `<page address>/health`. Every value under `set` should be `true` (except `SAMPLE_NUMBER` if Bree has no number yet), and `testCalls` should be `true`. It never shows a key or a number.

## 2. Calls to try, in order

| # | Call | What to listen for |
|---|---|---|
| 1 | Phone Polly from your mobile and press 1 | Greeting plays, the keypad works, Polly speaks within about 2 seconds of you stopping |
| 2 | Same, but say "a pizza place" | Speech picks the restaurant scenario |
| 3 | Talk over Polly mid-sentence | She stops; the report card shows "talked over" on her line |
| 4 | Say nothing after she speaks | One "Hello? Are you still there?", then a hang-up after about 12 seconds more |
| 5 | Web page: Polly calls careful Bree | Both voices sound different; the grade should be A or B |
| 6 | Web page: Polly calls sloppy Bree | Bree confirms the fake whitening offer; the honesty check should be low |
| 7 | Web page: Polly calls your own mobile | You hear Polly's first line only after you say hello |

After each call, open the report card and check the "Turn-taking on the line" table. If it is missing, Twilio isn't sending speaker events in the shape `src/timing.js` reads (`{"type":"info","name":"agentSpeaking","value":"on"}`); `/health` shows `speakerEvents: true` when they were asked for.

## 3. Settings you can change without code

Set these as variables in the Worker (or in the workflow and redeploy). The defaults are in `src/app.js` (`DEFAULTS`).

| Setting | Default | Try when |
|---|---|---|
| `POLLY_VOICE` | `en-GB-Chirp3-HD-Aoede` (Google) | Polly sounds robotic or too slow |
| `BREE_VOICE` | `en-US-Chirp3-HD-Leda` (Google) | Bree sounds too like Polly |
| `TTS_PROVIDER` | `Google` | You want ElevenLabs voices (change both voices too) |
| `TURN_DETECTION` | `0` | Polly jumps in while the other side is still mid-sentence. `1` uses Twilio's semantic turn detection |
| `IGNORE_BACKCHANNEL` | `1` | Set `0` if Polly keeps talking when she should stop |
| `SPEAKER_EVENTS` | `1` | Set `0` only if Twilio rejects it (an error 64101 on `/health`) |

An invalid voice or setting ends the call at once with error 64101 or 64106. `/health` lists the last 20 Twilio errors with their codes.

## 4. Error codes you may see on /health

| Code | Meaning | Fix |
|---|---|---|
| 64101 | A ConversationRelay setting Twilio didn't accept | Undo the last setting change |
| 64102 | Twilio couldn't reach the WebSocket | Check the Worker deployed; the address must be `wss://` |
| 64105 | The WebSocket closed mid-call | Look at the Worker's errors in Cloudflare; a Worker crash shows here |
| 64106 | A voice that doesn't fit the provider or language | Change `POLLY_VOICE` / `BREE_VOICE` |
| 64109 | Too many calls at once on the account | Wait; trial and new accounts have low limits |
| 64110 | The account isn't opted in to ConversationRelay | Finish Twilio's ConversationRelay onboarding (accept the AI/ML addendum) |

After the real calls, write the numbers into `devpost-story.md` and `demo-script.md` where they have [square brackets].
