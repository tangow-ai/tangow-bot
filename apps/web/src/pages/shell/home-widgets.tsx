import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { HomeWidgetLibrary } from "@tangow/contracts";
import type { HomeCard } from "@tangow/core/home-widget/library";
import { homeWidgetConversation } from "@tangow/core/home-widget/library";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@tangow/ui-web";
import { MessagesSquare, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { rpc } from "../../lib/rpc";
import { newClientNonce } from "../../lib/use-send-attempt";
import { threadJumpLocation } from "./layout";
import type { ComposerDraft } from "./use-composer-draft";
import type { ThreadViewState } from "./use-thread-view";
import { VersionPicker } from "./version-picker";
import type { HomeWidgetSource } from "./widget-block";
import { DrawingPreview, HomeWidgetPreview, WidgetDialog } from "./widget-block";

export function homeCardTitle(card: HomeCard) {
  const bot = card.botName ?? t`Bot`;
  return card.isDefault ? t`Chosen by ${bot}` : (card.title ?? t`iOS widgets`);
}

type Destination = {
  target: NonNullable<HomeCard["open"]>;
  messageId?: string;
  editWidget?: string;
};

export function useHomeWidgets({
  visible,
  epoch,
  character,
  openSpaceChat,
  draft,
  thread,
  showLatest,
}: {
  visible: boolean;
  epoch: number;
  character?: string | null;
  openSpaceChat: (spaceId: string, path: string, state?: object) => void;
  draft: ComposerDraft;
  thread: ThreadViewState;
  showLatest: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [source, open] = useState<HomeWidgetSource | null>(null);
  const [library, setLibrary] = useState<HomeWidgetLibrary | null>();
  useEffect(() => open(null), [location.key]);
  const [failed, setFailed] = useState(false);
  const read = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++read.current;
    try {
      const result = await rpc.homeWidget.library();
      if (current === read.current) {
        setLibrary(result);
        setFailed(false);
      }
      return result;
    } catch (error) {
      if (current !== read.current) return null;
      // An older server returns a plain-text 404 for an unknown procedure.
      if (
        error instanceof ORPCError &&
        error.status === 404 &&
        error.data?.headers?.["content-type"]?.startsWith("text/plain")
      ) {
        setLibrary(null);
      } else {
        setFailed(true);
      }
      return null;
    }
  }, []);
  useEffect(() => {
    if (!visible && !source) {
      setLibrary(undefined);
      setFailed(false);
      return;
    }
    const load = () => void refresh();
    load();
    window.addEventListener("focus", load);
    return () => {
      read.current++;
      window.removeEventListener("focus", load);
    };
  }, [visible, source, refresh, epoch]);

  // A widget can take the person away from a different conversation. Keep its words
  // in this shell until that composer mounts again, out of history and storage.
  const interrupted = useRef(new Map<string, string>());
  const currentChat = threadJumpLocation(thread.transcriptArtifactTarget).pathname;
  // During a space switch the old composer stays mounted until the new space loads.
  // Only restore its words when the person returns to that conversation.
  useEffect(() => {
    const composer = draft.composer.current;
    if (!composer || currentChat !== location.pathname || !thread.activeSnapshot) return;
    const saved = interrupted.current.get(currentChat);
    if (!saved) return;
    interrupted.current.delete(currentChat);
    if (!composer.text()) composer.prefill(saved);
  }, [currentChat, location.pathname, draft.composer, thread.activeSnapshot?.threadId]);

  // History can be revisited or reloaded. Only this live navigation owns the prefill.
  const pending = useRef<{ key: string; editWidget: string; messageId?: string } | null>(null);
  const openChat = ({ target, messageId, editWidget }: Destination) => {
    open(null);
    const { pathname, search } = threadJumpLocation({ ...target, messageId });
    if (pathname !== currentChat) {
      const text = draft.composer.current?.text();
      if (text) interrupted.current.set(currentChat, text);
    }
    const key = newClientNonce();
    pending.current = editWidget ? { key, editWidget, messageId } : null;
    const state = editWidget ? { widgetAction: key } : undefined;
    if (pathname === location.pathname && !visible) {
      navigate(pathname + (search ?? ""), {
        replace: true,
        state: { ...location.state, ...state },
      });
    } else {
      if (!messageId && pathname === location.pathname) showLatest();
      openSpaceChat(target.spaceId, pathname + (search ?? ""), state);
    }
  };
  useEffect(() => {
    const composer = draft.composer.current;
    if (!composer || !thread.activeSnapshot) return;
    if (currentChat !== location.pathname) return;
    const action = pending.current;
    if (!action || location.state?.widgetAction !== action.key) return;
    if (action.messageId && new URLSearchParams(location.search).has("m")) return;
    pending.current = null;
    const { messageId, editWidget } = action;
    // A row can fold several entries from one run. Reply to the drawing's own entry.
    const rowId = messageId && thread.view.rowOf.get(messageId);
    const item = thread.view.rows.find((row) => row.item.id === rowId)?.item;
    const block =
      item?.kind === "message" &&
      item.blocks.find((block) => block.kind === "widget" && block.artifactId === editWidget);
    draft.cancelRewind();
    draft.setReplyTarget(
      item?.kind === "message" && block && block.kind === "widget" && messageId
        ? {
            ...item,
            drawing: {
              ...thread.transcriptArtifactTarget,
              artifactId: editWidget,
              messageId,
              title: block.title,
            },
          }
        : null,
    );
    composer.prefill(messageId ? "" : editWidget);
  }, [location, draft, thread, currentChat]);

  const card = library?.widgets.find((item) => item.id === source?.id);
  // A historical drawing can open read-only after deletion. Close a live viewer on removal.
  const wasAvailable = useRef<string | null>(null);
  useEffect(() => {
    if (source && library && !card && (!source.drawing || wasAvailable.current === source.id))
      open(null);
    wasAvailable.current = card?.id ?? null;
  }, [source, library, card]);
  const viewer =
    source && (card || source.drawing) ? (
      <HomeWidgetViewer
        key={source.id}
        source={source}
        card={card}
        primary={library?.primaryBot}
        character={character}
        onClose={() => open(null)}
        openChat={openChat}
        refresh={refresh}
      />
    ) : null;
  // A failed refresh keeps the cards already on screen.
  return {
    library,
    failed: failed && library === undefined,
    refresh,
    open,
    openChat,
    viewer,
    character,
  };
}
export type HomeWidgets = ReturnType<typeof useHomeWidgets>;

function HomeWidgetViewer({
  source,
  card,
  primary,
  character,
  onClose,
  openChat,
  refresh,
}: {
  source: HomeWidgetSource;
  card?: HomeCard;
  primary?: HomeWidgetLibrary["primaryBot"];
  character?: string | null;
  onClose: () => void;
  openChat: (destination: Destination) => void;
  refresh: () => Promise<HomeWidgetLibrary | null>;
}) {
  const { t } = useLingui();
  const [picked, setPicked] = useState(source.drawing?.artifactId);
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const title = card ? homeCardTitle(card) : source.drawing!.title;
  const versions = card?.versions ?? [];
  const at = picked ? versions.findIndex((v) => v.artifactId === picked) : 0;
  const drawing = versions[at];
  const editDraft = () => t`In the widget “${title}”: `;
  const conversation = card && homeWidgetConversation(card, drawing, false, editDraft);
  const edit = card && homeWidgetConversation(card, drawing, true, editDraft);
  const bot = primary?.name ?? t`Bot`;
  async function remove() {
    setRemoving(true);
    try {
      await rpc.homeWidget.remove({ id: source.id });
      onClose();
    } catch {
      const latest = await refresh();
      if (latest && !latest.widgets.some((widget) => widget.id === source.id)) onClose();
      else {
        setRemoving(false);
        setFailed(true);
      }
    }
  }
  return (
    <>
      <WidgetDialog
        open
        home
        onOpenChange={(value) => {
          if (!value) onClose();
        }}
        title={title}
        subtitle={card && !card.isDefault ? card.botName : null}
        actions={
          <>
            {versions.length > 1 && drawing ? (
              <VersionPicker
                versions={versions.map((v) => ({ id: v.artifactId, createdAt: v.createdAt }))}
                at={at}
                onPick={(index) => setPicked(versions[index]!.artifactId)}
              />
            ) : null}
            {conversation ? (
              <Button
                variant="roundIconSecondary"
                size="roundIcon"
                className="pointer-coarse:size-mobile-stack"
                aria-label={t`View in conversation`}
                title={t`View in conversation`}
                onClick={() => openChat(conversation)}
              >
                <MessagesSquare />
              </Button>
            ) : null}
            {card && !card.isDefault ? (
              <Button
                variant="roundIconSecondary"
                size="roundIcon"
                className="pointer-coarse:size-mobile-stack"
                aria-label={t`Delete`}
                title={t`Delete`}
                onClick={() => {
                  setFailed(false);
                  setConfirm(true);
                }}
              >
                <Trash2 />
              </Button>
            ) : null}
          </>
        }
      >
        <div className="mx-auto flex w-full max-w-block flex-1 flex-col items-center px-2 pb-4">
          <div className="flex-1" />
          <div className="w-full [&>div]:shadow-card">
            {source.drawing && picked === source.drawing.artifactId ? (
              <HomeWidgetPreview html={source.drawing.html} title={title} />
            ) : picked && drawing ? (
              <DrawingPreview key={picked} drawing={drawing} title={title} />
            ) : (
              <HomeWidgetPreview html={card?.html ?? null} title={title} character={character} />
            )}
          </div>
          <div className="grow-2" />
          {edit ? (
            <Button variant="capsule" size="full" onClick={() => openChat(edit)}>{t`Edit`}</Button>
          ) : null}
        </div>
      </WidgetDialog>
      {confirm && (
        <AlertDialog open onOpenChange={setConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t`Delete “${title}”?`}</AlertDialogTitle>
              {card?.shown && (
                <AlertDialogDescription>{t`On the Home Screen, content chosen by ${bot} will replace it.`}</AlertDialogDescription>
              )}
            </AlertDialogHeader>
            {failed && (
              <p
                role="alert"
                className="text-meta text-destructive"
              >{t`Could not complete action`}</p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel className="max-sm:h-mobile-stack max-sm:rounded-full">{t`Cancel`}</AlertDialogCancel>
              <AlertDialogAction
                className="max-sm:h-mobile-stack max-sm:rounded-full"
                disabled={removing}
                variant="destructive"
                onClick={remove}
              >{t`Delete`}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
