# Answer a question and refuse a card by voice

While a card waits, the live voice sends nothing to the bot and points to the screen. This note lets the person answer a question and refuse a card by voice. Approving stays on the screen. It builds on [what the voice answers alone](2026-12-31-voice-exchanges.md).

"Measured" means seen in earlier trials against the provider. "Unknown" means nobody has seen it.

## 1. When the voice has just spoken about a card

`voice-loop.ts` keeps one value per session, the announced card: the entry id of the card, whether the voice has finished a turn since, and the first turn of the person that ended after that.

| Event | Effect |
| --- | --- |
| The server gives the voice a text about a card | That card becomes the announced card. |
| The card that was announced refuses a request | It stays announced. If it was said, it still counts as said, and its first sentence stays the same, or becomes the refused request if there was none. |
| The server gives the voice any other text | No card is announced. |
| A voice's turn ends | The announced card counts as said. |
| A person's turn ends that made no request | If the card was said and no turn is remembered yet, this turn is the first sentence. |
| A request arrives | It takes the announced card, and none is left. It counts only if the card was said, its turn made no earlier request, and no other turn is the first sentence. |

The loop remembers the id of every turn that made a request, refused ones included. The end of such a turn arrives late, and must not pass for a new sentence. A second request from the same turn holds only the words added since the first, so it is not a whole sentence.

A request dropped by the speech barrier takes nothing. All of it stays in memory and ends with the session.

OpenAI sends a request before its own turn ends, and Gemini after (measured for both). Remembering the turn accepts the two orders.

With OpenAI, the end of the person's turn is no use for the decision. It arrives seconds after the request, or only when the session closes (measured, 4 of 5). The request holds the person's own transcript, so the server decides on it.

The person may start to speak before the voice's turn ends, as long as the turn ends before their request arrives. In one trial of five it ended after the "yes" had started. If it ends later still, the voice points to the screen.

## 2. Answer a question

The loop passes the entry id of the announced card to `sendVoiceMessage`. `sendThreadMessage` checks it in its transaction, under the thread lock. It lets the text through only if:

- the card is the one the bot waits on now, and the bot's only active run waits on it;
- it is a question, not a draft, an approval or a secret;
- it holds one question.

The text then takes the path of a typed answer. Otherwise the request is refused as today and the voice points to the screen.

The run's next card or result goes to the request that answered, and only to it. If the card was answered on the screen meanwhile, the sentence joins the run like any other message. If the run ends without reading it, the result goes to the oldest request, and the sentence is followed to the run that reads it. If the session was not following that run, it starts after the last message before the card, so it never reads an old message as the result.

When a single question opens, the voice says the question, then its options in order, joined by "or". It no longer says to answer on the screen. If the text is too long, the question is shortened and the options stay. Options that take more than 500 characters to say are left to the screen: the voice then says only the question. The descriptions of the options and the recommended one stay on the screen.

The answer is not compared to the options. The bot reads the sentence next to its own question and options, so "the second one" is an answer. A card with several questions still points to the screen.

## 3. Refuse a card

`isSpokenRefusal(text)` in `packages/core` compares the whole text to the seven words of the closed list, without punctuation, case or spaces.

When `sendThreadMessage` refuses a text for an approval or a draft, `sendVoiceMessage` answers the card "deny" through `answerRunInput`, the path of the button, and wakes the run, if:

- the text is a refusal;
- the waiting card is the announced one;
- no other run of the thread waits for an answer.

The voice is told what was refused. The run's next card or result then goes to the request that refused, as it does for an answer.

If the card was already answered on the screen, nothing is refused and the "no" joins the run like any other message. Any other text, "yes" included, leaves the card alone, and the voice says that approval is given on the screen.

## 4. Slices

| # | Branch | Content |
| --- | --- | --- |
| 1 | `up/voice-live-5-answer` | Sections 1 and 2, this note |
| 2 | `up/voice-live-5-refuse` | Section 3 |
| 3 | `up/voice-live-5-options` | The options of a single question, in section 2 |

## 5. Limits

- **A pause after "no".** If the provider sends "no" as a request before the person adds "change the date", the card is refused. Waiting for the end of the turn would take seconds or never finish.
- **A turn that is not about the card.** If the voice finishes "I'm looking into it" just after the server gave it the card, the card counts as said too early. The gap lasts as long as what the voice was saying: a few seconds for a waiting phrase, longer for a result it was reading. The person's next sentence, even about that result, then answers the card, and a "no" refuses it.
- **A first sentence that makes no request and whose turn ends late.** The server cannot see it, so the next sentence counts as the first.
- **Options that the voice leaves out.** Its instructions say not to read out lists, and it rewords what the server gives it. Whether it says every option is unknown. Measure it in the microphone trial.
- **A question that takes several options.** The voice joins them with "or" and does not say that several can be chosen.

## 6. Independent review

A founding engineer reviewed this note and found it proportionate. Every correction was accepted, except one cut.

- Rejected: clearing the card when a turn ends without a request, instead of remembering that turn. With Gemini every turn ends before its request, so no answer or refusal would ever count.
- Added: the ids of refused requests' turns, the rule for a second request from one turn, the start of a run not yet followed, the wake-up after a refusal and a card answered meanwhile.
- Decided by the product owner: refusal ships to the feature branch with these limits, and a microphone trial measures them before `main`.
