import type { EntryId, ThreadEntry } from "@tangow/contracts";
import type { ThreadRow } from "./session-log/project-thread-view.js";
import { speechFromBlocks } from "./speech-text.js";

/** What the voice is saying in its turn, for a person who reads it instead. */
export type VoiceWords = {
  text: string;
  /** The thread holds the same thing in the bot's own words, or will. */
  repeats: boolean;
  /** The `seq` the thread ended at as they began, absent while it was out of reach. */
  after?: number;
};

export const VOICE_WORDS_ID = "voice-words" as EntryId;

type VoiceReply = { seq: number; text: string };

export function lastVoiceReply(entries: readonly ThreadEntry[]): VoiceReply | null {
  const reply = entries.findLast(
    (entry) => entry.type === "bot.text" && entry.payload.voice === true,
  );
  return reply?.type === "bot.text"
    ? { seq: reply.seq, text: speechFromBlocks(reply.payload.blocks) }
    : null;
}

/** `end` is the `seq` the thread ends at now, undefined while it is out of reach. */
export function followVoiceWords(
  words: VoiceWords | null,
  said: Pick<VoiceWords, "text" | "repeats">,
  end: number | undefined,
): VoiceWords | null {
  if (!said.text) return null;
  if (words && said.text.startsWith(words.text)) return { ...words, ...said };
  return { ...said, after: end };
}

/** What the conversation shows of them: nothing once it holds the same thing. */
export function unwrittenWords(words: VoiceWords | null, reply: VoiceReply | null) {
  if (!words || words.repeats) return undefined;
  const saved =
    reply &&
    (words.after === undefined ? reply.text.startsWith(words.text) : reply.seq > words.after);
  return saved ? undefined : words.text;
}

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
