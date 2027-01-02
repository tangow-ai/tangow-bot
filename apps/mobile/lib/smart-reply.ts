import type { ThreadRow } from "@tangow/core";
import { plainText } from "@tangow/core";
import type { MobileMessage } from "./api";

type SmartReplyEntry = { id: string; text: string; senderId: string; sentAt: number };

export type SmartReplyConversation = {
  threadId: string;
  selfId: string;
  entries: SmartReplyEntry[];
  names: Record<string, string>;
};

const SELF = "self";
/** Smart Reply answers the last few lines of a chat; a long history only drowns them. */
const MAX_ENTRIES = 6;
/** A long reply's question usually comes last, so its end is what the keyboard keeps. */
const MAX_ENTRY_CHARS = 300;

// keepUnchangedRows preserves finished messages while new tokens arrive. Only the
// text is intrinsic to the message. Sender names and the viewer can still change.
const textByMessage = new WeakMap<MobileMessage, string>();

function smartReplyText(message: MobileMessage): string {
  const cached = textByMessage.get(message);
  if (cached !== undefined) return cached;

  const markdown = message.blocks
    .flatMap((block) => (block.kind === "text" || block.kind === "ask" ? [block.text] : []))
    .join("\n");
  const text = plainText(markdown.slice(-MAX_ENTRY_CHARS * 4))
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(text);
  const result =
    chars.length > MAX_ENTRY_CHARS ? `…${chars.slice(-MAX_ENTRY_CHARS + 1).join("")}` : text;
  textByMessage.set(message, result);
  return result;
}

/**
 * The thread's last words as the iOS keyboard reads them for Smart Reply. A reply still
 * streaming is not there yet; when the last finished message has no words (a photo, a card),
 * there is nothing to answer, so the conversation is empty rather than ending on an older one.
 */
export function smartReplyConversation(
  rows: readonly Pick<ThreadRow, "item">[],
  options: {
    threadId: string;
    viewerUserId: string | undefined;
    viewerName: string | undefined;
    /** A person's message without an author is the group creator's. */
    creatorId: string | undefined;
    botName: (botId: string) => string | undefined;
    personName: (userId: string) => string | undefined;
  },
): SmartReplyConversation {
  const names: Record<string, string> = options.viewerName ? { [SELF]: options.viewerName } : {};
  const entries: SmartReplyEntry[] = [];
  for (let index = rows.length - 1; index >= 0 && entries.length < MAX_ENTRIES; index--) {
    const item = rows[index]?.item;
    if (item?.kind !== "message" || (item.role === "bot" && item.live)) continue;
    const text = smartReplyText(item);
    if (!text) {
      if (entries.length === 0) break;
      continue;
    }
    let senderId = SELF;
    let name: string | undefined;
    if (item.role === "bot" && item.voice) {
      senderId = "voice";
    } else if (item.role === "bot") {
      senderId = `bot:${item.botId}`;
      name = options.botName(item.botId);
    } else if (item.agent) {
      name = item.agent.name;
      senderId = `agent:${name}`;
    } else {
      const authorId = item.authorId ?? options.creatorId;
      if (authorId && options.viewerUserId && authorId !== options.viewerUserId) {
        senderId = `user:${authorId}`;
        name = options.personName(authorId);
      }
    }
    if (name) names[senderId] = name;
    entries.unshift({ id: item.id, text, senderId, sentAt: Date.parse(item.ts) });
  }
  return { threadId: options.threadId, selfId: SELF, entries, names };
}
