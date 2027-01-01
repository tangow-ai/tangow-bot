import type { YourTurnItem } from "@tangow/core";
import { captureApiRequestContext, rpc } from "./api";
import type { CardEdits } from "./draft-edit";

export type CardItem = Extract<YourTurnItem, { card: unknown }>;

const targetOf = (item: YourTurnItem) =>
  item.groupId ? { groupId: item.groupId } : { botId: item.botId };

export async function answerYourTurn(item: CardItem, answer: string, edits?: CardEdits) {
  const requestContext = await captureApiRequestContext(item.spaceId);
  const target = targetOf(item);
  // Read before resuming the bot: its next message must stay unread, even if it replies at once.
  await rpc("threads/markRead", target, { requestContext });
  await rpc(
    "threads/answer",
    { ...target, runId: item.runId, messageId: item.entryId, answer, ...(edits ? { edits } : {}) },
    { requestContext },
  );
}

/** Answers a conversation's question: the server quotes it in the reply. */
export async function replyYourTurn(item: YourTurnItem, text: string) {
  const requestContext = await captureApiRequestContext(item.spaceId);
  const target = targetOf(item);
  await rpc("threads/markRead", target, { requestContext });
  await rpc("threads/send", { ...target, replyRequestId: item.entryId, text }, { requestContext });
}

/** Takes a question off the list, for this person only and with nothing said in its conversation. */
export async function dismissYourTurn(item: YourTurnItem) {
  const requestContext = await captureApiRequestContext(item.spaceId);
  await rpc(
    "threads/dismissQuestion",
    { ...targetOf(item), entryId: item.entryId },
    { requestContext },
  );
}

export type Phase = "answered" | "folding" | "gone";
/** `reply` is what was sent to a question; a card holds its own answer. */
export type Answered = { item: YourTurnItem; phase: Phase; reply?: string };

/**
 * What the feed shows: the listed cards, each replaced by its answered version, minus those already
 * folded away, plus answered cards the server no longer lists, oldest first.
 */
export function visibleItems(
  items: readonly YourTurnItem[],
  done: ReadonlyMap<string, Answered>,
): YourTurnItem[] {
  const listed = new Set(items.map((item) => item.entryId));
  const shown = items.flatMap((item) => {
    const entry = done.get(item.entryId);
    if (entry?.phase === "gone") return [];
    return [entry?.item ?? item];
  });
  const unlisted = [...done.values()]
    .filter(({ item, phase }) => phase !== "gone" && !listed.has(item.entryId))
    .map(({ item }) => item);
  if (unlisted.length === 0) return shown;
  return [...shown, ...unlisted].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
