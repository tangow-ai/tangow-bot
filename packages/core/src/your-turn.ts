import type {
  AskDraftEdits,
  PendingItem,
  ReplyQuestion,
  ReplyRequest,
  Space,
} from "@tangow/contracts";
import { ReplyQuestionSchema } from "@tangow/contracts";

/** The question must appear in the message. An inexact context excerpt can be omitted. */
export function replyQuestionOf(text: string, annotation: unknown): ReplyQuestion | undefined {
  const parsed = ReplyQuestionSchema.safeParse(annotation);
  if (!parsed.success || !text.includes(parsed.data.question)) return;
  const { question, context, options } = parsed.data;
  return {
    question,
    ...(context && text.includes(context) ? { context } : {}),
    ...(options && new Set(options).size === options.length ? { options } : {}),
  };
}

export type YourTurnItem = (PendingItem | ReplyRequest) & { spaceId: string; spaceName: string };

/** Every space’s cards and questions in one queue, oldest first. */
export function yourTurnItems(
  spaces: readonly (Pick<Space, "id" | "name" | "replyRequests"> & {
    pending?: Space["pending"];
  })[],
): YourTurnItem[] {
  return spaces
    .flatMap(({ id, name, pending = [], replyRequests = [] }) =>
      [...pending, ...replyRequests].map((item) => ({ ...item, spaceId: id, spaceName: name })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * A draft card as Send left it: the server writes the person's edits into the draft, so the card
 * Your turn keeps a moment after the answer shows them too, not the bot's first version.
 */
export function withDraftEdits(card: PendingItem["card"], edits?: object): PendingItem["card"] {
  if (!card.draft || !edits) return card;
  // Only a draft's own edits are ever sent with a draft card.
  const { text, recipients, subject } = edits as AskDraftEdits;
  return {
    ...card,
    draft: {
      ...card.draft,
      body: text ?? card.draft.body,
      recipients: recipients ?? card.draft.recipients,
      subject: subject ?? card.draft.subject,
    },
  };
}
