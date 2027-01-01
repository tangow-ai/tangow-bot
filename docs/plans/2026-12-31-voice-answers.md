# Answer a question and refuse a card by voice

While a card waits, the live voice sends nothing to the bot and points to the screen. This note lets the person answer a question and refuse a card by voice. Approving stays on the screen. It builds on [what the voice answers alone](2026-12-31-voice-exchanges.md).

"Measured" means seen in earlier trials against the provider. "Unknown" means nobody has seen it.

## 1. When the voice has just spoken about a card

`voice-loop.ts` keeps one value per session, the announced card: the entry id of the card, whether the voice has finished a turn since, whether speech came after that, and the first turn of the person that ended after that.

| Event | Effect |
| --- | --- |
| The server gives the voice a text about a card | That card becomes the announced card. |
| The card that was announced refuses a request | It stays announced. If it was said, it still counts as said, and its first sentence stays the same, or becomes the refused request if there was none. |
| Another sentence than the card's answer could not be sent | The card stays announced if it was said. Its first sentence stays the same, or becomes the failed request if there was none. |
| The server gives the voice a message before the run ends | The card stays announced. The next voice's turn to end is taken as this message's. |
| The server gives the voice any other text | No card is announced. |
| A voice's turn ends | The loop first tries to settle the announced card with the sentence the voice kept: see below. Then the card counts as said, unless the turn is taken as a message's. |
| A person's turn ends that made no request | If the card was said and no turn is remembered yet, this turn is the first sentence. |
| A request arrives | It takes the announced card, and none is left. It counts only if the card was said, its turn made no earlier request, and no other turn is the first sentence. |

The loop remembers the id of every turn that made a request, refused ones included. The end of such a turn arrives late, and must not pass for a new sentence. A second request from the same turn holds only the words added since the first, so it is not a whole sentence.

A request dropped by the speech barrier takes nothing. All of it stays in memory and ends with the session.

OpenAI sends a request before its own turn ends, and Gemini after (measured for both). Remembering the turn accepts the two orders.

With OpenAI, the end of the person's turn is no use for the decision. It arrives seconds after the request, or only when the session closes (measured, 4 of 5). The request holds the person's own transcript, so the server decides on it.

The person may start to speak before the voice's turn ends, as long as the turn ends before their request arrives. In one trial of five it ended after the "yes" had started. If it ends later still, the voice points to the screen.

### When the voice replies without a request

The voice model sometimes replies to an answer or a "no" by itself. When its turn ends, `settle` passes the person's sentence to the card if all of this is true:

- the sentence is the first one since the card was said, the only one held, and its turn made no request;
- the person has spoken since the last request, and speech came after the voice said the card: a sentence said before the card, whose turn ends after it, settles nothing by itself;
- the card still waits;
- for a question, the whole sentence is one of its choices; for an approval or a draft, it is a refusal of the closed list.

| The voice kept | Question | Approval or draft | Secret, or several questions |
| --- | --- | --- | --- |
| Exactly one of the choices | Answers it | Nothing | Nothing |
| A plain "no" | Nothing, unless "No" is a choice | Refuses it | Nothing |
| Anything else, "yes" included | Nothing, unless it is a choice | Nothing | Nothing |

`isSpokenChoice` in `packages/core` ignores case, accents on Latin letters, punctuation, symbols and spaces. It compares the sentence with the options as the voice says them, so "Monday" matches "1. Monday". Nothing matches if two options become the same, if several can be chosen, or if the voice leaves the options to the screen.

The sentence uses up the speech, as a request does. The run's next card or result goes to the request that announced the card. After a refusal, that request first gets "You refused it.", so the person hears a refusal they did not mean. A "no" is not written in the thread. If the send fails or the card refuses the sentence, it is written with the voice's reply, as small talk is.

The loop remembers the last sentence that settled a card, and ignores a late request with the same turn and the same words. If that request holds more words, it is sent whole, and the bot reads the first words twice.

## 2. Answer a question

The loop passes the entry id of the announced card to `sendVoiceMessage`. `sendThreadMessage` checks it in its transaction, under the thread lock. It lets the text through only if:

- the card is the one the bot waits on now, and the bot's only active run waits on it;
- it is a question, not a draft, an approval or a secret;
- it holds one question.

The text then takes the path of a typed answer. Otherwise the request is refused as today and the voice points to the screen.

The run's next card or result goes to the request that answered, and only to it. If the card was answered on the screen meanwhile, the sentence joins the run like any other message. If the run ends without reading it, the result goes to the oldest request, and the sentence is followed to the run that reads it. If the session was not following that run, it starts after the last message before the card, so it never reads an old message as the result.

When a single question opens, the voice says the question, then its options in order, joined by "or". It no longer says to answer on the screen. If the text is too long, the question is shortened and the options stay. Options that take more than 500 characters to say are left to the screen: the voice then says only the question. The descriptions of the options and the recommended one stay on the screen.

The answer in a request is not compared to the options. The bot reads the sentence next to its own question and options, so "the second one" is an answer. A card with several questions still points to the screen.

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
- **A "no" or a choice meant for something else.** If it is the first sentence after the card, or after the unrelated turn above, it settles the card even if the voice kept it. The adapters report the end of a voice's turn, not its start, so the loop cannot tell which turn says the card. The person hears "You refused it." after a refusal, and the bot's next words after an answer.
- **A result of another run between the card and the next sentence.** The loop then forgets the card and what was said about it. If the card later refuses a request, the next sentence can answer it. This needs two runs followed at once. The answer to a sentence withheld because it may contain a secret forgets the card in the same way.
- **The voice's own words heard by the microphone.** If echo cancellation fails and the transcript of the echo is exactly one choice, it answers the question as a kept sentence would. An approval or a draft can only be refused this way. Measure it in the microphone trial.
- **An answer spoken over the end of the voice's turn.** Its speech came before the card counted as said, so a kept sentence does not settle the card. A request for that sentence still can. If the voice keeps it, only the screen can, even if the person repeats it.
- **A sentence said before the card, whose turn ends after it, followed by new speech.** Speech does not name its turn. If the person speaks again and the voice's turn ends before that new turn does, the earlier "no" or choice settles the card. Gemini reports speech only when the turn ends, so there the late end alone is enough. How often turns that made no request end late is unknown. Measure it in the microphone trial.
- **A new sentence that starts before the voice's reply ends.** If the kept sentence settles the card then, it uses up the speech of both. A request for the new sentence is dropped if no more speech comes before it. Its words still go to the thread.
- **A first sentence that makes no request and whose turn ends late.** The server cannot see it, so the next sentence counts as the first.
- **A message of another run between the card and the next sentence.** The card stays announced, so a "no" meant for the message refuses the card. This needs two runs followed at once.
- **A message and a card said in one turn.** That turn is taken as the message's, so the card does not count as said yet. The next answer or "no" is refused, and the voice says the card again.
- **A waiting phrase that ends after a message is handed over.** Its turn is taken as the message's. If a draft arrives while the voice says the message, the draft then counts as said, and a "no" to the message refuses it.
- **Two messages said in one turn, or a message the person spoke over.** The next card does not count as said after its own turn. The first answer or "no" is refused, and the voice says the card again.
- **Options that the voice leaves out.** Its instructions say not to read out lists, and it rewords what the server gives it. Whether it says every option is unknown. Measure it in the microphone trial.
- **A question that takes several options.** The voice joins them with "or" and does not say that several can be chosen.

## 6. Independent review

A founding engineer reviewed this note and found it proportionate. Every correction was accepted, except one cut.

- Rejected: clearing the card when a turn ends without a request, instead of remembering that turn. With Gemini every turn ends before its request, so no answer or refusal would ever count.
- Added: the ids of refused requests' turns, the rule for a second request from one turn, the start of a run not yet followed, the wake-up after a refusal and a card answered meanwhile.
- Decided by the product owner: refusal ships to the feature branch with these limits, and a microphone trial measures them before `main`.
