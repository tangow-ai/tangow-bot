import type { EntryId, ThreadEntry } from "@tangow/contracts";
import type { ThreadRow } from "./session-log/project-thread-view.js";
import { speechFromBlocks } from "./speech-text.js";

/** What the voice is saying in its turn, for a person who reads it instead. */
export type VoiceWords = {
  text: string;
  /** The thread holds the same thing in the bot's own words, or will. */
  repeats: boolean;
  /** The thread's last voice reply as they began: null without one, absent while out of reach. */
  before?: string | null;
};

export const VOICE_WORDS_ID = "voice-words" as EntryId;

type VoiceReply = { id: string; text: string };

export function lastVoiceReply(entries: readonly ThreadEntry[]): VoiceReply | null {
  const reply = entries.findLast(
    (entry) => entry.type === "bot.text" && entry.payload.voice === true,
  );
  return reply?.type === "bot.text"
    ? { id: reply.id, text: speechFromBlocks(reply.payload.blocks) }
    : null;
}

/** `reply` is the thread's last voice reply now, undefined while the thread is out of reach. */
export function followVoiceWords(
  words: VoiceWords | null,
  said: Pick<VoiceWords, "text" | "repeats">,
  reply: VoiceReply | null | undefined,
): VoiceWords | null {
  if (!said.text) return null;
  if (words && said.text.startsWith(words.text)) return { ...words, ...said };
  return { ...said, before: reply === undefined ? undefined : (reply?.id ?? null) };
}

/** What the conversation shows of them: nothing once it holds the same thing. */
export function unwrittenWords(words: VoiceWords | null, reply: VoiceReply | null) {
  if (!words || words.repeats) return undefined;
  const saved =
    words.before === undefined
      ? reply?.text.startsWith(words.text)
      : (reply?.id ?? null) !== words.before;
  return saved ? undefined : words.text;
}

/** Words that have not changed for this long are taken as whole. */
export const WORDS_SETTLE_MS = 1_000;

/** How long words stay where nothing else keeps them, from the last one. */
export const readingTime = (text: string) => Math.min(20_000, 3_000 + 60 * text.length);

/** The voice's words as the answer being written that ends the thread. */
export function voiceWordsRow(botId: string, text: string): ThreadRow {
  return {
    item: {
      kind: "message",
      role: "bot",
      id: VOICE_WORDS_ID,
      ts: new Date().toISOString(),
      botId,
      blocks: [{ kind: "progress", text }],
      voice: true,
      live: true,
    },
    firstOfGroup: true,
    lastOfGroup: true,
    reactions: [],
  };
}
