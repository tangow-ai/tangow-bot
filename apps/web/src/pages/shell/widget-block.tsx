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
import { Maximize2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ArtifactTarget } from "../../lib/artifact-open";
import { fetchArtifactBytes } from "../../lib/artifact-open";

/** Stands in for a widget until its content has painted, at the frame's initial height. */
function WidgetSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={`flex h-48 flex-col gap-3 p-4 ${className ?? ""}`}>
      <Skeleton className="h-5 w-2/5 bg-foreground/10" />
      <Skeleton className="h-14 w-full rounded-xl bg-foreground/10" />
      <Skeleton className="h-14 w-full rounded-xl bg-foreground/10" />
    </div>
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
  }, [botId, groupId, spaceId, artifactId]);
  return state;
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
        <WidgetFrame html={html} theme={theme} title={title} fullscreen />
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
  const { t } = useLingui();
  const state = useWidgetHtml(target, artifactId);
  const theme = useDocumentTheme();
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
      <DialogContent showCloseButton={false} className="p-0">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {state.status === "loading" ? (
          <WidgetSkeleton />
        ) : (
          <p className="p-4 text-meta text-destructive">{t`Could not load this file.`}</p>
        )}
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
  if (state.status === "loading") {
    return (
      <Surface className="w-full overflow-hidden">
        <WidgetSkeleton />
      </Surface>
    );
  }
  if (state.status === "error") {
    return (
      <Surface className="p-4 text-meta text-destructive">{t`Could not load this file.`}</Surface>
    );
  }
  return (
    <>
      <Surface className="group relative w-full overflow-hidden">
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
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label={t`Open in full screen`}
          onClick={() => setExpanded(true)}
          // A pointer reveals it over the corner on hover. A touch screen has no hover, so it sits
          // under the widget instead of covering the content in that corner, at full touch size so
          // its tap area does not reach back over the widget.
          className="rk-tap absolute end-2 top-2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:relative pointer-coarse:size-mobile-stack pointer-coarse:inset-auto pointer-coarse:ms-auto pointer-coarse:me-2 pointer-coarse:mb-2 pointer-coarse:flex pointer-coarse:bg-transparent pointer-coarse:text-muted-foreground pointer-coarse:opacity-100"
        >
          <Maximize2 />
        </Button>
      </Surface>
      <WidgetDialog
        open={expanded}
        onOpenChange={setExpanded}
        html={state.html}
        theme={theme}
        title={block.title}
      />
    </>
  );
}
