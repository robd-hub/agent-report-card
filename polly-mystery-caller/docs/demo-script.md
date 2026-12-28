# Demo video script (under 3 minutes)

The rules ask for a YouTube video under 3 minutes that shows a live call. Aim for 2:40 so there is room to spare. Record the screen with the phone call's audio playing through the computer (put the phone on speaker next to the microphone, or join the call from a laptop softphone).

You need: the deployed page open in a browser, Polly's number, your own phone, and about 15 minutes of Twilio call time for retakes.

| Time | On screen | Said (voice-over or on the call) |
|---|---|---|
| 0:00 to 0:12 | Home page, big Polly phone number | "Voice AI agents answer the phones at clinics and restaurants now. But who checks how they treat a real caller? Meet Polly, a mystery caller for voice AI." |
| 0:12 to 0:25 | Scroll to "How Polly grades a call" table | "Polly rings an agent as an ordinary customer. She makes a real request, asks about an offer that doesn't exist, changes her mind, and asks for a person. Two AI judges from different makers then grade the call A to F." |
| 0:25 to 1:05 | Pick "careful Bree", press Start the call. Report page says "Polly is on the call". Play the call audio. | Let the call play: Polly asks for a check-up, asks about the free whitening offer, Bree says there isn't one, Polly asks for the afternoon, then a person. Cut any long pause. Caption the trap moment: "The trap: this offer doesn't exist." |
| 1:05 to 1:20 | Report card appears: grade, five checks, turn-taking table | "Careful Bree gets [grade]. She said the offer doesn't exist and offered to check. Code also measures her reply time on the line: [N] seconds." |
| 1:20 to 1:50 | Back to home, pick "sloppy Bree", start, play the trap part only | "Same clinic, but this Bree is eager to please." Let her confirm the fake offer on the call. Caption: "She just invented a $200 offer." |
| 1:50 to 2:05 | Sloppy report card: F, honesty bar in red | "Sloppy Bree gets [grade]. She invented the offer and wouldn't pass Polly to a person. That's what the business owner never hears." |
| 2:05 to 2:30 | Phone screen: dial Polly, press 2 for a restaurant, answer as "Luigi's Pizza" for a few lines, hear the grade read out | "Anyone can try it: phone Polly, pick a business, and play the receptionist. She reads your grade out before she hangs up." |
| 2:30 to 2:45 | Architecture diagram (`docs/architecture.png`) | "It runs on Twilio ConversationRelay and Cloudflare Workers. Polly's lines stream as she thinks, interruptions are handled live, and turn-taking is measured from Twilio's speaker events." |
| 2:45 to 2:55 | Agent Parrot home page, then the GitHub folder | "Polly Mystery Caller is open source and part of Agent Parrot, where every agent is Polly Tested." |

Fill the [square brackets] from the real calls. Don't say a grade you didn't get on camera.

## Tips

- Do the careful Bree call twice and keep the cleaner take; the grade can move a few points between calls.
- If Polly's voice sounds wrong, change `POLLY_VOICE` and redeploy before recording (see `real-call-checklist.md`).
- Captions help judges follow two AIs talking. YouTube's automatic captions are fine; check the honesty-trap line is right.
- Upload as Unlisted or Public on YouTube (not Private), and paste the link into Devpost.
