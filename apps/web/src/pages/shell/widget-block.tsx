import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@tangow/contracts";
import { buildWidgetDocument, parseWidgetHeightMessage } from "@tangow/core/widget";
import { homeWidgetSize, radii, sizes } from "@tangow/ui-tokens";
import {
  BotAvatar,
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
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
export function WidgetDialog({
  open,
  onOpenChange,
  children,
  title,
  subtitle,
  home = false,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  title: string;
  subtitle?: string | null;
  home?: boolean;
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
        variant={home ? "window" : "dialog"}
        className="flex h-[92dvh] w-[94vw] flex-col gap-4 overflow-hidden p-2 sm:max-w-none"
      >
        <div className="flex items-center justify-between gap-2 px-2">
          <div className="min-w-0">
            <DialogTitle className={home ? "truncate text-title" : "truncate text-meta"}>
              {title}
            </DialogTitle>
            {subtitle ? (
              <p className="truncate text-meta text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            <DialogClose aria-label={t`Close`} render={<Button variant="ghost" size="icon-sm" />}>
              <X />
            </DialogClose>
          </div>
        </div>
        {children}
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
        title={title}
        actions={actions}
      >
        <FullPage html={state.html} theme={theme} title={title} />
      </WidgetDialog>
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

function FullPage({
  html,
  theme,
  title,
}: {
  html: string;
  theme: "light" | "dark";
  title: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-card bg-chat-bot">
      <WidgetFrame html={html} theme={theme} title={title} fullscreen />
    </div>
  );
}

export type HomeWidgetSource = {
  id: string;
  drawing?: { artifactId: string; html: string; title: string };
};
export const OpenHomeWidget = createContext<((source: HomeWidgetSource) => void) | null>(null);

/** Keep the drawing at its native dimensions. Its script fits text inside the frame.
 * Undefined is still fetching a drawing. Null is a widget with nothing to report. */
export function HomeWidgetPreview({
  html,
  title,
  character,
}: {
  html: string | null | undefined;
  title: string;
  character?: string | null;
}) {
  const { t } = useLingui();
  const theme = useDocumentTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState<string>();
  const srcDoc = useMemo(
    () => (html == null ? undefined : buildWidgetDocument({ html, theme, bare: true })),
    [html, theme],
  );
  const loading = html === undefined || (html !== null && loaded !== srcDoc);
  const { width, height } = homeWidgetSize;
  useEffect(() => {
    const element = frame.current;
    if (!element?.parentElement) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) element.style.transform = `scale(${entry.contentRect.width / width})`;
    });
    observer.observe(element.parentElement);
    return () => observer.disconnect();
  }, [html, width]);
  return (
    <div
      aria-busy={loading}
      className="relative w-full overflow-hidden bg-card shadow-paper-edge"
      style={{
        aspectRatio: width / height,
        borderRadius: `${(100 * radii.block) / width}% / ${(100 * radii.block) / height}%`,
      }}
    >
      {loading && (
        <div
          aria-hidden
          className="absolute inset-x-1/20 inset-y-1/9 flex flex-col justify-between"
        >
          <Skeleton className="h-1/9 w-2/5 rounded-chip bg-secondary" />
          <Skeleton className="h-1/3 w-7/10 rounded-chip bg-secondary" />
          <Skeleton className="h-1/9 w-11/20 rounded-chip bg-secondary" />
        </div>
      )}
      {html === null && (
        <div className="flex size-full flex-col items-center justify-center gap-1 text-meta text-muted-foreground">
          <BotAvatar character={character} size={sizes.tabBarAvatar * 2} />
          {t`Nothing to report`}
        </div>
      )}
      {srcDoc && (
        <iframe
          ref={frame}
          title={title}
          sandbox="allow-scripts"
          tabIndex={-1}
          width={width}
          height={height}
          scrolling="no"
          className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
          srcDoc={srcDoc}
          style={{ opacity: loading ? 0 : 1 }}
          onLoad={() => setLoaded(srcDoc)}
        />
      )}
    </div>
  );
}

export function DrawingPreview({
  drawing,
  title,
  thumbnail,
}: {
  thumbnail?: boolean;
  drawing: ArtifactTarget & { artifactId: string };
  title: string;
}) {
  const state = useWidgetHtml(drawing, drawing.artifactId);
  if (state.status === "error") return thumbnail ? null : <WidgetLoadError retry={state.retry} />;
  return (
    <HomeWidgetPreview html={state.status === "ready" ? state.html : undefined} title={title} />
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
  const openHomeWidget = useContext(OpenHomeWidget);
  if (state.status === "error") return <WidgetLoadError retry={state.retry} />;
  const id = block.homeWidgetId;
  if (id && openHomeWidget) {
    if (state.status !== "ready")
      return (
        <div className="w-full" style={{ maxWidth: homeWidgetSize.width }}>
          <HomeWidgetPreview html={undefined} title={block.title} />
        </div>
      );
    const { artifactId, title } = block;
    return (
      <button
        type="button"
        className="rk-press w-full rounded-block"
        style={{ maxWidth: homeWidgetSize.width }}
        aria-label={title}
        onClick={() => openHomeWidget({ id, drawing: { artifactId, title, html: state.html } })}
      >
        <HomeWidgetPreview html={state.html} title={title} />
      </button>
    );
  }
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
        <WidgetDialog open={expanded} onOpenChange={setExpanded} title={block.title}>
          <FullPage html={state.html} theme={theme} title={block.title} />
        </WidgetDialog>
      ) : null}
    </>
  );
}
