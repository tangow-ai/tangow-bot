import type { EntryId, Run, ThreadEntry } from "@tangow/contracts";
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

/**
 * Whether the run answers what the person asked aloud after `since`, so that the voice reports it:
 * the last request before it started, or one that joined it. A sentence the voice answered alone is
 * no request. Once a helper wrote back, it may be what woke a follow-up.
 */
export function answersSpokenRequest(
  run: { trigger: Run["trigger"]; startedAt: string },
  entries: readonly ThreadEntry[],
  since: number,
): boolean {
  if (run.trigger !== "user" && run.trigger !== "follow_up") return false;
  const began = Date.parse(run.startedAt);
  const requests = entries.filter(
    (entry) => entry.type === "user.message" && (!entry.payload.voice || entry.payload.clientNonce),
  );
  const last = requests.findLastIndex((entry) => Date.parse(entry.ts) <= began);
  const mayBeWoken =
    run.trigger === "follow_up" &&
    entries.some(
      ({ type, seq, ts }) =>
        (type === "helper.report" || type === "helper.question") &&
        seq > since &&
        Date.parse(ts) <= began,
    );
  return requests
    .slice(mayBeWoken ? last + 1 : Math.max(last, 0))
    .some((entry) => entry.seq > since && entry.type === "user.message" && entry.payload.voice);
}
