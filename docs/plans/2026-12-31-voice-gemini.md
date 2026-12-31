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

`packages/adapters/src/gemini-live-connection.ts` opens and ends a session. `gemini-live.ts` maps the events and carries the answers. Everything specific to the provider stays in these two files. They use `fetch`, and no SDK. The instructions are `liveVoiceInstructions`, unchanged.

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
| Person's transcript, each text with a letter or digit | `speech`, at once |
| Person's transcript ends | `turn`, person, at once |
| Voice's transcript ends | `turn`, voice. It is held while a call can still follow the person's words. |
| `function_call` | `request`. The waiting phrase is dropped, even if it is still being said. Without new words, a fixed answer goes back and nothing is sent. |
| `interaction.status_update` with `idle` | the held reply, as one `turn` |
| `output.interrupted` | nothing. The held reply and the sentence that was cut off are dropped. |
| `interaction.completed` | `ended`, `finished` |
| `interaction.requires_reconnection` | `ended`, `unavailable` |
| Everything else, `error` included | nothing. An error code is logged under the same rule as OpenAI's. |

The adapter ignores the text that the model writes in the call. The model rewrote "Yes" once into a full sentence (measured).

A call with no new words is not a request. This keeps the barrier of the request loop: a poisoned text that makes the voice call the tool sends nothing.

Every call must get an answer. In one trial, one call was left unanswered. The voice then made no call for the next six requests, and only said that it was working on them (measured in one session). The adapter therefore answers a call without new words itself, with "There was no new request." What the voice says after that answer is unknown.

The request loop in `voice-loop.ts` has the same duty, and does not always meet it. Section 6 lists the cases for slice 4.

### Two answers to one call

The request loop can answer one request twice: first that a card waits on the screen, then the result. The adapter sends both as a `function_result` for the same call.

The guide says to return "a `function_result` event" for a call. It gives no limit and does not say what a second one does. In the trials the voice spoke both, 3 times out of 3, with the second sent after 25 seconds of silence (measured). A result that arrives while the voice is speaking is less sure: see section 8.

If the provider refuses a second result one day, it should send an `error` event. No code is documented for this case. The adapter logs the code, does not send the result again and keeps the session open. The person does not hear the result, but it is in the thread. If the provider ends the session instead, that is an ordinary end.

### When the provider restarts a connection

The provider closes each connection after 60 minutes at most, and often sooner for maintenance. It sends `interaction.requires_reconnection` first (documented). The guide gives no time between the two, and no trial has seen the event.

The adapter then ends the session as `unavailable`, at once. The request loop writes the words that it holds, and a run that is working continues in the thread. The person can open the voice again.

Reconnecting is possible over WebRTC, but it is not small. It needs a new token, and a new offer and answer between the app and the server. The guide does not say what happens to a call that waits for its answer. Reconsider it if real sessions are often cut. The server's own limit of 30 minutes already ends a session before the 60 minutes.

### Why the voice's reply is held

The request loop reads the end of a voice's turn as an answer that the voice gave alone. It then writes the person's words and that answer in the thread. With Gemini, a request can still follow: the voice finished a waiting phrase between the transcript and the call in 17 of 30 calls (measured). Passed on as they come, these events write the sentence twice, once with the waiting phrase and once as the request.

`idle` tells the two cases apart. It never came between a transcript and its call, in 30 calls. It came at most 12 milliseconds after the voice's last words, in all 25 turns that the voice answered alone (measured).

So a turn of the person is everything they say until the voice finishes or makes a call. The adapter passes the words on at once and holds only the voice's reply. The request loop already keeps the words until a request or a reply covers them. It writes them if the person hangs up first, and it checks for a waiting secret in time.

The waiting phrase is dropped at the call, finished or not. If the request is then refused, the words are written with what the voice says about the refusal, and not with "I'm on it".

### Which words a request takes

A request takes the sentences whose transcript has ended. If the person has already begun the next sentence, its words stay for the next turn. The voice made the call for what it had heard before, and half a sentence is a bad request.

If no transcript has ended, the request takes the words of the open one. The call can only be about them, and a refusal would lose them.

In the trials the person's transcript had ended before the call in 60 of 60 calls. Its text came in one piece, about 1.1 seconds after the end of the speech (measured). So a sentence that the person is still saying normally has no text yet when the call arrives. No trial had the person speak between a sentence and its call, and the guide states no order. The rule is therefore constructed.

If the open sentence already has words when the call arrives, the adapter sends `speech` again after the request. The request loop allows one request for each `speech`, so it would refuse the next one otherwise.

### Cases that were not measured

Two cases are constructed from the event shapes:

- **Two sentences before one call.** The second `turn` has the same id as the first and holds both sentences, so the request loop replaces the first. One request carries both.
- **An interruption.** The cut-off reply is dropped. The earlier sentence stays in the person's turn, because the person may be adding to it before the call. If the voice had already answered it, the next request repeats it. A repeated sentence is better than a lost one.

Two limits remain:

- **A request that is still open.** The provider sends no `idle` until it has its answer. What the voice answers alone meanwhile is written late, and can carry the bot's answer as its reply. The next request can repeat it.
- **A secret that joins a later sentence.** The person says a secret aloud, closes the card and speaks again before `idle`, with or without an interruption. Their next sentence then carries the secret again, in a turn or a request. The request loop must remember the id of a turn that it dropped for a secret and refuse that id afterwards. Slice 4 does this before any app uses Gemini.

OpenAI's adapter holds nothing. Its request came before the person's turn ended in every session measured, but its code does not ensure this. The note on exchanges lists the other order as unknown.

### The turn id

`turnId` is the provider's `transcript_id`. The provider documents it as unique within the session.

- A turn made of two transcripts has the id of the first one, and so does its request.
- `function_call` has no reference to a transcript. The adapter makes the link from the order of the events.
- The app relays the id, so the schema limits its length. The server only compares it and never stores it.
- Words that the person adds to a sentence after its call keep the id. They reach the thread only if the provider requests them too, as with OpenAI.

### Closing

Abort, `close()` and the provider's own end share one ending, which runs once. It finishes pending reads, ignores later answers and messages, and sends one `DELETE /interactions/{id}` with the key. A failure is logged with its status only and is not tried again.

`DELETE` does not disconnect an attached app: the voice still answered the next sentence (measured once). `voice-live.ts` therefore also tells the app to disconnect. After the app left, the session could not be joined again, in 4 tries out of 4 from 1.2 seconds later (measured in one session).

A modified app can stay connected after the `DELETE`. The person then talks to the provider on their own key, and the bot hears nothing. No server call that we tried prevents this. `POST /interactions/{id}/cancel` is published, but it returned 400, "not supported".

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

- **Up.** `voice.relay({ relayId, messages })` carries what the app received. The app does not read the messages. It has at most one call in flight. The messages that arrive meanwhile wait for the next calls, each within the limits below. The app and the server share those limits as constants.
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
| Send huge messages | The server refuses a call above 64 KiB or 100 messages, before the adapter reads it. The largest message in the trials was about 600 bytes. |
| Send a call id that breaks storage | The id becomes part of a stored key. The adapter accepts 128 letters, digits, `_` and `-` at most. |
| Grow the server's memory | The adapter keeps one open transcript per speaker, and at most 20,000 characters of each text. Events that wait for a slow send are not limited yet: see section 6. |
| Claim that the session ended, and stay connected | The person keeps talking to the provider on their own key. The bot hears nothing more. The server could not disconnect that app anyway. |
| Repeat or reorder messages | Only one call is in flight, so an honest app keeps the order. A lost reply ends the session instead of being sent again. A modified app only confuses its own session. |
| Keep the session open | False speech postpones the two-minute limit. The 30-minute limit does not move. |
| Send after the end | The server refuses the call, because the session is gone. |

The rate of calls is not limited. Only a signed-in person can use it, against their own session.

The relayed messages hold the person's words. Neither the server nor the adapter logs one.

### The offer

`voice.live` accepts audio only. For a provider that relays, it also accepts one data channel. It refuses video for every provider, and it still refuses a data channel for OpenAI.

The app must know this before it makes the offer, so `voice.status` gains `relay`.

## 4. The catalog, and dictation and read-aloud

Today the last key saved becomes the default for dictation and read-aloud. Gemini Live has no separate speech synthesis here, so saving its key would break both.

- `synthesize` and `listVoices` become optional on `VoiceProvider`, as `transcribe` is.
- The catalog entry gains a public `synthesize`. A key for a provider without it is saved with no preference row, so the default does not change. `voice.setVoice` refuses it, and `voice.voices` returns an empty list.
- The web and mobile screens that choose a voice leave out such a provider. Connections stops labelling it "Speak only".
- `verify` reads the list of models with the key. It proves that the key is valid. Slice 3 also makes it check that the list holds the live model.
- `findLiveVoice` stops reading the default. It returns the newest key whose provider is live by key, or else the subscription that the catalog names.
- The entry is `{ id: "gemini", name: "Gemini", description, transcribe: false, synthesize: false, live: { key: true, relay: true } }`.

A person who has only a Gemini key gets `configured: false, live: true`. This is the state that a person with only ChatGPT already has, so the app keeps dictation on the device.

A person who talks through ChatGPT and saves a Gemini key moves to Gemini. Until Settings offers a choice, only disconnecting the key moves them back.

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
| 4 | `up/voice-live-7-relay` | `voice.relay`, `relayId`, the data channel in the offer, limits and refusals, and the list below. | 350, before the list below | 2 |
| 5 | `up/voice-live-7-app` | The web client opens the data channel and relays. The catalog entry turns Gemini on. | 300 | 3 and 4 |

Slice 5 is the only one that a person can see. A real session with a microphone follows it.

**Slice 4 must also settle these, before any app uses Gemini:**

- Every call gets an answer. Three requests get none today: one refused for lack of new speech, the later ones of several that join one run, and one whose message was sent without a run. Try first to close such calls inside the Gemini adapter, so that OpenAI's voice does not speak extra sentences.
- The request loop refuses the id of a turn that it dropped for a secret.
- The events that wait for a slow send have a limit. Beyond it, the session ends.
- The route has its own limit on the size of a body. Today a body of up to 16 MiB is parsed before a schema refuses it.
- The app tells the server when its connection to the provider closes without a warning.

**Slice 3 must also settle this:** a key is saved only if it has access to the live model. `verify` already reads the list of models.

**Open question for the maintainer, not decided here:** should saving a Gemini key move live voice from the ChatGPT sign-in to a key that is billed, and what happens when that key fails? Section 4 describes the simplest behavior, not a decision.

## 7. Offline tests

- **Conformance.** The shared suite runs against `gemini-live.ts`, with the relay in place of a socket and a simulated connection.
- **The connection.** A local HTTP server: abort at each step, refusals, a redirect, and the `DELETE`.
- **The adapter.** The fixture, small talk before a request, a call with no new words and its answer, a waiting phrase before the call, two sentences in one request, a call while the next sentence is open, an interruption, a reconnection warning, and every error and log line searched for the key, the token, the session id, the SDP and the words.
- **The request loop.** A turn, a waiting phrase and then the request write one message.
- **The relay.** Another person, an old `relayId`, a call that is too large, a call after the end, and order. `voice/relay` joins the anonymous-caller test beside `voice/live`.
- **The catalog.** Dictation and read-aloud are the same before and after a Gemini key is saved.

The fixture is written by hand from measured event shapes. It holds invented phrases and no key, token or session id.

## 8. Unknown

- A real microphone, echo, a mobile network and the cost.
- What the voice says after the fixed answer to a call without new words.
- Other languages than French.
- Whether an answer is spoken when it arrives more than 40 seconds after the call. At 40 seconds it was, 4 times out of 4.
- An answer that arrives while the voice fills the wait was spoken 8.2 seconds late once in three trials, and the person's next request got no call.
