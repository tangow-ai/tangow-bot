import type { ThreadItem } from "@tangow/contracts";
import { plainText } from "@tangow/core";
import { requireOptionalNativeModule } from "expo";

type SmartReplyEntry = { id: string; text: string; senderId: string; sentAt: number };

export type SmartReplyConversation = {
  threadId: string;
  selfId: string;
  entries: SmartReplyEntry[];
  names: Record<string, string>;
};

/** iOS only: Android has no such keyboard API, so the module is absent there. */
const native = requireOptionalNativeModule<{
  setConversation(viewTag: number, conversation: SmartReplyConversation): Promise<void>;
}>("TangowSmartReply");

const SELF = "self";
/** Smart Reply answers the last few lines of a chat; a long history only drowns them. */
const MAX_ENTRIES = 6;
/** A long reply's question usually comes last, so its end is what the keyboard keeps. */
const MAX_ENTRY_CHARS = 300;

/** Plain words as a chat message reads: no markdown syntax and no emoji. */
function smartReplyText(markdown: string): string {
  const text = plainText(markdown)
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(text);
  return chars.length > MAX_ENTRY_CHARS ? `…${chars.slice(-MAX_ENTRY_CHARS + 1).join("")}` : text;
}

/**
 * The thread's last words as the iOS keyboard reads them for Smart Reply. Only finished
 * text is kept: a reply still streaming, images, files and cards would only mislead it.
 */
export function smartReplyConversation(
  items: readonly ThreadItem[],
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
  for (const item of items) {
    if (item.kind !== "message" || (item.role === "bot" && item.live)) continue;
    const text = smartReplyText(
      item.blocks
        .flatMap((block) => (block.kind === "text" || block.kind === "ask" ? [block.text] : []))
        .join("\n"),
    );
    if (!text) continue;
    let senderId = SELF;
    let name: string | undefined;
    if (item.role === "bot") {
      senderId = `bot:${item.botId}`;
      name = options.botName(item.botId);
    } else {
      const authorId = item.authorId ?? options.creatorId;
      if (authorId && options.viewerUserId && authorId !== options.viewerUserId) {
        senderId = `user:${authorId}`;
        name = options.personName(authorId);
      }
    }
    if (name) names[senderId] = name;
    entries.push({ id: item.id, text, senderId, sentAt: Date.parse(item.ts) });
  }
  return { threadId: options.threadId, selfId: SELF, entries: entries.slice(-MAX_ENTRIES), names };
}

export function setSmartReplyConversation(
  viewTag: number | null,
  conversation: SmartReplyConversation,
) {
  if (!native || viewTag == null) return;
  void native.setConversation(viewTag, conversation).catch(() => undefined);
}
