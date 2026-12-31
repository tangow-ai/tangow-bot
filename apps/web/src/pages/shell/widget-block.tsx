import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@tangow/contracts";
import { buildWidgetDocument, parseWidgetHeightMessage } from "@tangow/core/widget";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Skeleton,
  Surface,
} from "@tangow/ui-web";
import { CircleX, Maximize2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ArtifactTarget } from "../../lib/artifact-open";
import { fetchArtifactBytes } from "../../lib/artifact-open";

/**
 * Stands in for a widget until its content has painted, at the frame's initial height: the kit's
 * figures, then its bars.
 */
function WidgetSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={`flex h-48 flex-col gap-4 px-4 pt-2 pb-4 ${className ?? ""}`}>
      <div className="grid grid-cols-3 gap-3">
        {["w-3/5", "w-1/2", "w-2/3"].map((width) => (
          <div key={width} className="flex flex-col gap-2">
            <Skeleton className={`h-3 rounded-chip bg-chat-bot-fill ${width}`} />
            <Skeleton className="h-5.5 w-4/5 rounded-chip bg-chat-bot-fill" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3.5 pt-1">
        {["w-11/12", "w-3/4", "w-1/2"].map((width) => (
          <Skeleton key={width} className={`h-share-bar rounded-full bg-chat-bot-fill ${width}`} />
        ))}
      </div>
    </div>
  );
}

/** A widget that could not load: one line on the bot's paper, and a way to try again. */
function WidgetLoadError({ retry }: { retry: () => void }) {
  const { t } = useLingui();
  return (
    <Surface className="flex items-center gap-2 py-1.5 ps-4 pe-1.5 text-meta">
      <CircleX aria-hidden className="size-3.5 shrink-0 fill-destructive text-chat-bot" />
      <span className="min-w-0 flex-1">{t`Could not load this file.`}</span>
      <Button variant="capsuleSecondary" size="quickReply" onClick={retry} className="rk-tap">
        {t`Retry`}
      </Button>
    </Surface>
  );
}

function WidgetFrame({
  html,
  theme,
  title,
  fullscreen = false,
  onReady,
}: {
  html: string;
  theme: "light" | "dark";
  title: string;
  fullscreen?: boolean;
  /** First height report: the widget's content has painted. */
  onReady?: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const [navigated, setNavigated] = useState(false);
  const [height, setHeight] = useState(192);
  const [document] = useState(() => buildWidgetDocument({ html, theme }));
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ tangowWidgetTheme: theme }, "*");
  }, [theme]);
  useEffect(() => {
    if (fullscreen) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const measured = parseWidgetHeightMessage(event.data);
      if (measured === null) return;
      setHeight(Math.min(measured, 20_000));
      onReady?.();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [fullscreen, onReady]);
  return (
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      allow="fullscreen"
      srcDoc={document}
      loading="lazy"
      scrolling={fullscreen ? "auto" : "no"}
      hidden={navigated}
      onLoad={() => {
        loads.current += 1;
        if (loads.current > 1) setNavigated(true);
        else frame.current?.contentWindow?.postMessage({ tangowWidgetTheme: theme }, "*");
      }}
      className={
        navigated
          ? "hidden"
          : fullscreen
            ? "h-full min-h-0 w-full flex-1 border-0"
            : "block w-full border-0"
      }
      style={fullscreen ? undefined : { height }}
    />
  );
}

function useWidgetHtml(artifactTarget: ArtifactTarget, artifactId: string) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const [state, setState] = useState<
    { status: "loading" } | { status: "ready"; html: string } | { status: "error" }
  >({ status: "loading" });
  const botId = "botId" in artifactTarget ? artifactTarget.botId : undefined;
  const groupId = "groupId" in artifactTarget ? artifactTarget.groupId : undefined;
  const spaceId = artifactTarget.spaceId;
  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    const target: ArtifactTarget =
      botId !== undefined ? { botId, spaceId } : { groupId: groupId!, spaceId };
    void fetchArtifactBytes(target, artifactId).then(
      (bytes) => {
        if (!cancelled) setState({ status: "ready", html: new TextDecoder().decode(bytes) });
      },
      () => {
        if (!cancelled) setState({ status: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [botId, groupId, spaceId, artifactId, attempt]);
  return { ...state, retry };
}

export function useDocumentTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/** A widget on the whole screen, with room in its header for the opener's own actions. */
function WidgetDialog({
  open,
  onOpenChange,
  html,
  theme,
  title,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  html: string;
  theme: "light" | "dark";
  title: string;
  actions?: ReactNode;
}) {
  const { t } = useLingui();
  // Focus rests on the window, so no control wears a focus ring until Tab.
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={popup}
        initialFocus={popup}
        showCloseButton={false}
        className="flex h-[92dvh] w-[94vw] max-w-none flex-col overflow-hidden p-2 sm:max-w-none"
      >
        <div className="flex items-center justify-between gap-2 px-2">
          <DialogTitle className="min-w-0 truncate text-meta">{title}</DialogTitle>
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            <DialogClose aria-label={t`Close`} render={<Button variant="ghost" size="icon-sm" />}>
              <X />
            </DialogClose>
          </div>
        </div>
        {/* The widget's page is transparent, so it keeps the bot's paper under it here too. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-card bg-chat-bot">
          <WidgetFrame html={html} theme={theme} title={title} fullscreen />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A widget opened from outside its message, the Library's way: nothing is read or run until the
 * person opens it.
 */
export function WidgetViewer({
  target,
  artifactId,
  title,
  onClose,
  actions,
}: {
  target: ArtifactTarget;
  artifactId: string;
  title: string;
  onClose: () => void;
  actions?: ReactNode;
}) {
  const state = useWidgetHtml(target, artifactId);
  const theme = useDocumentTheme();
  const popup = useRef<HTMLDivElement>(null);
  if (state.status === "ready") {
    return (
      <WidgetDialog
        open
        onOpenChange={(open) => !open && onClose()}
        html={state.html}
        theme={theme}
        title={title}
        actions={actions}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={popup}
        // Without a control of its own, it would hand its first focus to the voice's pill.
        initialFocus={popup}
        showCloseButton={false}
        className="bg-chat-bot p-0"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {state.status === "loading" ? <WidgetSkeleton /> : <WidgetLoadError retry={state.retry} />}
      </DialogContent>
    </Dialog>
  );
}

export function WidgetBlockView({
  block,
  artifactTarget,
}: {
  block: Extract<MessageBlock, { kind: "widget" }>;
  artifactTarget: ArtifactTarget;
}) {
  const { t } = useLingui();
  const state = useWidgetHtml(artifactTarget, block.artifactId);
  const [expanded, setExpanded] = useState(false);
  const [painted, setPainted] = useState(false);
  const markPainted = useCallback(() => setPainted(true), []);
  const theme = useDocumentTheme();
  if (state.status === "error") return <WidgetLoadError retry={state.retry} />;
  return (
    <>
      <Surface className="w-full overflow-hidden">
        <div className="flex min-h-mobile-stack items-center gap-2 ps-4 pe-2">
          <span className="min-w-0 flex-1 truncate text-block-header text-muted-foreground">
            {block.title}
          </span>
          {state.status === "ready" ? (
            <Button
              variant="roundIcon"
              size="roundIconSm"
              aria-label={t`Open in full screen`}
              onClick={() => setExpanded(true)}
              className="pointer-coarse:size-mobile-stack"
            >
              <Maximize2 />
            </Button>
          ) : null}
        </div>
        {state.status === "ready" ? (
          <div className="relative">
            <div className={painted ? undefined : "opacity-0"}>
              <WidgetFrame
                key={block.artifactId}
                html={state.html}
                theme={theme}
                title={block.title}
                onReady={markPainted}
              />
            </div>
            {painted ? null : <WidgetSkeleton className="absolute inset-x-0 top-0" />}
          </div>
        ) : (
          <WidgetSkeleton />
        )}
      </Surface>
      {state.status === "ready" ? (
        <WidgetDialog
          open={expanded}
          onOpenChange={setExpanded}
          html={state.html}
          theme={theme}
          title={block.title}
        />
      ) : null}
    </>
  );
}
