import { Trans, useLingui } from "@lingui/react/macro";
import type { PendingItem, Space } from "@tangow/contracts";
import { BotAvatar } from "@tangow/ui-web";
import { ChevronLeft, ChevronRight, Mail } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import type { AskBlock, CardEdits } from "../../components/AskCard";
import { AskCard } from "../../components/AskCard";
import { relativeTime } from "../../lib/relative-time";
import { rpc } from "../../lib/rpc";
import { useMediaQuery } from "../../lib/use-media-query";
import { threadJumpLocation } from "./layout";

export type YourTurnItem = PendingItem & { spaceId: string; spaceName: string };

/** Every space's cards in one queue: the bot that has waited longest leads. */
export function yourTurnItems(spaces: readonly Space[]): YourTurnItem[] {
  return spaces
    .flatMap((space) =>
      space.pending.map((item) => ({ ...item, spaceId: space.id, spaceName: space.name })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The card's place in its thread. */
export function yourTurnPath(item: Pick<PendingItem, "botId" | "groupId" | "entryId">): string {
  const location = threadJumpLocation({
    botId: item.botId,
    groupId: item.groupId,
    messageId: item.entryId,
  });
  return `${location.pathname}${location.search ?? ""}`;
}

type YourTurnView = { open: boolean; peek: string | null; anchor: string };
const CLOSED: YourTurnView = { open: false, peek: null, anchor: "" };

/**
 * Your turn takes the conversation's place. On a wide screen a card's conversation opens beside
 * it; narrower, opening one leaves Your turn for the conversation. Going anywhere else closes it.
 */
export function useYourTurnView({
  openSpaceChat,
  closePanel,
}: {
  openSpaceChat: (spaceId: string, path: string) => void;
  closePanel: () => void;
}) {
  const location = useLocation();
  const wide = useMediaQuery("(min-width: 1024px)");
  const [view, setView] = useState<YourTurnView>(CLOSED);
  useEffect(() => {
    setView((current) => (current.open && location.pathname !== current.anchor ? CLOSED : current));
  }, [location.pathname]);
  const show = useCallback(() => {
    closePanel();
    setView({ open: true, peek: null, anchor: location.pathname });
  }, [closePanel, location.pathname]);
  const hide = useCallback(() => setView(CLOSED), []);
  const openItem = useCallback(
    (item: YourTurnItem) => {
      const path = yourTurnPath(item);
      if (wide) setView({ open: true, peek: item.entryId, anchor: path.split("?")[0] ?? path });
      else setView(CLOSED);
      openSpaceChat(item.spaceId, path);
    },
    [wide, openSpaceChat],
  );
  const closePeek = useCallback(() => setView((current) => ({ ...current, peek: null })), []);
  return { ...view, show, hide, openItem, closePeek };
}

// How long the answered card shows its receipt before it folds away.
const RECEIPT_MS = 600;
// A little longer than the fold's transition on the item.
const FOLD_MS = 360;

type Leaving = { item: YourTurnItem; card: AskBlock; folding: boolean };

/**
 * The cards waiting on the person, answered where they are listed. An answered card keeps its
 * receipt a moment, then folds away and the next one rises into its place. A card answered
 * elsewhere, in its conversation for instance, folds away when the server stops listing it.
 */
export function YourTurnFeed({
  items,
  viewerUserId,
  openEntryId,
  onOpen,
  onBack,
  className = "",
}: {
  items: YourTurnItem[];
  viewerUserId?: string;
  /** The card whose conversation is open beside the queue. */
  openEntryId: string | null;
  onOpen: (item: YourTurnItem) => void;
  /** At phone width: back to the list of chats. */
  onBack: () => void;
  className?: string;
}) {
  const { t } = useLingui();
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving>>(new Map());
  // Folded away but maybe still listed until the next poll.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const shown = useRef(items);

  const fold = useCallback((item: YourTurnItem, card: AskBlock) => {
    setLeaving((current) => new Map(current).set(item.entryId, { item, card, folding: true }));
    setTimeout(() => {
      setGone((current) => new Set(current).add(item.entryId));
      setLeaving((current) => {
        const next = new Map(current);
        next.delete(item.entryId);
        return next;
      });
    }, FOLD_MS);
  }, []);

  useEffect(() => {
    const listed = new Set(items.map((item) => item.entryId));
    for (const item of shown.current) {
      if (!listed.has(item.entryId) && !leaving.has(item.entryId) && !gone.has(item.entryId)) {
        fold(item, item.card);
      }
    }
    shown.current = items;
    // Forget what the server no longer lists, so the set stays small.
    setGone((current) => {
      const kept = [...current].filter((id) => listed.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [items, leaving, gone, fold]);

  const listedIds = new Set(items.map((item) => item.entryId));
  const visible = [
    ...items.filter((item) => !gone.has(item.entryId)),
    ...[...leaving.values()]
      .filter(({ item }) => !listedIds.has(item.entryId))
      .map(({ item }) => item),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const count = visible.filter((item) => !leaving.get(item.entryId)?.folding).length;
  const multiSpace = new Set(visible.map((item) => item.spaceId)).size > 1;

  async function answer(item: YourTurnItem, text: string, edits?: CardEdits) {
    await rpc.threads.answer(
      {
        ...(item.groupId ? { groupId: item.groupId } : { botId: item.botId }),
        runId: item.runId,
        messageId: item.entryId,
        answer: text,
        ...(edits ? { edits } : {}),
      },
      // The card's own space, whichever space the sidebar shows.
      { context: { spaceId: item.spaceId } },
    );
    const card: AskBlock = { ...item.card, status: "answered", answer: text };
    setLeaving((current) => new Map(current).set(item.entryId, { item, card, folding: false }));
    await wait(RECEIPT_MS);
    fold(item, card);
  }

  return (
    <section
      data-testid="your-turn"
      aria-labelledby="your-turn-title"
      className={`rk-scroll relative min-h-0 min-w-0 flex-1 overflow-y-auto ${className}`}
    >
      <button
        type="button"
        aria-label={t`Back`}
        onClick={onBack}
        className="rk-glass-control rk-press-round absolute start-4 top-2.5 grid size-capsule place-items-center rounded-full text-foreground md:hidden"
      >
        <ChevronLeft size={20} strokeWidth={1.8} aria-hidden className="rtl:-scale-x-100" />
      </button>
      <div className="mx-auto w-full max-w-thread px-4 pt-16 pb-16 md:px-6 md:pt-12">
        <h1
          id="your-turn-title"
          className="flex items-baseline gap-3 px-1 text-large-title text-foreground"
        >
          <Trans>Your turn</Trans>
          {count > 0 ? (
            <span
              key={count}
              data-testid="your-turn-count"
              className="animate-arrive text-foreground-subtle tabular-nums"
            >
              {count}
            </span>
          ) : null}
        </h1>
        {visible.length === 0 ? (
          <p className="animate-arrive px-1 pt-4 text-body text-muted-foreground">
            <Trans>Nothing is waiting on you.</Trans>
          </p>
        ) : (
          <ul className="pt-6">
            {visible.map((item) => {
              const left = leaving.get(item.entryId);
              return (
                <li
                  key={item.entryId}
                  data-testid="your-turn-item"
                  data-entry-id={item.entryId}
                  className={`grid transition-[grid-template-rows,opacity] duration-(--duration-arrive) ease-quiet ${
                    left?.folding ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"
                  }`}
                >
                  <div className={`min-h-0 ${left?.folding ? "overflow-hidden" : ""}`}>
                    <div className="pb-6">
                      <YourTurnContext
                        item={item}
                        multiSpace={multiSpace}
                        onOpen={() => onOpen(item)}
                      />
                      {item.card.draft ? (
                        <DraftRow
                          item={item}
                          open={openEntryId === item.entryId}
                          onOpen={() => onOpen(item)}
                        />
                      ) : (
                        <div
                          className={`rounded-card ${
                            openEntryId === item.entryId ? "ring-1 ring-foreground/25" : ""
                          }`}
                        >
                          <AskCard
                            block={left?.card ?? item.card}
                            canAnswer={!left}
                            viewerUserId={viewerUserId}
                            onAnswer={(text, edits) => answer(item, text, edits)}
                            messageId={item.entryId}
                            botId={item.botId}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Who asked and where, above the card; it opens the conversation. */
function YourTurnContext({
  item,
  multiSpace,
  onOpen,
}: {
  item: YourTurnItem;
  multiSpace: boolean;
  onOpen: () => void;
}) {
  const { t, i18n } = useLingui();
  const where = item.groupName ? `${item.botName} · #${item.groupName}` : item.botName;
  return (
    <button
      type="button"
      data-testid="your-turn-open"
      onClick={onOpen}
      aria-label={t`Open the conversation with ${where}`}
      className="group mb-2 flex w-full min-w-0 items-center gap-2 px-1 text-start text-meta text-muted-foreground"
    >
      <BotAvatar character={item.avatarCharacter} size={20} />
      <span dir="auto" className="min-w-0 truncate">
        <span className="text-foreground">{where}</span>
        {multiSpace ? <span className="text-foreground-subtle"> · {item.spaceName}</span> : null}
      </span>
      <span className="ms-auto shrink-0 tabular-nums">
        {relativeTime(item.createdAt, i18n.locale || "en")}
      </span>
    </button>
  );
}

/** A mail or message draft is long: one line here, read and sent in its conversation. */
function DraftRow({
  item,
  open,
  onOpen,
}: {
  item: YourTurnItem;
  open: boolean;
  onOpen: () => void;
}) {
  const draft = item.card.draft;
  if (!draft) return null;
  const to = draft.recipients.find((recipient) => recipient.role === "to") ?? draft.recipients[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full flex-col gap-0.5 rounded-bubble bg-chat-bot px-4 py-3 text-start shadow-bubble ${
        open ? "ring-1 ring-foreground/25" : ""
      }`}
    >
      <span className="flex w-full min-w-0 items-center gap-2 text-body">
        <Mail size={16} aria-hidden className="shrink-0 text-muted-foreground" />
        <span dir="auto" className="shrink-0 font-semibold text-foreground">
          {to?.address}
        </span>
        {draft.subject ? (
          <span dir="auto" className="min-w-0 truncate text-muted-foreground">
            {draft.subject}
          </span>
        ) : null}
        <ChevronRight
          size={14}
          aria-hidden
          className="ms-auto shrink-0 text-foreground-subtle rtl:-scale-x-100"
        />
      </span>
      <span dir="auto" className="truncate ps-6 text-meta text-muted-foreground">
        {draft.body.replace(/\s+/g, " ")}
      </span>
    </button>
  );
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
