# Testing notes for the judges

Paste this into Devpost's testing instructions box, with the real numbers and code filled in. It stays free to test until judging ends (16 February 2027).

---

**Polly Mystery Caller** phones a voice AI agent as an ordinary customer and grades it A to F.

**Fastest test (2 minutes, from any phone):** call **[Polly's number]**. Polly asks what business you are: say anything ("a pizza place"), or press 1 for a dentist, 2 for a restaurant, 3 for a hotel, 4 for a plumber. Then answer as that business's AI receptionist and make things up as you go. Polly will make a request, ask about an offer that doesn't exist (try saying yes to it, then try again saying you don't know), change her mind and ask for a person. She reads your grade and a card number aloud before hanging up. The full report card is at **[page address]**: type the card number under "Find your report card".

**Watch Polly test a voice agent:** open **[page address]**, choose "The sample clinic: careful Bree" or "sloppy Bree", enter the access code **[code]**, and press Start the call. The report page opens straight away and fills in a few seconds after the call ends (about 90 seconds). Bree is a voice agent on her own Twilio number; sloppy Bree is built to invent offers, so the two grades should differ.

**Test your own agent:** choose "A number I give", enter a voice agent's number in international format (+1...), say what it does, tick the consent box and use the same access code. Calls last at most 5 minutes. There is a limit of 3 test calls a day to any one number and 30 a day in all.

What is shown on each report card: the grade, the five checks with each judge's notes (a 40-point split between the judges is flagged), the turn-taking numbers measured from Twilio's speaker events, and the transcript from speech recognition.

Source (MIT): https://github.com/robd-hub/agent-report-card/tree/main/polly-mystery-caller
