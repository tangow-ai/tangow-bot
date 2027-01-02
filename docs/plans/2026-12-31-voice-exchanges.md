# What the voice answers alone, kept in the thread

The live voice answers small talk and general knowledge itself. Today nothing of that is kept. This note covers writing it in the thread, how the bot reads it and how the thread marks it. It builds on [the OpenAI voice note](2026-12-31-voice-openai.md).

"Measured" means seen in earlier trials against the provider. "Unknown" means nobody has seen it.

## 1. What exists

- `user.message` and `bot.text` entries accept `voice: true`.
- `projectInferenceTurns` replays a spoken message with a warning that it is a microphone transcript. It replays a `bot.text` with `voice` as quoted data in `<voice_reply>`, in the user role. Its text is escaped.
- `sendVoiceMessage` marks a spoken request. Nothing writes a `bot.text` with `voice` yet.
- Neither client draws a mark.

## 2. When an exchange is written

`voice-loop.ts` holds the person's finished turns that no saved request has covered.

| Event | Effect |
| --- | --- |
| A person's turn ends | Hold its words, unless a saved request already came from this turn. |
| A request arrives | Write the held words of other turns, then send the request. Once it is saved, drop the held words of its own turn. |
| The voice's turn ends | If words are held, write them with the reply. Otherwise write nothing. |
| The session ends | Write the held words without a reply. |

A waiting phrase and a repeat of the bot's answer follow a saved request, so no words are held and neither is written. The bot's answer is already in the thread.

A request that is refused, because a card waits or the send fails, saves nothing. Its words are then written as an exchange, with what the voice said about it.

### The turn id

A request and a person's turn both gain `turnId`. A provider can split one sentence into two turns and request only the second (measured once). Without the id, the server cannot tell this case from a request that repeats the held words. It would lose the first half or write the sentence twice. OpenAI already sends the id with both events, and the two ids are the same: each request carried the id of exactly one finished turn of the person (measured, 45 of 45). The repository's fixture is hand-written, so it shows the shape and not this equality.

A request normally arrives before its own turn ends (measured, 12 of 12 sessions). The id also covers the other order.

Rejected: comparing the texts. The final transcript of a turn can differ from its request by a comma.

### The write

One transaction writes the person's message and the reply, both with `voice: true`. It creates no run and no steering row. The reply marks the conversation unread, as any reply of the bot does, and an open conversation reads it as it arrives. It notifies no one. If the reply is missing, it writes the message alone. The open thread is notified after the commit.

While a run waits for a secret, held words are dropped. The person may have said the secret aloud. The server checks when the person's turn ends, because the card can close before the write, and again in the transaction. The words of a request refused for a secret are never held, so they are not written once the card closes either.

A failed write is logged and the conversation goes on. Shutdown waits for a write, as it does for a request.

## 3. How a spoken sentence stays data

The voice hears the person and receives the bot's answers. An answer can quote a hostile mail, so the voice can be led to say anything.

- **It is never the bot's own words.** The reply has no run and carries `voice`. The history gives it to the bot in the user role, as quoted data in `<voice_reply>`. A compaction transcript is built from the same turns.
- **It cannot leave its block.** `escapePromptData` escapes the angle brackets, so a spoken `</voice_reply>` stays text.
- **It starts nothing.** No run, no steering, no answer to a waiting card.
- **It approves nothing.** The approval check reads the prompt of the task, and an exchange has no task. The person's side does count as a message from them, as typed small talk does: a run that another bot started may then save a note for its bot.
- **The person's side keeps its warning.** The bot reads it as a microphone transcript.

Memory search, the nightly review and the external agents' reading tool still name the author of the reply "bot". The nightly review also takes `voice: true` to mean a microphone transcript. Slice 2 names the author "voice", corrects that sentence and labels the compaction transcript the same way. It also stops a hidden browser tab from notifying these words under the bot's name. It merges before a real person tests the voice.

## 4. The mark

`projectThread` already passes `voice` on the person's messages. It gains it on the bot's. Web and iPhone draw the glyph of the button that opens voice mode under each reply the voice gave alone, with the accessible name "Voice". It sits on the page under the bubble, from the text's left edge, so the bubble keeps its height, and the normal gap between groups follows it. There is no visible word. The person's spoken messages have no mark.

A reply renders without remote images, as a routine's message does. Automatic read-aloud skips it, because a second open window would say it again.

## 5. Tests

All tests use the scripted provider.

- An exchange without a request is written once, without a run.
- A request that arrives while the voice speaks gives one message with a run and no exchange.
- The first half of a split sentence is written, and the second is sent.
- A waiting phrase and a repeated answer are not written.
- Held words are written when the session ends, and shutdown waits for them.
- The words of a refused request are written, but nothing is while a secret is asked.
- A hostile spoken reply, written and then read through the history, stays escaped data in the user role.

## 6. Slices

| # | Branch | Content | Lines |
| --- | --- | --- | ---: |
| 1 | `up/voice-live-4-exchange` | `turnId`, the rules of section 2, the write, this note | 350 |
| 2 | `up/voice-live-4-author` | The author "voice" in memory search, the nightly review and the external agents' tool, and the compaction label | 120 |
| 3 | `up/voice-live-4-thread-mark` | The mark on web and iPhone, with screenshots | 300 |

## 7. Limits

- **The end of the last sentence can be lost.** The adapter ignores turns that the provider finishes after the close command, and the provider often finishes the last turn only then (measured, 4 of 5). Reading them needs a change to the closing contract. Measure how often it happens first.
- **Words added after a request in the same turn.** They are written only if the provider requests them too. It did each time this was measured.
- **Two requests in one turn, one refused.** The id is marked for the turn, not for the request. If a card changes state between the two requests, the words of the refused one are not written.
- **Speech that overlaps the voice.** The order is unknown. If the person speaks during a waiting phrase and that phrase ends last, it is written as the reply to the new words. If a request arrives before the voice's previous answer ends, the earlier words are written without that answer. Check both in the microphone trial.
- **A voice's turn that ends before the person's turn.** Unknown. The words would be written with the next reply or at the end, and this reply would be lost.
- **A first request after the voice has finished.** Unknown. The exchange and the request would both be written.
- **Echo.** If the microphone picks up the voice, the thread can show its words as the person's. The same is already true of a request.

## 8. Independent review

A founding engineer reviewed this note and found it proportionate. Every correction was accepted: refused requests keep their words, overlapping speech is listed in section 7, section 3 says what the person's side can still do, slice 2 covers the compaction label, and slice 3 covers read-aloud.
