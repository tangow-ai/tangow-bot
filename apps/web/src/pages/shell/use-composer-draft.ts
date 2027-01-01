import { useLingui } from "@lingui/react/macro";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_COUNT } from "@tangow/contracts";
import { attachmentsForThread, inferAttachmentMimeType } from "@tangow/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArtifactTarget } from "../../lib/artifact-open";
import { copyableMessageText } from "../../lib/message-text";
import { revokePendingAttachmentPreviews } from "../../lib/pending-attachments";
import type { MessageItem } from "../../lib/thread-items";
import type { PendingAttachment } from "./layout";
import type { Roster } from "./use-roster";
import type { ThreadViewState } from "./use-thread-view";

export type ReplyTarget = MessageItem & {
  drawing?: ArtifactTarget & { messageId: string; artifactId: string; title: string };
};

export type ComposerHandle = {
  text: () => string;
  prefill: (text: string) => void;
};

/**
 * The composer's state around the text itself: attachments, the message it
 * replies to or rewinds from, and the notice or error it shows.
 */
export function useComposerDraft({ roster, thread }: { roster: Roster; thread: ThreadViewState }) {
  const { t } = useLingui();
  const { active, groupId, inGroup, activeBotId, activeGroupId } = roster;
  const { view, rowIndexOf, resolveTranscriptMemberName, personOf } = thread;
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [rewindTarget, setRewindTarget] = useState<MessageItem | null>(null);
  const [rewindArtifacts, setRewindArtifacts] = useState<{ id: string; name: string }[]>([]);
  // `key` seeds the composer draft when rewind starts.
  const [rewindDraft, setRewindDraft] = useState<{ key: string; text: string } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const composer = useRef<ComposerHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activePendingAttachments = useMemo(
    () => attachmentsForThread(pendingAttachments, inGroup ? groupId : active?.id),
    [active?.id, groupId, inGroup, pendingAttachments],
  );
  const activeReplyTarget = replyTarget && rowIndexOf.has(replyTarget.id) ? replyTarget : null;
  const activeRewindTarget = rewindTarget && rowIndexOf.has(rewindTarget.id) ? rewindTarget : null;
  const replyTargetName = activeReplyTarget
    ? (activeReplyTarget.drawing?.title ??
      (activeReplyTarget.role === "user"
        ? (activeReplyTarget.agent?.name ?? personOf(activeReplyTarget)?.name ?? t`You`)
        : (resolveTranscriptMemberName(activeReplyTarget.botId) ?? active?.name ?? t`Bot`)))
    : undefined;
  const rewindIndex = activeRewindTarget ? (rowIndexOf.get(activeRewindTarget.id) ?? -1) : -1;
  const rewindRemovedCount =
    rewindIndex < 0
      ? 0
      : view.rows.slice(rewindIndex + 1).filter((row) => row.item.kind === "message").length;
  const cancelRewind = useCallback(() => {
    setRewindTarget(null);
    setRewindArtifacts([]);
    setRewindDraft(null);
  }, []);
  const startRewind = useCallback((message: MessageItem) => {
    setReplyTarget(null);
    setRewindTarget(message);
    setRewindArtifacts(
      message.blocks.flatMap((block) =>
        block.kind === "image" || block.kind === "file"
          ? [{ id: block.artifactId, name: block.name }]
          : [],
      ),
    );
    setRewindDraft({ key: message.id, text: copyableMessageText(message) });
  }, []);
  const onAttachmentPick = useCallback(
    async (files: FileList | null) => {
      const threadKey = activeGroupId.current ?? activeBotId.current;
      if (!threadKey || !files?.length) return;
      const existing = attachmentsForThread(pendingAttachments, threadKey);
      const next: PendingAttachment[] = [];
      const skipped: string[] = [];
      for (const file of Array.from(files)) {
        if (existing.length + next.length >= ATTACHMENT_MAX_COUNT) {
          skipped.push(t`${file.name} (max ${ATTACHMENT_MAX_COUNT} attachments)`);
          continue;
        }
        if (file.size > ATTACHMENT_MAX_BYTES) {
          skipped.push(t`${file.name} (over 10 MiB)`);
          continue;
        }
        const mimeType = inferAttachmentMimeType(file.name, file.type);
        if (!mimeType) {
          skipped.push(file.name);
          continue;
        }
        next.push({
          id: `${file.name}-${file.size}-${file.lastModified}-${next.length}`,
          threadKey,
          file,
          previewUrl: mimeType.startsWith("image/") ? URL.createObjectURL(file) : undefined,
        });
      }
      if (next.length) setPendingAttachments((current) => [...current, ...next]);
      setAttachmentNotice(skipped.length ? t`Skipped ${skipped.join(", ")}` : null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [pendingAttachments, t],
  );
  const removeAttachment = useCallback((attachment: PendingAttachment) => {
    revokePendingAttachmentPreviews([attachment]);
    setPendingAttachments((current) => current.filter((item) => item.id !== attachment.id));
  }, []);

  useEffect(() => {
    const threadKey = inGroup ? groupId : active?.id;
    setPendingAttachments((current) => {
      const stale = current.filter((attachment) => attachment.threadKey !== threadKey);
      revokePendingAttachmentPreviews(stale);
      return attachmentsForThread(current, threadKey);
    });
    setReplyTarget(null);
    cancelRewind();
    setAttachmentNotice(null);
    setSendError(null);
  }, [active?.id, groupId, inGroup, cancelRewind]);

  return {
    pendingAttachments,
    setPendingAttachments,
    activePendingAttachments,
    attachmentNotice,
    setAttachmentNotice,
    fileInputRef,
    composer,
    onAttachmentPick,
    removeAttachment,
    setReplyTarget,
    activeReplyTarget,
    replyTargetName,
    activeRewindTarget,
    rewindArtifacts,
    setRewindArtifacts,
    rewindDraft,
    rewindRemovedCount,
    startRewind,
    cancelRewind,
    sendError,
    setSendError,
  };
}

export type ComposerDraft = ReturnType<typeof useComposerDraft>;
