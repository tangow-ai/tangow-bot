import { i18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import type { StackImage } from "@tangow/core";
import { IMAGE_STACK, threadTimeMarkerLabel } from "@tangow/core";
import { Button, cn, Dialog, DialogClose, DialogContent, DialogTitle } from "@tangow/ui-web";
import { ChevronLeft, ChevronRight, RotateCw, X } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ArtifactTarget } from "../../lib/artifact-open";
import { useCoversConversation } from "./conversation-cover";
import { useArtifactImageSrc } from "./use-artifact-image-src";

const roundControl =
  "absolute top-1/2 -translate-y-1/2 rounded-full bg-media-backdrop-control text-media-backdrop-foreground hover:bg-media-backdrop-control/80 hover:text-media-backdrop-foreground data-disabled:opacity-40";

/** Where a fitted picture is drawn inside its element, which `object-contain` letterboxes. */
function drawnRect(img: HTMLImageElement): DOMRect {
  const box = img.getBoundingClientRect();
  if (!img.naturalWidth || !img.naturalHeight) return box;
  const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
  const width = img.naturalWidth * scale;
  const height = img.naturalHeight * scale;
  return new DOMRect(
    box.left + (box.width - width) / 2,
    box.top + (box.height - height) / 2,
    width,
    height,
  );
}

/** The enlarged picture of one image, read from the thread's artifacts as the stack's cards are. */
function ViewerPicture({
  target,
  image,
  label,
}: {
  target: ArtifactTarget;
  image: StackImage;
  label: string;
}) {
  const { t } = useLingui();
  const { container, src, failed, onImageError, retry } = useArtifactImageSrc(
    target,
    image.artifactId,
  );
  // Its real size is one picture pixel per screen pixel: a 2x screenshot shows at half its pixels.
  const [real, setReal] = useState<{ width: number; height: number } | undefined>();
  // A picture larger than the screen opens at its real size on a click or tap, scrolled to the
  // point pressed; another click fits it again. A smaller one offers no zoom: its real size would
  // shrink it.
  const [zoomable, setZoomable] = useState(false);
  const [actual, setActual] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLButtonElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const focus = useRef<[number, number]>([0.5, 0.5]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!actual || !el) return;
    el.scrollLeft = focus.current[0] * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = focus.current[1] * el.scrollHeight - el.clientHeight / 2;
  }, [actual]);
  return (
    <div ref={container} className="absolute inset-0 flex">
      {src && !failed ? (
        <div
          ref={scroller}
          className={cn("flex size-full", actual ? "overflow-auto overscroll-contain" : "p-4")}
        >
          <button
            ref={frame}
            type="button"
            aria-label={t`Actual size`}
            aria-pressed={actual}
            disabled={!zoomable}
            onClick={(event) => {
              const img = picture.current;
              if (!img) return;
              const box = drawnRect(img);
              const inside =
                event.clientX >= box.left &&
                event.clientX <= box.left + box.width &&
                event.clientY >= box.top &&
                event.clientY <= box.top + box.height;
              // The backdrop around a fitted picture is not part of it.
              if (event.detail !== 0 && !actual && !inside) return;
              focus.current =
                event.detail === 0
                  ? [0.5, 0.5]
                  : [
                      (event.clientX - box.left) / box.width,
                      (event.clientY - box.top) / box.height,
                    ];
              setActual(!actual);
            }}
            className={cn(
              "flex shrink-0 items-center justify-center outline-none focus-visible:outline-2 focus-visible:outline-media-backdrop-foreground",
              actual ? "m-auto" : "size-full",
            )}
          >
            <img
              ref={picture}
              src={src}
              alt={label}
              onError={onImageError}
              onLoad={(event) => {
                const img = event.currentTarget;
                const room = frame.current;
                // A picture with no size of its own keeps its fitted drawing and no zoom.
                if (!img.naturalWidth || !img.naturalHeight) return;
                const ratio = window.devicePixelRatio || 1;
                const size = { width: img.naturalWidth / ratio, height: img.naturalHeight / ratio };
                setReal(size);
                // Layout sizes, not drawn ones: the viewer is still scaling in as it opens.
                setZoomable(
                  !!room &&
                    (size.width > room.clientWidth + 1 || size.height > room.clientHeight + 1),
                );
              }}
              style={
                real &&
                // Fitted, a small picture grows to fill the screen, up to twice its size before it blurs.
                (actual ? real : { width: real.width * 2, height: real.height * 2 })
              }
              className={cn(
                "block",
                // Fitted, the picture fills the screen as a photo viewer draws it, small ones too.
                actual ? "max-w-none" : "max-h-full max-w-full object-contain",
                zoomable && (actual ? "cursor-zoom-out" : "cursor-zoom-in"),
              )}
            />
          </button>
        </div>
      ) : (
        <div
          className="m-auto grid w-[min(80vw,40rem)] max-w-full place-items-center rounded-card bg-media-backdrop-control"
          style={{ aspectRatio: 1 / IMAGE_STACK.frameRatio }}
        >
          {failed ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Retry`}
              onClick={retry}
              className="text-media-backdrop-muted hover:bg-media-backdrop-control hover:text-media-backdrop-foreground"
            >
              <RotateCw aria-hidden />
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** One image in the viewer's strip: a click shows it, the current one is ringed and kept in view. */
function ViewerThumb({
  target,
  image,
  label,
  current,
  onSelect,
}: {
  target: ArtifactTarget;
  image: StackImage;
  label: string;
  current: boolean;
  onSelect: () => void;
}) {
  const { container, src, onImageError } = useArtifactImageSrc<HTMLButtonElement>(
    target,
    image.artifactId,
  );
  const opening = useRef(true);
  useEffect(() => {
    const instant =
      opening.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    opening.current = false;
    if (!current) return;
    container.current?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: instant ? "instant" : "smooth",
    });
  }, [current]);
  return (
    <button
      ref={container}
      type="button"
      aria-label={label}
      aria-current={current || undefined}
      onClick={onSelect}
      className={cn(
        "size-viewer-thumb shrink-0 overflow-hidden rounded-row bg-media-backdrop-control transition-opacity duration-(--duration-hover) ease-quiet focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-media-backdrop-foreground",
        current ? "ring-selected ring-media-backdrop-foreground" : "opacity-60 hover:opacity-100",
      )}
    >
      {src ? (
        <img
          src={src}
          alt=""
          onError={onImageError}
          className="size-full object-cover object-top"
        />
      ) : null}
    </button>
  );
}

/**
 * A stack's images, one at a time, full screen on the media backdrop. The list is the stack as it was when
 * opened, from its front down (newest to oldest): an image arriving meanwhile never changes it.
 * With more than one, a strip of thumbnails under the image jumps to any of them. Escape and the focus returning to the
 * stack come from `Dialog`.
 */
export function ImageViewer({
  open,
  onOpenChange,
  target,
  images,
  index,
  onIndexChange,
  author,
  label,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ArtifactTarget;
  images: readonly StackImage[];
  index: number;
  onIndexChange: (index: number) => void;
  author: string;
  /** What assistive tech says for the image at a position: never its file name. */
  label: (n: number, total: number) => string;
  /** The opener's own actions, in the header beside Close. */
  actions?: ReactNode;
}) {
  const { t } = useLingui();
  useCoversConversation(open);
  const image = images[index];
  if (!image) return null;
  const step = (by: -1 | 1) => onIndexChange(Math.min(Math.max(index + by, 0), images.length - 1));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
  };
  const current = label(index + 1, images.length);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onKeyDown={onKeyDown}
        // Full screen, edge to edge, as a photo viewer: the picture gets all the room.
        className="inset-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-media-backdrop p-0 text-media-backdrop-foreground shadow-none sm:max-w-none"
      >
        <DialogTitle className="sr-only">{current}</DialogTitle>
        {/* At phone width the opener's actions take their own row under the author. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 pt-3 pb-2">
          <div className="min-w-0 flex-1 text-meta">
            <div className="truncate" dir="auto">
              {author}
            </div>
            <time dateTime={image.ts} className="text-time text-media-backdrop-muted">
              {threadTimeMarkerLabel(image.ts, {
                locale: i18n.locale || "en",
                today: t`Today`,
                yesterday: t`Yesterday`,
                withTime: true,
              })}
            </time>
          </div>
          {actions ? (
            <div className="order-last flex w-full items-center gap-1 sm:order-none sm:w-auto">
              {actions}
            </div>
          ) : null}
          <DialogClose
            aria-label={t`Close image preview`}
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-media-backdrop-foreground hover:bg-media-backdrop-control hover:text-media-backdrop-foreground"
              />
            }
          >
            <X />
          </DialogClose>
        </div>
        <div className="relative min-h-0 flex-1">
          <ViewerPicture
            key={`${image.messageId}:${image.artifactId}`}
            target={target}
            image={image}
            label={current}
          />
          {images.length > 1 ? (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Previous image`}
                disabled={index === 0}
                focusableWhenDisabled
                onClick={() => step(-1)}
                className={cn(roundControl, "start-4")}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t`Next image`}
                disabled={index === images.length - 1}
                focusableWhenDisabled
                onClick={() => step(1)}
                className={cn(roundControl, "end-4")}
              >
                <ChevronRight />
              </Button>
            </>
          ) : null}
        </div>
        {images.length > 1 ? (
          <div className="mx-auto flex w-fit max-w-full gap-2 overflow-x-auto px-4 pt-3 pb-4">
            {images.map((item, i) => (
              <ViewerThumb
                key={`${item.messageId}:${item.artifactId}`}
                target={target}
                image={item}
                label={label(i + 1, images.length)}
                current={i === index}
                onSelect={() => onIndexChange(i)}
              />
            ))}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
