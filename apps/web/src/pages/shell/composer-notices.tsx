import { i18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import { homeWidgetSize, sizes } from "@tangow/ui-tokens";
import { cn } from "@tangow/ui-web";
import { Pencil, X } from "lucide-react";
import type { MessageItem } from "../../lib/thread-items";
import { previewMessageText } from "./message-view";
import type { ReplyTarget } from "./use-composer-draft";
import { DrawingPreview } from "./widget-block";

/** What sits above the composer bar: the error, the reply and rewind chips, and the attachment notice. */
export function ComposerNotices({
  variant = "capsule",
  sendError,
  dictationError,
  onDismissError,
  replyTarget,
  replyTargetName,
  onClearReply,
  rewindTarget,
  rewindRemovedCount,
  onCancelRewind,
  attachmentNotice,
}: {
  /** In the quick bar's `bar`, the error is a bare line under the field; typing dismisses it. */
  variant?: "capsule" | "bar";
  sendError: string | null;
  dictationError: string | null;
  onDismissError: () => void;
  replyTarget?: ReplyTarget | null;
  replyTargetName?: string;
  onClearReply?: () => void;
  rewindTarget?: MessageItem | null;
  rewindRemovedCount?: number;
  onCancelRewind?: () => void;
  attachmentNotice: string | null;
}) {
  const { t } = useLingui();
  const rewindTime = rewindTarget
    ? new Date(rewindTarget.ts).toLocaleTimeString(i18n.locale || "en", {
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
  const replyName = replyTarget ? (replyTargetName ?? previewMessageText(replyTarget)) : "";

  const error = sendError ?? dictationError;

  if (variant === "bar") {
    return error ? (
      <div
        role="alert"
        data-testid="composer-error"
        className="-mt-1 flex gap-3 px-2.75 pb-3.5 text-meta text-destructive"
      >
        <span aria-hidden="true" className="w-composer-icon shrink-0" />
        <span className="min-w-0 flex-1">{error}</span>
      </div>
    ) : null;
  }

  return (
    <>
      {error ? (
        <div
          role="alert"
          data-testid="composer-error"
          className="mb-3 flex items-center gap-2 rounded-card border border-destructive/40 bg-destructive/10 px-4 py-2 text-meta text-destructive"
        >
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            aria-label={t`Dismiss error`}
            data-testid="composer-error-dismiss"
            onClick={onDismissError}
            className="shrink-0 text-destructive hover:text-foreground"
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
      ) : null}
      {replyTarget ? (
        <div
          data-testid="reply-chip"
          className={cn(
            "mb-2 flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1.5 text-meta text-foreground/75",
            replyTarget.drawing && "rounded-card bg-card",
          )}
        >
          {replyTarget.drawing && (
            <div
              aria-hidden
              className="shrink-0"
              style={{ width: (sizes.capsule * homeWidgetSize.width) / homeWidgetSize.height }}
            >
              <DrawingPreview drawing={replyTarget.drawing} title={replyName} thumbnail />
            </div>
          )}
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{t`Replying to ${replyName}`}</span>
          <button
            type="button"
            aria-label={t`Cancel reply`}
            onClick={onClearReply}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
      ) : null}
      {rewindTarget ? (
        <div
          data-testid="rewind-chip"
          className="mb-2 flex items-center gap-2 rounded-full border border-border bg-sidebar-border px-3 py-1.5 text-meta text-foreground"
        >
          <Pencil size={13} strokeWidth={1.8} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {t`Editing message from ${rewindTime} · ${rewindRemovedCount ?? 0} messages after it will be removed`}
          </span>
          <button
            type="button"
            aria-label={t`Cancel edit`}
            data-testid="rewind-chip-cancel"
            onClick={onCancelRewind}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
      ) : null}
      {attachmentNotice ? (
        <div className="mb-3 rounded-card border border-warning/40 bg-warning/10 px-4 py-2 text-meta text-warning">
          {attachmentNotice}
        </div>
      ) : null}
    </>
  );
}
