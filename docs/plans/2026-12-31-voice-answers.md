# Answer a question and refuse a card by voice

A question never blocks the voice more than the keyboard: whatever the person asks while it waits goes to the bot and closes it. A draft is the same, except for a yes or an order to send it. The person can also refuse an approval or a draft by voice. Approving, and entering a secret, stay on the screen. It builds on [what the voice answers alone](2026-12-31-voice-exchanges.md).

"Measured" means seen in earlier trials against the provider. "Unknown" means nobody has seen it.

## 1. When the voice has just spoken about a card

`voice-loop.ts` keeps one value per session, the announced card. For a question, only its entry id counts. For a "no" to an approval or a draft, the loop also needs to know whether the voice has finished a turn since, whether speech came after that, and the first turn of the person that ended after that.

| Event | Effect |
| --- | --- |
| The server gives the voice a text about a card | That card becomes the announced card. |
| The card that was announced refuses a request | It stays announced. If it was said, it still counts as said, and its first sentence stays the same, or becomes the refused request if there was none. |
| Another sentence than the card's answer could not be sent | The card stays announced if it was said. Its first sentence stays the same, or becomes the failed request if there was none. |
| The server gives the voice a message before the run ends | The card stays announced. The next voice's turn to end is taken as this message's. |
| The server gives the voice any other text | No card is announced. |
| A voice's turn ends | The loop first tries to settle the announced card with the sentence the voice kept: see below. Then the card counts as said, unless the turn is taken as a message's. |
| A person's turn ends that made no request | If the card was said and no turn is remembered yet, this turn is the first sentence. |
| A request arrives | It takes the announced card, and none is left. A "no" counts only if the card was said, its turn made no earlier request, and no other turn is the first sentence. |

The loop remembers the id of every turn that made a request, refused ones included. The end of such a turn arrives late, and must not pass for a new sentence. A second request from the same turn holds only the words added since the first, so it is not a whole sentence.

A request dropped by the speech barrier takes nothing. All of it stays in memory and ends with the session.

OpenAI sends a request before its own turn ends, and Gemini after (measured for both). Remembering the turn accepts the two orders.

With OpenAI, the end of the person's turn is no use for the decision. It arrives seconds after the request, or only when the session closes (measured, 4 of 5). The request holds the person's own transcript, so the server decides on it.

The person may start to speak before the voice's turn ends, as long as the turn ends before their "no" arrives as a request. In one trial of five it ended after the "yes" had started. If it ends later still, the voice points to the screen.

### When the voice replies without a request

The voice model sometimes replies to an answer or a "no" by itself. When its turn ends, `settle` passes the person's sentence to the card if all of this is true:

- the sentence is the only one held, and its turn made no request;
- the person has spoken since the last request;
- the card still waits;
- for a question, the whole sentence is one of its choices. The person may begin it before the voice has finished asking, but it must end after the card was given to the voice: an older "yes" answers nothing;
- for an approval or a draft, it is a refusal of the closed list, it is the first sentence since the card was said, and speech came after that. A "no" said before the card, whose turn ends after it, refuses nothing by itself.

| The voice kept | Question | Approval or draft | Secret, or several questions |
| --- | --- | --- | --- |
| Exactly one of the choices | Answers it | Nothing | Nothing |
| A plain "no" | Nothing, unless "No" is a choice | Refuses it | Nothing |
| Anything else, "yes" included | Nothing, unless it is a choice | Nothing | Nothing |

`isSpokenChoice` in `packages/core` ignores case, accents on Latin letters, punctuation, symbols and spaces. It compares the sentence with the options as the voice says them, so "Monday" matches "1. Monday". Nothing matches if two options become the same, if several can be chosen, or if the voice leaves the options to the screen.

The sentence uses up the speech, as a request does. The run's next card or result goes to the request that announced the card. After a refusal, that request first gets "You refused it.", so the person hears a refusal they did not mean. A "no" is not written in the thread. If the send fails or the card refuses the sentence, it is written with the voice's reply, as small talk is.

The loop remembers the last sentence that settled a card, and ignores a late request with the same turn and the same words. If that request holds more words, it is sent whole, and the bot reads the first words twice.

## 2. Answer a question

`sendThreadMessage` gives the text the path of a typed answer, in its transaction and under the thread lock. It does not matter whether the voice has said the question, what was said in between, or whether the sentence is about the question. The bot reads it next to its own questions. If it asks for something else, the bot does that instead of asking again.

As with the keyboard, the request is refused if the card cannot be read, or if the bot has another active run.

The send says whether it closed a card. The run's next card or result goes to the request that answered, and only to it. If the card was answered on the screen meanwhile, the sentence joins the run like any other message. If the run ends without reading it, the result goes to the oldest request, and the sentence is followed to the run that reads it. If the session was not following that run, it starts after the last message before the sentence, so it never reads an old message as the result.

When a single question opens, the voice says the question, then its options in order, joined by "or". It no longer says to answer on the screen. If the text is too long, the question is shortened and the options stay. Options that take more than 500 characters to say are left to the screen: the voice then says only the question. The descriptions of the options and the recommended one stay on the screen.

The answer in a request is not compared to the options. The bot reads the sentence next to its own question and options, so "the second one" is an answer. The voice says every question of a card that holds several, without their options, and the bot asks again for what the answer leaves out.

### Correct a draft

While a draft waits, a request also takes the path of typed text. The draft is put away unsent, the bot reads the sentence and writes the draft again or does what was asked. The request that put it away hears the next card or the result. Two sentences do not take this path:

- **A plain "no"** refuses the card, as section 3 says.
- **A yes, or an order to send** ("ok", "yes, send it") leaves the draft waiting. The voice says that the request was not passed on and that approval is given on the screen. `isSpokenAgreement` in `packages/core` knows closed lists in French and English, and the whole sentence must come from them. A yes or an order to send followed by anything else, as in "ok, make it ten minutes" or "send it to Marie instead", is a correction.

The draft also stays if the bot has another active run. Security approvals and proposals, such as a routine or a channel, always stay on the screen. Putting a proposal away with a text would let a spoken yes reach the bot as an answer to it.

## 3. Refuse a card

`isSpokenRefusal(text)` in `packages/core` compares the whole text to the seven words of the closed list, without punctuation, case or spaces.

When `sendThreadMessage` refuses a text for an approval or a draft, `sendVoiceMessage` answers the card "deny" through `answerRunInput`, the path of the button, and wakes the run, if:

- the text is a refusal;
- the waiting card is the announced one;
- no other run of the thread waits for an answer.

The voice is told what was refused. The run's next card or result then goes to the request that refused, as it does for an answer.

If the card was already answered on the screen, nothing is refused and the "no" joins the run like any other message. Any other text leaves an approval alone, and section 2 says what it does to a draft. When a card refuses a request, the voice is told first that the request was not passed on, then what waits and that approval is given on the screen. This holds for every kind of card.

## 4. Slices

| # | Branch | Content |
| --- | --- | --- |
| 1 | `up/voice-live-5-answer` | Sections 1 and 2, this note |
| 2 | `up/voice-live-5-refuse` | Section 3 |
| 3 | `up/voice-live-5-options` | The options of a single question, in section 2 |

## 5. Limits

- **A yes that is not in the list.** "Hmm, yes" puts the draft away unsent, and the bot writes it again.
- **Changes typed on a draft's card.** A spoken correction puts away the draft as the bot wrote it. What the person typed on the card without sending is lost.
- **A pause after "no".** If the provider sends "no" as a request before the person adds "change the date", the card is refused. Waiting for the end of the turn would take seconds or never finish.
- **A turn that is not about the card.** If the voice finishes "I'm looking into it" just after the server gave it the card, the card counts as said too early. The gap lasts as long as what the voice was saying: a few seconds for a waiting phrase, longer for a result it was reading. A "no" about that result then refuses the card.
- **A "no" or a choice meant for something else.** A choice settles the question if it is the whole sentence and ends after the card was given to the voice. A "no" settles the card if it is the first sentence after it, or after the unrelated turn above. Both do even if the voice kept them. The adapters report the end of a voice's turn, not its start, so the loop cannot tell which turn says the card. The person hears "You refused it." after a refusal, and the bot's next words after an answer.
- **A result of another run between the card and the next sentence.** The loop then forgets the card and what was said about it. A choice or a "no" that the voice keeps then settles nothing. A request still answers a question. This needs two runs followed at once. The answer to a sentence withheld because it may contain a secret forgets the card in the same way.
- **The voice's own words heard by the microphone.** If echo cancellation fails and the transcript of the echo is exactly one choice, it answers the question as a kept sentence would. An approval or a draft can only be refused this way. Measure it in the microphone trial.
- **A "no" spoken over the end of the voice's turn.** Its speech came before the card counted as said, so a kept "no" does not refuse the card. A request for it still can. If the voice keeps it, only the screen can, even if the person repeats it.
- **A sentence said before the card, whose turn ends after it, followed by new speech.** Speech does not name its turn. If the person speaks again and the voice's turn ends before that new turn does, the earlier "no" refuses the card. Gemini reports speech only when the turn ends, so there the late end alone is enough. How often turns that made no request end late is unknown. Measure it in the microphone trial.
- **A new sentence that starts before the voice's reply ends.** If the kept sentence settles the card then, it uses up the speech of both. A request for the new sentence is dropped if no more speech comes before it. Its words still go to the thread.
- **A first sentence that makes no request and whose turn ends late.** The server cannot see it, so a "no" that comes next counts as the first.
- **A message of another run between the card and the next sentence.** The card stays announced, so a "no" meant for the message refuses the card. This needs two runs followed at once.
- **A message and a card said in one turn.** That turn is taken as the message's, so the card does not count as said yet. The next "no" is not taken, and the voice says the card again.
- **A waiting phrase that ends after a message is handed over.** Its turn is taken as the message's. If a draft arrives while the voice says the message, the draft then counts as said, and a "no" to the message refuses it.
- **Two messages said in one turn, or a message the person spoke over.** The next card does not count as said after its own turn. The first "no" is not taken, and the voice says the card again.
- **Options that the voice leaves out.** Its instructions say not to read out lists, and it rewords what the server gives it. Whether it says every option is unknown. Measure it in the microphone trial.
- **A question that takes several options.** The voice joins them with "or" and does not say that several can be chosen.

## 6. Independent review

A founding engineer reviewed this note and found it proportionate. Every correction was accepted, except one cut.

- Rejected: clearing the card when a turn ends without a request, instead of remembering that turn. With Gemini every turn ends before its request, so no answer or refusal would ever count.
- Added: the ids of refused requests' turns, the rule for a second request from one turn, the start of a run not yet followed, the wake-up after a refusal and a card answered meanwhile.
- Decided by the product owner: refusal ships to the feature branch with these limits, and a microphone trial measures them before `main`.
