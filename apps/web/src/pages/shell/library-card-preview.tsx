import type { LibraryPreviewLine } from "@tangow/core";
import {
  LIBRARY_PREVIEW_CHARS,
  libraryPreviewFamily,
  libraryPreviewLines,
  libraryPreviewTable,
  libraryPreviewText,
  libraryPreviewTitle,
} from "@tangow/core";
import type { HomeCard } from "@tangow/core/home-widget/library";
import {
  buildWidgetDocument,
  WIDGET_LAYOUT_WIDTH,
  WIDGET_READ_BYTES,
  widgetPreviewPage,
} from "@tangow/core/widget";
import { sizes } from "@tangow/ui-tokens";
import { cn } from "@tangow/ui-web";
import { FileText, Image, LayoutDashboard, Table2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ArtifactTarget } from "../../lib/artifact-open";
import { fetchArtifactBytes } from "../../lib/artifact-open";
import type { LibraryObject } from "../../lib/library";
import { useArtifactImageSrc } from "./use-artifact-image-src";
import { HomeWidgetPreview, useDocumentTheme } from "./widget-block";

export function targetOf(
  object: Pick<LibraryObject, "botId" | "groupId" | "spaceId">,
): ArtifactTarget {
  return {
    ...(object.groupId ? { groupId: object.groupId } : { botId: object.botId ?? "" }),
    spaceId: object.spaceId,
  };
}

/** Whether the element has come near the screen: a shelf's far cards read nothing until then. */
function useWhenVisible<El extends HTMLElement>(mode: "once" | "while-visible" = "once") {
  const ref = useRef<El>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return setVisible(true);
    const observer = new IntersectionObserver(
      (seen) => {
        const nearby = seen.at(-1)?.isIntersecting ?? false;
        setVisible(nearby);
        if (nearby && mode === "once") observer.disconnect();
      },
      { rootMargin: "320px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [mode]);
  return [ref, visible] as const;
}

/** The start of a text file, read once per object: the Library rebuilds its objects every render. */
function useFirstText(
  object: LibraryObject,
  enabled: boolean,
  limit: number = LIBRARY_PREVIEW_CHARS,
) {
  const [text, setText] = useState<string | null>(null);
  const { id, botId, groupId, spaceId } = object;
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchArtifactBytes(targetOf({ botId, groupId, spaceId }), id).then(
      (bytes) => {
        // Only the start is decoded: a card shows a few lines, or the top of a page.
        const start = bytes.subarray(0, limit);
        if (!cancelled) setText(new TextDecoder().decode(start));
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, id, botId, groupId, spaceId, limit]);
  return text;
}

const SHEET = "h-library-preview w-library-card overflow-hidden rounded-card shadow-paper-edge";

function Paper({ title, lines }: { title: string; lines: readonly LibraryPreviewLine[] }) {
  return (
    <div
      className={cn(
        SHEET,
        "flex flex-col gap-1 bg-paper px-3.5 py-4 text-start text-preview-text text-paper-text",
      )}
    >
      <b dir="auto" className="mb-1 line-clamp-3 shrink-0 text-preview-title text-paper-ink">
        {title}
      </b>
      {lines.length === 0 ? (
        <div aria-hidden className="mt-1 flex flex-col gap-1.5">
          {["w-full", "w-5/6", "w-full", "w-2/3", "w-3/4"].map((width, index) => (
            <span key={index} className={cn("h-1 rounded-full bg-paper-rule", width)} />
          ))}
        </div>
      ) : null}
      {lines.length > 0 ? (
        <div className="rk-fade-foot flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
          {lines.map((line, index) => (
            <p
              key={`${index}-${line.text}`}
              dir="auto"
              className={cn(
                "line-clamp-2 shrink-0",
                line.heading && "mt-1 font-bold text-paper-ink first:mt-0",
              )}
            >
              {line.text}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Grid({ table }: { table: { header: string[]; rows: string[][] } | null }) {
  if (!table) {
    return (
      <div className={cn(SHEET, "grid place-items-center bg-paper text-paper-text")}>
        <Table2 className="size-6" aria-hidden />
      </div>
    );
  }
  const row = (cells: string[], key: string, head?: boolean) => (
    <div
      key={key}
      className={cn(
        "grid grid-cols-3 gap-1 border-b border-paper-rule leading-3.5",
        head && "font-bold text-paper-ink",
      )}
    >
      {cells.map((cell, index) => (
        <span key={index} dir="auto" className="truncate">
          {cell}
        </span>
      ))}
    </div>
  );
  return (
    <div className={cn(SHEET, "bg-paper px-2.5 py-3 text-start text-preview-text text-paper-text")}>
      {row(table.header, "head", true)}
      {table.rows.map((cells, index) => row(cells, String(index)))}
    </div>
  );
}

// A widget page is laid out narrow, then scaled down so its text reads like a paper card's.
const CARD_WIDTH = sizes.libraryCard;
const CARD_HEIGHT = sizes.libraryPreview;

function WidgetPage({ html }: { html: string }) {
  const theme = useDocumentTheme();
  const srcDoc = useMemo(() => buildWidgetDocument({ html, theme, preview: true }), [html, theme]);
  return (
    <div className={cn(SHEET, "bg-card")}>
      {/* biome-ignore lint/a11y/useIframeTitle: a picture, hidden from assistive tech; the card is labelled below */}
      <iframe
        sandbox=""
        tabIndex={-1}
        title=""
        aria-hidden
        srcDoc={srcDoc}
        className="pointer-events-none origin-top-left border-0 bg-transparent"
        style={{
          width: WIDGET_LAYOUT_WIDTH,
          height: (WIDGET_LAYOUT_WIDTH * CARD_HEIGHT) / CARD_WIDTH,
          transform: `scale(${CARD_WIDTH / WIDGET_LAYOUT_WIDTH})`,
        }}
      />
    </div>
  );
}

function Tile({ children }: { children: ReactNode }) {
  return (
    <div
      className={cn(SHEET, "grid place-items-center bg-card p-3 text-center text-muted-foreground")}
    >
      {children}
    </div>
  );
}

/**
 * What a card draws of its object, by family. A widget is read once the card is near the screen
 * and drawn as its page, scaled down; its code never runs, and a page that only code draws keeps
 * the icon tile. Text is read only once the card is near the screen.
 */
export function CardPreview({ object }: { object: LibraryObject }) {
  const family = libraryPreviewFamily(object);
  const kind = libraryPreviewText(object);
  const [ref, visible] = useWhenVisible<HTMLDivElement>();
  const text = useFirstText(
    object,
    visible && (kind !== null || family === "widget"),
    family === "widget" ? WIDGET_READ_BYTES : undefined,
  );
  // Sanitized once per read: the Library rebuilds its cards on every render.
  const page = useMemo(
    () => (family === "widget" && text !== null ? widgetPreviewPage(text) : null),
    [family, text],
  );
  const image = useArtifactImageSrc<HTMLDivElement>(
    targetOf(object),
    object.id,
    family === "photo",
  );
  let preview: ReactNode;
  if (family === "photo") {
    preview = (
      <div
        ref={image.container}
        className={cn(SHEET, "grid place-items-center bg-muted text-muted-foreground")}
      >
        {image.failed ? (
          <Image className="size-6" aria-hidden />
        ) : image.src ? (
          <img
            src={image.src}
            alt=""
            onError={image.onImageError}
            className="size-full object-cover"
          />
        ) : null}
      </div>
    );
  } else if (family === "widget") {
    preview = page ? (
      <WidgetPage html={page} />
    ) : (
      <Tile>
        <span className="flex flex-col items-center gap-2">
          <LayoutDashboard className="size-6" aria-hidden />
          <span dir="auto" className="line-clamp-3 text-title text-foreground">
            {object.name}
          </span>
        </span>
      </Tile>
    );
  } else if (family === "grid") {
    preview = <Grid table={kind === "csv" && text ? libraryPreviewTable(text) : null} />;
  } else if (family === "paper") {
    const markdown = kind === "markdown" ? text : null;
    const title = libraryPreviewTitle(object.name, markdown);
    preview = <Paper title={title} lines={text ? libraryPreviewLines(text, title) : []} />;
  } else {
    preview = (
      <Tile>
        <FileText className="size-6" aria-hidden />
      </Tile>
    );
  }
  return (
    // A picture of the page: the card's name and meta below are its label.
    <div ref={ref} aria-hidden className="relative">
      <LibraryPile count={object.versions.length} />
      <div className="relative">{preview}</div>
    </div>
  );
}

/** File cards read once. A drawing runs a frame only while near the viewport. */
export function HomeCardPreview({
  card,
  title,
  character,
}: {
  card: HomeCard;
  title: string;
  character?: string | null;
}) {
  const [ref, visible] = useWhenVisible<HTMLDivElement>("while-visible");
  return (
    <div ref={ref} aria-hidden className="relative w-full">
      <LibraryPile count={card.versions.length} home />
      <HomeWidgetPreview
        key={String(visible)}
        html={visible ? card.html : undefined}
        title={title}
        character={character}
      />
    </div>
  );
}

function LibraryPile({ count, home = false }: { count: number; home?: boolean }) {
  if (count < 2) return null;
  const radius = home ? "rounded-mobile-group" : "rounded-card";
  return (
    <>
      <span
        aria-hidden
        className={cn(
          radius,
          "absolute inset-0 -translate-x-px translate-y-0.5 -rotate-2 bg-card shadow-paper-edge",
        )}
      />
      <span
        aria-hidden
        className={cn(
          radius,
          "absolute inset-0 translate-x-px translate-y-px rotate-1.5 bg-card shadow-paper-edge",
        )}
      />
    </>
  );
}
