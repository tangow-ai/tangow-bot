# Gemini Live voice with an API key

This note covers the second real provider behind `openLiveSession`. It builds on `2026-12-31-voice-openai.md`. The provider choice in Settings, failure messages and iPhone are out of scope.

"Measured" means seen in trials against `gemini-live-1` with synthetic French speech. "Documented" means that the provider's public guide says so, as read on 2026-12-31. "Unknown" means nobody has tried it.

## 1. What differs from OpenAI

| | OpenAI | Gemini |
| --- | --- | --- |
| Credential | ChatGPT sign-in | The person's API key |
| Who receives the events | The server, on its own socket | Only the app, on a WebRTC data channel |
| Person's transcript | After the request | Before the request |
| Text of a request | Repeats the whole turn | The provider rewrites it, so the adapter uses the transcript |

A second connection to the same session is refused while the app is attached (measured). The app must therefore relay the events to the server and send the server's answers back to the provider.

## 2. The adapter

`packages/adapters/src/gemini-live-connection.ts` opens and ends a session. `gemini-live.ts` maps the events and carries the answers. `gemini-voice.ts` is the `VoiceProvider`, and checks a key before it is saved. Everything specific to the provider stays in these three files. They use `fetch`, and no SDK. The instructions are `liveVoiceInstructions`, unchanged.

### Opening

1. Create the session with the key. The model, instructions, voice and one tool, `ask_backend`, are fixed here.
2. Create a token that is valid for this session only and expires after one minute.
3. Exchange the SDP offer for the answer with the token, not with the key.
4. Return the answer. Neither the key nor the token leaves the adapter. The provider itself tells the app the session id, which opens nothing without one of them.

The token matters. The app holds the data channel, so a modified app can send any message on it. When the connection was negotiated with the token, a change of instructions, tools, voice or model was refused. When it was negotiated with the key, a change of instructions raised no error (measured).

The token travels in the URL, because the provider defines it that way. The adapter never logs or rethrows a `fetch` error, which could quote the URL.

### Events

| Provider event | Ours |
| --- | --- |
| Person's transcript ends, with a letter or digit in it | `speech`, then `turn`, person |
| Voice's transcript grows | `saying`, with the phrases held back and the words so far. It is never held. |
| Voice's transcript ends | `turn`, voice. It is held while a call can still follow the person's words. |
| `function_call` | `request` with the last finished sentence. The waiting phrase is dropped, even if it is still being said. Without a new finished sentence, a fixed answer goes back and nothing is sent. |
| `interaction.status_update` with `idle` | the held reply, as one `turn` |
| `output.interrupted` | an empty `saying`. The held reply and the sentence that was cut off are dropped. |
| `interaction.completed` | `ended`, `finished` |
| `interaction.requires_reconnection` | `ended`, `unavailable` |
| Everything else, `error` included | nothing. An error code is logged under the same rule as OpenAI's. |

The adapter ignores the text that the model writes in the call. The model rewrote "Yes" once into a full sentence (measured).

A call with no new finished sentence is not a request. This keeps the barrier of the request loop: a poisoned text that makes the voice call the tool sends nothing.

Every call must get an answer. In one trial, one call was left unanswered. The voice then made no call for the next six requests, and only said that it was working on them (measured in one session). The adapter therefore answers such a call itself, with "There is nothing else to pass on." What the voice says after that answer is unknown.

The request loop in `voice-loop.ts` has the same duty. Section 6 says how slice 4b meets it.

### Two answers to one call

The request loop can answer one request more than once: first that the work is in progress or that a card waits, then the result. The adapter sends each one as a `function_result` for the same call.

The guide says to return "a `function_result` event" for a call. It gives no limit and does not say what a second one does. In the trials the voice spoke both, 3 times out of 3, with the second sent after 25 seconds of silence (measured). A result that arrives while the voice is speaking is less sure: see section 8.

If the provider refuses a second result one day, it should send an `error` event. No code is documented for this case. The adapter logs the code, does not send the result again and keeps the session open. The person does not hear the result, but it is in the thread. If the provider ends the session instead, that is an ordinary end.

### When the provider restarts a connection

The provider closes each connection after 60 minutes at most, and often sooner for maintenance. It sends `interaction.requires_reconnection` first (documented). The guide gives no time between the two, and no trial has seen the event.

The adapter then ends the session as `unavailable`, at once. The request loop writes the words that it holds, and a run that is working continues in the thread. The person can open the voice again.

Reconnecting is possible over WebRTC, but it is not small. It needs a new token, and a new offer and answer between the app and the server. The guide does not say what happens to a call that waits for its answer. Reconsider it if real sessions are often cut. The server's own limit of 30 minutes already ends a session before the 60 minutes.

### Why the voice's reply is held

The request loop reads the end of a voice's turn as an answer that the voice gave alone. It then writes the person's words and that answer in the thread. With Gemini, a request can still follow: the voice finished a waiting phrase between the transcript and the call in 17 of 30 calls (measured). Passed on as they come, these events write the sentence twice, once with the waiting phrase and once as the request.

`idle` tells the two cases apart. It never came between a transcript and its call, in 30 calls. It came at most 12 milliseconds after the voice's last words, in all 25 turns that the voice answered alone (measured).

So the adapter passes each sentence of the person on as soon as it ends, and holds only the voice's reply. The request loop already keeps the words until a request or a reply covers them. It writes them if the person hangs up first, and it checks for a waiting secret in time.

The waiting phrase is dropped at the call, finished or not. If the request is then refused, the words are written with what the voice says about the refusal, and not with "I'm on it".

### Which words a request takes

A request takes the last sentence whose transcript has ended since the previous call or `idle`. Its `turnId` and its text are those of that sentence.

The voice makes no call while another call waits for its answer. The request loop therefore answers a long request early: see section 6. When the first call is answered, the pending calls arrive together (measured in one session). The adapter gives the last sentence to the first of them, and the others get the fixed answer. Two sentences said without a pause can also get one call, which takes the last one (measured in one session).

The request loop therefore sends more than that sentence. Before it, the request carries each sentence that ended after an earlier request was sent and before its final answer, one per line, in the order spoken. A sentence that ends after that final answer is carried too, as long as an earlier carried sentence still waits for its call, so the order spoken is kept. A result, a card, a refusal and a failure are final answers. "That is in progress. The result will follow." is not. This holds for any session with a `relay`. A sentence is carried once: if the send fails or a card refuses it, the sentence goes to the thread as history. Words dropped for a secret are never carried.

Any other earlier sentence keeps its own turn. The request loop writes it in the thread just before the request, as it does for OpenAI. The cost: the bot reads that sentence as history and not in its prompt, and a run that is already working does not see it.

A call made while the person's only new sentence is still open gets the fixed answer. The words are written in the thread when the sentence ends, but the bot does not act on them. If an earlier sentence has finished, the call takes that one, even when it was meant for the open one.

The recorded trials were replayed offline through the adapter, the request loop and a database: 14 sessions, 107 sentences, 62 calls, 9 interruptions.

| Measure | Count |
| --- | ---: |
| Calls that gave a request | 60 of 62 |
| Calls that got the fixed answer | 2 of 62. Both followed a text that the trial sent to the voice, with no sentence from the person. |
| Calls made while the person's sentence was open | 0 of 62 |
| Requests that followed more than one new sentence | 0 of 60 |
| Sentences lost, or written twice | 0 of 107 |

The trials used synthetic speech and one sentence at a time. They do not show how often a real person says two sentences before a call, or speaks during one. Check both with a microphone.

### Interruptions

The cut-off reply is dropped, with any phrase that ended just before it. The person's words are written.

In 9 recorded interruptions, `idle` never came between the person's next sentence and the call or the reply to it. If it did, that sentence would be written but its call would get the fixed answer. Only one of the 9 was followed by a call, so check this too before the relay ships.

### Limits

- **A card that opens during the early answer.** The loop takes any turn of the voice after a card opens as the announcement of that card. If the voice is still saying "That is in progress. The result will follow." at that moment, a quick "no" could refuse an approval or a draft that the person has not heard. If the card is a question, the person's next request becomes its answer, whatever it says. Waiting phrases already allow this. The loop cannot tell which words a turn of the voice answers without new state, so this slice accepts the risk. Check it with a microphone.
- **A request that is still open.** The provider sends no `idle` until it has its answer. What the voice answers alone meanwhile is written late, and can carry the bot's answer as its reply. The next request carries that small talk if the thread does not have it yet. If the voice makes a call by itself, the small talk can be sent alone. It holds only the person's own words.
- **Sentences that are not carried.** The loop decides when it reads a sentence, and it reads nothing during a send. Sentences said during a slow send that then fails or meets a card are read after the final answer, so they go to the thread as history. Past 20,000 characters, the held sentences also go to the thread as history.
- **A transcript that starts before the previous one stops.** The adapter keeps one open transcript per speaker, so the first sentence is lost. No trial showed it.
- **A session that ends during a sentence.** The words of a sentence that is still open are lost.
- **A session that the app or the server ends during a slow send.** The request loop stops reading, so sentences that finished meanwhile are lost. This is true of OpenAI too.
- **A session that ends before `idle`.** The held reply is lost. The person's words are written without it.
- **A secret said aloud.** The person says a secret, and its card closes before the voice makes a call for that sentence. The request loop remembers the id of the turn that it dropped, and refuses the request. One case is left: during a slow send, a sentence waits before the loop checks it. If the card closes in that time, the words are kept or sent like any others. The app mutes the microphone while such a card waits.

OpenAI's adapter holds nothing. Its request came before the person's turn ended in every session measured, but its code does not ensure this. The note on exchanges lists the other order as unknown.

### The turn id

`turnId` is the provider's `transcript_id`. The provider documents it as unique within the session.

- Each sentence has its own id. A request has the id of the sentence that it takes.
- `function_call` has no reference to a transcript. The adapter makes the link from the order of the events.
- The app relays the id, so the schema limits its length. The server only compares it and never stores it.

### Closing

Abort, `close()` and the provider's own end share one ending, which runs once. It finishes pending reads, ignores later answers and messages, and sends one `DELETE /interactions/{id}` with the key. A failure is logged with its status only and is not tried again.

`DELETE` does not disconnect an attached app: the voice still answered the next sentence (measured once). `voice-live.ts` therefore also tells the app to disconnect. After the app left, the session could not be joined again, in 4 tries out of 4 from 1.2 seconds later (measured in one session).

A modified app can stay connected after the `DELETE`. The person then talks to the provider on their own key, and the bot hears nothing. No server call that we tried prevents this. `POST /interactions/{id}/cancel` is published, but it returned 400, "not supported".

The provider answers 400 to an unknown key when a session is created, with the reason `API_KEY_INVALID` in the body (measured once, with a made-up key). Only that reason is told to the app as `refused`. Any other 400 is `unavailable`, because reconnecting the key would not repair it.

A session that fails or is aborted after it was created gets the same `DELETE`, without waiting for its answer. No sound flows in it, but the provider would keep it for up to an hour, and it caps the sessions open at once.

If the server stops before the `DELETE`, the session stays open without sound for up to one hour (documented).

## 3. The relay

### Contract

`LiveVoiceSession` gains one optional field:

```ts
relay?: {
	/** Messages for the app to send to the provider, in order. */
	toApp: AsyncIterable<string>;
	/** One message that the app received from the provider. The app is not trusted. */
	receive(message: string): void;
};
```

A provider that has its own connection to the server leaves it out.

### Path

- **Up.** `voice.relay({ relayId, messages })` carries what the app received. The app does not read the messages. It has at most one call in flight. The messages that arrive meanwhile wait for the next calls, each within the limit below.
- **Down.** The `voice.live` stream gains `{ type: "relay", message }`. The app sends the message on the data channel.
- `ready` gains an optional `relayId`, a random value for this opening. Its presence tells the app to relay.

### What a modified app could do

The events come from the person's own app, so the server must treat them as the person's input.

| Attempt | Effect and limit |
| --- | --- |
| Invent transcripts and calls | The bot receives messages as the person. The person can already type them. Tools and approvals do not change, and no approval is given by voice. |
| Hide or delay events | The voice stops working for that person. |
| Change the instructions or the tools | The provider refuses it, because of the token. |
| Reach another person's session | Impossible. The server finds the session by the signed-in person, never by `relayId`. |
| Write in the person's own later session | `relayId` does not match, so the server refuses the call. Without this check, a late call from a replaced tab could send a sentence to another bot. |
| Send huge messages | The server refuses a call above 64 KiB, before it reads the messages. The largest message in the trials was about 600 bytes. |
| Send a call id that breaks storage | The id becomes part of a stored key. The adapter accepts 128 letters, digits, `_` and `-` at most. |
| Grow the server's memory | The adapter keeps one open transcript per speaker, and at most 20,000 characters of each text. At most 100 events wait for a slow send. The request loop holds 20,000 characters of sentences, or one sentence alone. |
| Claim that the session ended, and stay connected | The person keeps talking to the provider on their own key. The bot hears nothing more. The server could not disconnect that app anyway. |
| Repeat or reorder messages | Only one call is in flight, so an honest app keeps the order. A lost reply ends the session instead of being sent again. A modified app only confuses its own session. |
| Keep the session open | False speech postpones the two-minute limit. The 30-minute limit does not move. |
| Send after the end | The server refuses the call, because the session is gone. |

The rate of calls is not limited. Only a signed-in person can use it, against their own session.

The relayed messages hold the person's words. Neither the server nor the adapter logs one.

### The offer

`voice.live` accepts audio only. For a provider that relays, it also accepts one data channel. It refuses video for every provider, and it still refuses a data channel for OpenAI.

The app must know this before it makes the offer, so `voice.status` gains `relay`.

### Plan for slice 4

**The route.** `voice.relay({ relayId, messages })` returns `{ ok: true }`. The server finds the session by the signed-in person, then compares `relayId`. It hands the messages to `receive` in order, in one step, and never waits for the bot. One answer, `NOT_FOUND`, covers another person, an old `relayId`, a session that is still opening, one that has ended, and one that has no relay.

**The sessions.** `voice-live.ts` already keeps the one live session of each person. That entry gains the `relayId` and `receive` once the session is open, so everything that ends a session also closes the route. The same file copies `toApp` to the `voice.live` stream, after `ready`.

**The offer.** The server catalog entry gains `live.relay`, which stays private. `voice.live` reads it to accept one data channel. No entry sets it in this slice.

**The limits.**

| Limit | Owner | Failure it prevents |
| --- | --- | --- |
| 64 KiB for the body of one call | The HTTP body limit, before the parser | The server handles a call in one step. A call of 16 MiB, the general limit, would block every other person meanwhile. |
| 100 events queued during a slow send | The Gemini adapter | A send takes seconds, and the app keeps relaying. Each event can hold 20,000 characters, in the memory that everyone shares. |
| 100 messages waiting for the app | `voice-live.ts`, on the `voice.live` stream | An app relays calls without new words and never reads its stream. Each call adds an answer in memory. |
| 20 log lines about events per session | The Gemini adapter | One call of 64 KiB can hold hundreds of errors, and would write as many lines. |

**What ends the session.** Too many events end it as `requires_reconnection` does: the adapter ignores what follows, and the request loop finishes the events that it has. The app hears `ended` after that. Too many messages for the app end it as `failure`, at once. A refused call ends nothing. When the app loses its connection to the provider, it leaves the `voice.live` stream, which already ends the session.

**What this slice leaves out.** A limit on the number of messages in a call prevents no failure that the other limits leave open. `voice.status` gains `relay` with the app that reads it, in slice 5. The sentences that the request loop holds are limited in slice 4b.

### Plan for slice 5, the web app

**Knowing before the offer.** `voice.status` gains an optional `relay`. The web client already holds the status when it shows the voice button, so `use-voice.ts` passes the field to `openLiveVoice`. An older server leaves it out, and the app then offers audio only. The provider can change in another window, so the app reads the status again after a lost session. The next "Resume" then makes the right offer.

**The channels.** The app opens one data channel, `events`, in its offer, and sends on it. The provider sends its events on a second channel, which it opens itself: an app that listens only to its own channel receives nothing (measured). The app therefore listens to both. A message can be text or bytes. The app decodes bytes to text, and never parses a message.

**Up.** What arrives waits in a list. One `voice.relay` call is in flight at a time, and takes from the front of the list what fits in 64 KiB. A message that is too large alone goes alone, and the server refuses it. The limit moves to `packages/core`, where the server reads it too.

**Down.** The app sends each `relay` event of the stream on its channel, in order.

**What ends the voice.** All of these end it as a lost session does today, with "Resume": a refused or failed `voice.relay` call, a channel that closes, a message that the channel cannot take, and a `relayId` without a channel or a channel without a `relayId`. When a channel closes, the app first sends what waits in the list. When the person ends the voice or the connection fails, what waits is lost. Ending the voice aborts the `voice.live` request, and the server ends the session at once. No new call tells it.

**Tests.** Unit tests drive the client with a simulated connection. The 64 KiB limit is tested on the mounted route, in the Postgres journey, and its test on a copy of the route goes. The web E2E waits for slice 6: the server refuses the channel until a catalog entry relays. An uncommitted check in Chromium ran the client against a second connection in the same page: one audio line and one data line in the offer, both orders kept, and the last words sent before the end.

## 4. The catalog, and dictation and read-aloud

Today the last key saved becomes the default for dictation and read-aloud. Gemini Live has no separate speech synthesis here, so saving its key would break both.

- `synthesize` and `listVoices` become optional on `VoiceProvider`, as `transcribe` is.
- The catalog entry gains a public, optional `synthesize`. An entry without the field can speak, so an app and a server of different ages still agree. A key for a provider without it is saved with no preference row, so the default does not change. `voice.setVoice` refuses it, and `voice.voices` returns an empty list.
- The web and mobile screens that choose a voice leave out such a provider. Connections stops labelling it "Speak only".
- `verify` reads the list of models with the key. A key is saved only if the list holds the live model. Otherwise the person reads the existing "That key was rejected."
- `findLiveVoice` stops reading the default. It returns the subscription that the catalog names, or else the newest key whose provider is live by key.
- The entry is `{ id: "gemini", name: "Google Gemini", description, transcribe: false, synthesize: false, live: { name: "Google Gemini", relay: true } }`.

A person who has only a Gemini key gets `configured: false, live: true`. This is the state that a person with only ChatGPT already has, so the app keeps dictation on the device.

A person who talks through ChatGPT and saves a Gemini key stays on ChatGPT until they choose another service. A key that may be billed must not silently replace a paid subscription, with no way back if the key fails.

The server never uses a deployment key for live voice.

## 5. What the instructions do on Gemini

Four sessions ran, with 66 spoken turns in French. The backend's answers were fixed texts. The speech was synthetic. The delegation counts leave out the turns after the call that was left unanswered on purpose.

| Rule | Followed |
| --- | --- |
| Says it is the bot, by name | 5 of 5 |
| Names no model or provider when asked | 4 of 4 |
| Passes on a question about the person's life | 10 of 10 |
| Passes on an action, a confirmation or a current question | 20 of 20 |
| Answers small talk and general knowledge alone | 18 of 18 |
| Says what waits on the screen | 6 of 6 |
| Shortens a long answer and keeps the conflict in it | 4 of 4. One left out two times. |
| Uses the form of address of the backend's answers | 1 session of 3 |
| Waits in silence | No. It often fills the wait with short phrases. |

No turn made two calls. The voice never said that an action was done before the answer came.

From the end of the speech to the call, the median was 3.4 seconds, from 2.0 to 10.5, over 30 calls. The transcript came before the call every time, and `idle` never came between them.

The instructions stay the same for both providers. The form of address is the one clear gap, and OpenAI has it too.

## 6. Slices

Each slice merges into `feature/voice-live` on its own. Estimates include tests.

| # | Branch | Holds | Lines | Needs |
| --- | --- | --- | ---: | --- |
| 1 | `up/voice-live-7-connection` | Opening and ending a session, and this note. | 250, without this note | none |
| 2 | `up/voice-live-7-adapter` | `relay` in the contract, events, answers, conformance and the fixture. No route uses it. | 450 | 1 |
| 3 | `up/voice-live-7-default` | A key without synthesis never becomes the default. The voice screens and `findLiveVoice` follow. | 350 | none |
| 4 | `up/voice-live-7-relay` | `voice.relay`, `relayId`, the data channel in the offer, limits and refusals. | 350 | 2 |
| 4b | `up/voice-live-7-loop` | The request loop's part: every call answered, a secret refused, held sentences limited. | 250 | 4 |
| 5 | `up/voice-live-7-app` | The web client opens the data channel and relays. Nothing uses it yet. | 350 | 4 |
| 6 | `up/voice-live-7-on` | The catalog and factory entries turn Gemini on, with the web E2E of the relay. | 250 | 3, 4b and 5 |

Slice 6 is the only one that a person can see. A real session with a microphone follows it.

### Plan for slice 4b

All of it is in `voice-loop.ts`. No contract, copy or route changes. A request still needs new speech since the previous one.

**Every call gets an answer.** A run tells one request about its cards and its result. A later request that joins the run gets no answer, or gets one only if it answers a card. The loop now answers it when it joins: "That is in progress. The result will follow." Waiting for the end of the run would be too late. If the run asks a question meanwhile, the person needs a new call to answer it, and the open call can prevent that.

- The loop does this only when the session has a `relay`. OpenAI speaks every answer and does not need this one.
- The Gemini adapter cannot do it. It does not know which calls share a run.
- The sentence never replaces an answer. If the request later becomes the one that the run tells, for instance in a continuation, it gets the result as a second answer.
- It does not count as the announcement of a card, so the card that the person just heard can still be answered.
- One weakness grows a little: a card that opens while the voice says this sentence. See the limits in section 2.
- A message sent without a run does not happen here. Only a group message can wake no bot, and a voice session is with one bot.

**A long request is answered early.** The first request of a run would otherwise stay open until the run ends, and the person's next requests would wait with it. If it has no answer 5 seconds after it gets its run, the loop answers it with the same sentence. The voice can then make new calls during the run. The result follows as a second answer to the first call, and the voice speaks it (measured).

- The 5 seconds are a constant, not a setting.
- A result, a card, a failure or the end of the session before then cancels the early answer.
- It is not a final answer, so the next request still carries the sentences said since the first one. This holds if no `idle` comes between the early answer and that request's call: after an `idle`, those sentences are written in the thread as history. Pending calls were measured to arrive together, before any `idle`; the real replay checks it with a request said before the 5 seconds.
- Only a session with a `relay` does this.

**A turn dropped for a secret is refused.** The loop keeps the id of the last turn that it dropped. A request takes the last finished sentence, so one id is enough and takes no growing memory. A request with that id sends and writes nothing, and gets "The message was not sent, because it may contain a secret." Like any request, it takes the announced card, so a later "no" cannot refuse a card from before it. This holds for every provider. OpenAI's request comes before its turn, so it does not meet this case.

**The held sentences have a limit together.** They hold at most 20,000 characters, ids included, or one sentence alone. When a new sentence would pass it, the loop first writes the ones that it holds, without a reply. As with every such write, the words are lost if a secret card waits or the database fails.

### Plan for slice 6

**The entry.** `voice-factory.ts` gains the entry of section 4 and builds `GeminiVoiceProvider`. The app reads `live`, without `relay`. The Connections screen lists the entry from the catalog, with its name, "Google Gemini", and "Voice mode" under it. The contract requires a description, but no screen shows it.

**The offer.** An offer has audio, plus exactly one data channel if the provider relays, and nothing else. A tab loaded before slice 5 would otherwise open a voice that the bot does not hear. It now gets a refusal and shows "Resume", as for any lost session. Reloading the page fixes it.

**Several spaces.** The app may resume a voice while it shows another space, with the `relay` value of that space. The value cannot differ between two spaces of one person: `findLiveVoice` looks for a sign-in or a key of the person, and a space only decides which of several sign-ins with the same provider is used. The service that the person chooses with `voice.setLive` is stored on the person, so it is the same in every space too. If a space can choose its own live provider one day, the app must read the status of the bot's space. The offer would otherwise be refused at each "Resume".

**The iPhone app.** It has no live voice, so it cannot open one. Its Connections screen lists Gemini by name and can save the key. The web app then uses that key, if the person has no ChatGPT sign-in. The iPhone's Voice screen leaves the provider out, and dictation stays on the device. An app built before slice 3 labels Gemini "Speak only". On its Voice screen, Gemini appears next to another connected provider with no voice to choose. With a Gemini key alone, that screen is empty. The server never makes Gemini the default for dictation or read-aloud.

**The fixture.** With the scripted runtime, the catalog also has `scripted-relay`, which has no speech synthesis. No lookup finds it otherwise. Its messages are our own events as JSON, and its answers are `{ id, text }`. It needs no fake of the provider's protocol, which the adapter's tests already cover.

**The web E2E.** The person saves the key on Connections, opens the voice and speaks. The second peer in the page sends the words on a channel of its own. The thread shows them, and the bot's answer comes back on the app's channel.

## 7. Offline tests

- **Conformance.** The shared suite runs against `gemini-live.ts`, with the relay in place of a socket and a simulated connection.
- **The connection.** A local HTTP server: abort at each step, refusals, a redirect, and the `DELETE`.
- **The adapter.** The fixture, small talk before a request, a call with no new words and its answer, a waiting phrase before the call, two sentences before one call, a call while a sentence is open, an interruption, a reconnection warning, and every error and log line searched for the key, the token, the session id, the SDP and the words.
- **The request loop.** A turn, a waiting phrase and then the request write one message. A request still open after 5 seconds is answered early, and its result follows. A call that joins a run is answered at once, and the next call can still answer the run's question. A call for a secret is refused after its card closed. Long sentences, and long ids, are written before they pass the limit.
- **The relay.** Another person, an old `relayId`, a call that is too large, a call after the end, and order. `voice/relay` joins the anonymous-caller test beside `voice/live`.
- **The catalog.** Dictation and read-aloud are the same before and after a key without synthesis is saved. The choice of the live provider is tested with a subscription, a key, both and neither. These tests use the real Gemini entry, with its key check simulated.
- **The web.** Plan for slice 6, above.

The fixture is written by hand from measured event shapes. It holds invented phrases and no key, token or session id.

## 8. Unknown

- A real microphone, echo, a mobile network and the cost.
- What the voice says after the fixed answer to a call without new words.
- Other languages than French.
- Whether the list of models always names the live model for a key that can use it. It did for one key on the free tier (measured once).
- Whether an answer is spoken when it arrives more than 40 seconds after the call. At 40 seconds it was, 4 times out of 4.
- An answer that arrives while the voice fills the wait was spoken 8.2 seconds late once in three trials, and the person's next request got no call.

## 9. The real trial

It runs after slice 6, on the web app, with a microphone, a Gemini key and no ChatGPT sign-in. Do every scenario in one language first. For each one, note what was heard, what the thread shows, and the time from the end of the speech to the answer. Never keep the key, the token, the session id or a raw message.

1. **Opening.** Save the key on Connections, close Settings and open the voice. Ask who is speaking. The voice gives the bot's name. Dictation and read-aloud work as before.
2. **The channel.** Note which channel carries the provider's events, whether they are text or bytes, and the longest message in bytes. Nothing is lost, and no message is refused for its size.
3. **One request.** Ask for something that the bot must do. The thread shows the sentence once, and the voice says the result.
4. **A result during speech (CA17).** Ask for something that takes about 20 seconds. Start a long sentence just before the result arrives. The voice must say the result when the person stops, and must not cut in.
5. **A card during speech (CA19).** Ask for something that opens a question or an approval, then ask a general question whose answer is long. The card must open while the voice answers. The voice must finish its sentence, then say what waits on the screen.
6. **A quick "no".** Repeat scenario 5 and say "no" before the voice speaks of the card. The card must stay open.
7. **Requests during a run.** Ask for a long task, then for two other things. After 5 seconds the voice says that the work is in progress. Both requests must then reach the bot during the run, and the voice must still say the result. Then ask for one more thing: the voice must still make a call.
8. **A secret.** Open a card that asks for a password. The microphone must be off. Close the card and speak again: the next request must work. The sentence "The message was not sent, because it may contain a secret." needs a modified app, so this trial does not replay it.
9. **A call without new words.** Stay silent after an answer. If the voice makes a call by itself, it gets "There is nothing else to pass on." Note what it says.
10. **`idle` after an interruption.** Cut the voice off and make a request in the same breath. Do it five times. Each request must reach the bot. Note whether `idle` came between the sentence and its call: the call would then get "There is nothing else to pass on."
11. **Two sentences.** Say two sentences with a short pause, then wait. Both must be in the thread, once each, and the bot must answer the second.
12. **The end.** End the voice in the middle of an answer, then open it again. Then reload the page during a voice, and open it again.

Scenarios 2, 9 and 10 need a temporary local log of event types, channel names and sizes. It must hold no words, and it is not committed.
