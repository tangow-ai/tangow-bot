import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown, truncateMarkdownForRender } from "@tangow/chat-ui/web";
import type { SessionEntry } from "@tangow/contracts";
import {
  classifyRunFailure,
  drawsNothing,
  projectThreadView,
  runDetails,
  unshownRunReport,
} from "@tangow/core";
import { Button, cn, Dialog, DialogClose, DialogContent, DialogTitle } from "@tangow/ui-web";
import { Check, Copy, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { RunFacts } from "../../components/RunFacts";
import { useDebugMode } from "../../lib/debug-mode";
import { hasRenderableBlock } from "../../lib/message-blocks";
import { rpc } from "../../lib/rpc";
import type { SessionViewTarget } from "../../lib/thread-items";
import type { RowContext } from "./thread-row";
import { RowMarker, rowChrome, ThreadRowBody } from "./thread-row";

type Read = { entries: SessionEntry[] | null; truncated?: true; failed: boolean };

export function SessionView({
  target,
  context,
  onClose,
}: {
  target: SessionViewTarget;
  context: Omit<RowContext, "waiting" | "onAnswer" | "onOpenSession" | "messageOfEntry">;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const showSteps = useDebugMode();
  const [current, setCurrent] = useState(target);
  const [reloadKey, setReloadKey] = useState(0);
  const [read, setRead] = useState<Read>({ entries: null, failed: false });

  useEffect(() => {
    const abort = new AbortController();
    setRead({ entries: null, failed: false });
    const load =
      current.kind === "session"
        ? rpc.sessions.entries({ sessionId: current.sessionId }, { signal: abort.signal })
        : rpc.runs.entries({ runId: current.runId }, { signal: abort.signal });
    void load.then(
      ({ entries, truncated }) => {
        if (!abort.signal.aborted) setRead({ entries, truncated, failed: false });
      },
      () => {
        if (!abort.signal.aborted) setRead({ entries: null, failed: true });
      },
    );
    return () => abort.abort();
  }, [current, reloadKey]);

  const view = useMemo(
    () =>
      read.entries
        ? projectThreadView(read.entries, {
            rendersNothing: (item) =>
              drawsNothing(item, (blocks) => hasRenderableBlock(blocks, showSteps)) ||
              (item.kind === "routine" && current.kind === "run" && item.runId === current.runId),
          })
        : null,
    [read.entries, showSteps, current],
  );
  const report =
    read.entries && current.kind === "run"
      ? unshownRunReport(read.entries, current.runId)
      : undefined;
  const rowContext = useMemo<RowContext>(() => {
    const items = new Map(view?.rows.map((row) => [row.item.id, row.item]));
    return {
      ...context,
      waiting: null,
      // What it opens would sit behind this dialog.
      failureFix: undefined,
      onOpenSession: setCurrent,
      messageOfEntry: (entryId) => {
        const itemId = view?.rowOf.get(entryId);
        const item = itemId ? items.get(itemId) : undefined;
        return item?.kind === "message" ? item : undefined;
      },
    };
  }, [context, view]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-testid="session-view"
        showCloseButton={false}
        className="flex max-h-[85vh] w-[min(640px,94vw)] flex-col sm:max-w-none"
      >
        <div className="flex items-center justify-between gap-4">
          <DialogTitle className="truncate" dir="auto">
            {current.title}
          </DialogTitle>
          <DialogClose aria-label={t`Close`} render={<Button variant="ghost" size="icon-sm" />}>
            <X />
          </DialogClose>
        </div>
        {showSteps && read.entries ? (
          <RunDiagnostic
            key={current.kind === "run" ? current.runId : current.sessionId}
            entries={read.entries}
            truncated={read.truncated}
            runId={current.kind === "run" ? current.runId : undefined}
          />
        ) : null}
        {read.failed ? (
          <div className="flex flex-col items-center gap-3 py-8 text-meta text-muted-foreground">
            <Trans>Could not load this chat.</Trans>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              <Trans>Retry now</Trans>
            </Button>
          </div>
        ) : !view ? (
          <p className="py-8 text-center text-meta text-muted-foreground">
            <Trans>Loading…</Trans>
          </p>
        ) : (
          <div className="rk-scroll -mx-3 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3 pb-2">
            {view.rows.map((row) => (
              <Fragment key={row.item.id}>
                {row.marker ? <RowMarker marker={row.marker} /> : null}
                <div
                  className={cn(
                    !row.firstOfGroup && "-mt-2.75",
                    row.item.kind === "message" &&
                      row.item.role === "user" &&
                      "flex flex-col items-end",
                  )}
                >
                  <ThreadRowBody
                    row={row}
                    context={rowContext}
                    chrome={rowChrome(row.item, showSteps)}
                    showAuthor={row.firstOfGroup}
                    showAvatar={row.lastOfGroup}
                    arrivesLive={false}
                  />
                </div>
              </Fragment>
            ))}
            {report ? (
              <div dir="auto">
                <ChatMarkdown>{truncateMarkdownForRender(report)}</ChatMarkdown>
              </div>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A copied diagnostic is for someone else: a failed outcome keeps its kind, not the raw error. */
function withoutRawErrors(_key: string, value: unknown): unknown {
  if (value && typeof value === "object" && "status" in value && "error" in value) {
    const { error, ...rest } = value as { status: unknown; error: unknown };
    if (rest.status === "failed" && typeof error === "string") {
      return { ...rest, failureKind: classifyRunFailure("failed", error) };
    }
  }
  return value;
}

/**
 * Debug mode's facts about the run the view shows (the named one, else the session's first),
 * read from its own log, and a copy of them with the entries to hand to someone.
 */
function RunDiagnostic({
  entries,
  truncated,
  runId,
}: {
  entries: SessionEntry[];
  truncated?: true;
  runId?: string;
}) {
  const [copied, setCopied] = useState(false);
  const details = useMemo(() => runDetails(entries, runId), [entries, runId]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!details) return null;
  const copy = () =>
    void navigator.clipboard
      ?.writeText(JSON.stringify({ run: details.run, truncated, entries }, withoutRawErrors, 2))
      .then(
        () => setCopied(true),
        () => undefined,
      );
  return (
    <div
      data-testid="run-details"
      className="flex items-start justify-between gap-3 text-meta text-muted-foreground"
    >
      <RunFacts details={details} inLog />
      <Button variant="outline" size="sm" onClick={copy}>
        {copied ? <Check /> : <Copy />}
        <span className="max-sm:sr-only">
          <Trans>Copy diagnostic</Trans>
        </span>
      </Button>
    </div>
  );
}
