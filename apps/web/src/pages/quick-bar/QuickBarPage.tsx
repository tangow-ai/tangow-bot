import { Trans, useLingui } from "@lingui/react/macro";
import { isToolActivityBlock } from "@tangow/core";
import { BotAvatar, Button, cn, Separator, WorkingLine } from "@tangow/ui-web";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { desktopBridge } from "../../lib/desktop";
import type { MessageItem } from "../../lib/thread-items";
import { isLiveItem } from "../../lib/thread-items";
import { Composer } from "../shell/composer";
import type { RowContext } from "../shell/thread-row";
import { rowChrome, ThreadRowBody } from "../shell/thread-row";
import { openInApp, useQuickBarThread } from "./use-quick-bar-thread";

const NO_ATTACHMENTS: never[] = [];
const ignore = () => undefined;

function close() {
  void desktopBridge()?.window.close();
}

/** Where the last line of an element's text starts, in viewport coordinates. */
function lastLineTop(element: Element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let last: Node | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent?.trim()) last = node;
  }
  if (last === null) return element.getBoundingClientRect().bottom;
  const range = document.createRange();
  range.selectNodeContents(last);
  const lines = range.getClientRects();
  return lines[lines.length - 1]?.top ?? element.getBoundingClientRect().bottom;
}

/**
 * The macOS quick bar, in its own floating window: the primary bot's composer, and below it the
 * messages since the bar opened, in the thread's grammar. Anything more (cards to answer, the
 * screen, older messages) is one click away in the app.
 */
export function QuickBarPage({ signedIn }: { signedIn: boolean }) {
  if (!desktopBridge()?.quickBar) return <Navigate to="/app" replace />;
  return signedIn ? <QuickBar /> : <SignedOut />;
}

/** Signing in happens in the app's own window, so a press while signed out opens it. */
function SignedOut() {
  useEffect(() => {
    if (document.hasFocus()) openInApp();
    window.addEventListener("focus", openInApp);
    return () => window.removeEventListener("focus", openInApp);
  }, []);
  return null;
}

function QuickBar() {
  const { t } = useLingui();
  const thread = useQuickBarThread();
  const { bot, rows, working } = thread;
  const pageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const unfolded = rows.length > 0 || working;
  const ready = bot !== null;

  // The window follows the page's height, and the scroll edge shows once the messages scroll.
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const observer = new ResizeObserver(() => {
      void desktopBridge()?.quickBar?.resize(Math.ceil(page.getBoundingClientRect().height));
      const scroller = scrollRef.current;
      setOverflowing(scroller !== null && scroller.scrollHeight > scroller.clientHeight + 1);
    });
    observer.observe(page);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [ready, unfolded]);

  // Each opening puts the keyboard in the field, and Esc hides the bar.
  useEffect(() => {
    if (!ready) return;
    const focusField = () => panelRef.current?.querySelector("textarea")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    focusField();
    window.addEventListener("focus", focusField);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("focus", focusField);
      window.removeEventListener("keydown", onKey);
    };
  }, [ready]);

  // A reply opens on its start: the question's last line stays just under the scroll edge.
  const questionIndex = rows.findLastIndex(
    (row) => row.item.kind === "message" && row.item.role === "user",
  );
  const questionId = rows[questionIndex]?.item.id;
  const replyId = rows[questionIndex + 1]?.item.id;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || questionId === undefined || replyId === undefined) return;
    const question = scroller.querySelector(`[data-message-id="${CSS.escape(questionId)}"]`);
    if (!question) return;
    const top = lastLineTop(question) - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = top - (edgeRef.current?.offsetHeight ?? 0);
  }, [questionId, replyId]);

  const name = bot?.name;
  const character = bot?.avatarCharacter;
  const { refresh } = thread;
  const { rowOf } = thread.view;
  const context = useMemo<RowContext>(() => {
    const messages = new Map<string, MessageItem>(
      rows.flatMap((row) => (row.item.kind === "message" ? [[row.item.id, row.item]] : [])),
    );
    const own = (id: string) => (id === bot?.id ? { name, avatarCharacter: character } : undefined);
    const reload = async () => {
      await refresh();
    };
    return {
      artifactTarget: { botId: bot?.id ?? "" },
      inGroup: false,
      waiting: null,
      peerBot: own,
      onOpenBot: openInApp,
      onOpenPeerMessages: openInApp,
      onOpenSession: openInApp,
      onOpenSpaceChat: openInApp,
      onOpenIntegrations: openInApp,
      onAddRoutine: openInApp,
      onRefresh: reload,
      onBotChanged: reload,
      messageOfEntry: (entryId) => {
        const itemId = rowOf.get(entryId);
        return itemId === undefined ? undefined : messages.get(itemId);
      },
    };
  }, [rows, rowOf, bot?.id, name, character, refresh]);

  if (!bot) return null;

  const workingBotName = bot.name;
  const messages = rows.flatMap((row) => (row.item.kind === "message" ? [row.item] : []));
  // A reply already streaming its own progress line stands in for the working line.
  const showsWorkingLine =
    working &&
    !messages.some(
      (message) =>
        isLiveItem(message) &&
        message.blocks.some(
          (block) =>
            block.kind === "progress" && !isToolActivityBlock(block) && Boolean(block.text),
        ),
    );

  return (
    <div
      ref={pageRef}
      // The window is wider and taller than the bar, for its shadow: a click there is outside it.
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="p-10"
    >
      <div
        ref={panelRef}
        data-testid="quick-bar"
        className="rk-quick-bar app-drag mx-auto flex w-quick-bar flex-col overflow-hidden rounded-composer"
      >
        <Composer
          variant="bar"
          leading={
            <span className="grid size-composer-icon shrink-0 place-items-center">
              <BotAvatar size={28} character={bot.avatarCharacter} />
            </span>
          }
          activeName={bot.name}
          running={thread.running}
          botColor={bot.color}
          pendingAttachments={NO_ATTACHMENTS}
          attachmentNotice={null}
          sendError={thread.sendError}
          runError={null}
          runErrorId={null}
          onRunErrorPresented={ignore}
          onDismissError={thread.clearSendError}
          sending={thread.sending}
          fileInputRef={fileInputRef}
          onAttachmentPick={ignore}
          onRemoveAttachment={ignore}
          onSend={thread.send}
          onStop={thread.stop}
          dictationTranscribe={thread.dictationTranscribe}
        />
        {unfolded ? (
          <>
            <div className="px-3.5">
              <Separator className="bg-outline" />
            </div>
            <div className="relative">
              <div
                ref={edgeRef}
                aria-hidden="true"
                className={cn(
                  "rk-scroll-edge pointer-events-none absolute inset-x-3.5 top-0 z-10 h-14",
                  !overflowing && "invisible",
                )}
              />
              <div
                ref={scrollRef}
                data-testid="quick-bar-messages"
                className={cn(
                  "rk-scroll app-no-drag max-h-quick-bar-thread overflow-y-auto px-5 pt-4 select-text",
                  overflowing ? "pb-6" : "pb-2",
                )}
              >
                <div ref={contentRef} className="flex flex-col gap-3.5">
                  {rows.map((row) => {
                    const { item } = row;
                    const mine = item.kind === "message" && item.role === "user";
                    return (
                      <div
                        key={item.id}
                        data-message-id={item.id}
                        className={cn(
                          "flex animate-arrive",
                          mine ? "justify-end" : "justify-start",
                        )}
                      >
                        <div className={cn("min-w-0 w-full", mine && "flex flex-col items-end")}>
                          <ThreadRowBody
                            row={row}
                            context={context}
                            chrome={rowChrome(item, false)}
                            showAuthor={false}
                            showAvatar={false}
                            arrivesLive
                          />
                        </div>
                      </div>
                    );
                  })}
                  {showsWorkingLine ? (
                    <WorkingLine
                      label={
                        thread.view.activityLabel === "Signing in"
                          ? t`Signing in`
                          : thread.view.activityLabel === "Filling a saved card"
                            ? t`Filling a saved card`
                            : (thread.view.activityLabel ?? `${t`${workingBotName} is working`}…`)
                      }
                      startedAt={thread.workingStartedAt}
                    />
                  ) : null}
                </div>
              </div>
            </div>
            <div className={cn(overflowing && "px-3.5")}>
              {overflowing ? <Separator className="bg-outline" /> : null}
              <div className={cn("flex justify-end pt-2 pb-2.75", overflowing ? "" : "px-2.75")}>
                <Button
                  variant="tertiary"
                  size="capsule"
                  className="font-medium text-foreground"
                  onClick={openInApp}
                >
                  <Trans>Open in Tangow</Trans>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
