import { expect, it } from "vitest";
import type { VoiceWords } from "./live-voice-words.js";
import { followVoiceWords, unwrittenWords } from "./live-voice-words.js";

const reply = (id: string, text: string) => ({ id, text });
type Reply = ReturnType<typeof reply> | null | undefined;

/** What is left to write after each `[text, last voice reply in the thread, repeats]`. */
function written(...said: [text: string, reply: Reply, repeats?: boolean][]) {
  let words: VoiceWords | null = null;
  return said.map(([text, last, repeats = false]) => {
    words = followVoiceWords(words, { text, repeats }, last);
    return unwrittenWords(words, last ?? null);
  });
}

const earlier = reply("1", "Yes.");

it.each<[string, Parameters<typeof written>, ReturnType<typeof written>]>([
  [
    "they grow",
    [
      ["Yes", null],
      ["Yes, on", null],
    ],
    ["Yes", "Yes, on"],
  ],
  [
    "they start like the reply before them",
    [
      ["Yes", earlier],
      ["Yes.", earlier],
    ],
    ["Yes", "Yes."],
  ],
  [
    "they are saved",
    [
      ["No", earlier],
      ["No", reply("2", "No.")],
    ],
    ["No", undefined],
  ],
  [
    "the last of them come after the saved reply",
    [
      ["No", earlier],
      ["No, not", reply("2", "No, not now.")],
    ],
    ["No", undefined],
  ],
  [
    "the next ones follow a saved reply",
    [
      ["No", earlier],
      ["No", reply("2", "No.")],
      ["Why", reply("2", "No.")],
    ],
    ["No", undefined, "Why"],
  ],
  [
    "the bot answers in its own words",
    [
      ["Let me", null],
      ["Let me", null, true],
    ],
    ["Let me", undefined],
  ],
  [
    "they are withdrawn",
    [
      ["Not sent", null],
      ["", null],
    ],
    ["Not sent", undefined],
  ],
  [
    "they were saved out of reach",
    [
      ["No", undefined],
      ["No, not", reply("2", "No, not now.")],
    ],
    ["No", undefined],
  ],
])("writes the voice's words when %s", (_when, said, shown) => {
  expect(written(...said)).toEqual(shown);
});
