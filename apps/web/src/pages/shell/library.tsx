import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Space } from "@tangow/contracts";
import { EntryId } from "@tangow/contracts";
import {
  isPreviewablePdf,
  libraryPreviewFamily,
  opensInReader,
  threadTimeMarkerLabel,
} from "@tangow/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Spinner,
} from "@tangow/ui-web";
import { Check, ChevronDown, Library } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArtifactFileCard, MarkdownPreviewDialog } from "../../components/ArtifactFileCard";
import { SectionIcon } from "../../components/section-icon";
import { fetchArtifactBytes } from "../../lib/artifact-open";
import type { LibraryObject, LibraryResult } from "../../lib/library";
import {
  ALL_SPACES,
  buildLibrary,
  effectiveLibraryFilter,
  readLibraryFilter,
  writeLibraryFilter,
} from "../../lib/library";
import { openPdfInTab, pdfOpening } from "../../lib/pdf-open";
import { relativeTime } from "../../lib/relative-time";
import { rpc } from "../../lib/rpc";
import { ImageViewer } from "./image-viewer";
import { threadJumpLocation } from "./layout";
import { CardPreview, targetOf } from "./library-card-preview";
import { WidgetViewer } from "./widget-block";

/** The Library rides on the history entry like Your turn, so Back leaves it. */
export function useLibraryView() {
  const location = useLocation();
  const navigate = useNavigate();
  const here = `${location.pathname}${location.search}`;
  const open = (location.state as { library?: true } | null)?.library === true;
  const show = useCallback(() => navigate(here, { state: { library: true } }), [navigate, here]);
  const hide = useCallback(() => navigate(here, { replace: true }), [navigate, here]);
  return { open, show, hide };
}

/** One call per space, in parallel; an answer that is no longer awaited is dropped. */
function useLibraryResults(spaceIds: readonly string[]) {
  const [results, setResults] = useState<Record<string, LibraryResult>>({});
  const epoch = useRef(0);
  const load = useCallback((ids: readonly string[]) => {
    const mine = epoch.current;
    setResults((current) => ({
      ...current,
      ...Object.fromEntries(ids.map((id) => [id, { status: "loading" } as const])),
    }));
    for (const id of ids) {
      const settle = (result: LibraryResult) => {
        if (epoch.current === mine) setResults((current) => ({ ...current, [id]: result }));
      };
      rpc.artifacts.list(undefined, { context: { spaceId: id } }).then(
        (artifacts) => settle({ status: "ready", artifacts }),
        () => settle({ status: "error" }),
      );
    }
  }, []);
  const key = spaceIds.join(",");
  useEffect(() => {
    epoch.current += 1;
    setResults({});
    load(spaceIds);
  }, [key, load]);
  return { results, load };
}

function LibraryCard({ object, onOpen }: { object: LibraryObject; onOpen: () => void }) {
  const { i18n } = useLingui();
  const meta =
    object.versions.length > 1
      ? plural(object.versions.length, { one: "# version", other: "# versions" })
      : (object.botName ?? relativeTime(object.createdAt, i18n.locale || "en"));
  return (
    <li className="w-library-card shrink-0 snap-start">
      <button
        type="button"
        data-testid="library-card"
        onClick={onOpen}
        className="rk-press flex w-full flex-col rounded-card text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <CardPreview object={object} />
        <span className="mt-2.5 flex min-h-15 flex-col">
          <span dir="auto" className="line-clamp-2 text-title text-pretty text-foreground">
            {object.name}
          </span>
          <span dir="auto" className="mt-px truncate text-meta text-muted-foreground">
            {meta}
          </span>
        </span>
      </button>
    </li>
  );
}

/** A pile's versions, newest first, to pick the one the viewer shows. */
function VersionPicker({
  versions,
  at,
  onPick,
  className,
}: {
  versions: LibraryObject["versions"];
  at: number;
  onPick: (index: number) => void;
  className?: string;
}) {
  const { t, i18n } = useLingui();
  const total = versions.length;
  const label = t`Version ${total - at} of ${total}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="capsuleSecondary" size="capsule" className={className} />}
      >
        {/* A phone shows the version alone, so the way back to the conversation fits beside it;
            its name keeps both, so the visible word still reaches voice control. */}
        <span className="max-sm:sr-only">{label} </span>
        <span className="sm:hidden">{t`v${total - at}`}</span>
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-(--anchor-width)">
        <DropdownMenuRadioGroup value={at} onValueChange={(index: number) => onPick(index)}>
          {versions.map((version, index) => (
            <DropdownMenuRadioItem key={version.id} value={index} closeOnClick>
              <span className="text-muted-foreground tabular-nums">{t`v${total - index}`}</span>
              <span className="whitespace-nowrap">
                {threadTimeMarkerLabel(version.createdAt, {
                  locale: i18n.locale || "en",
                  today: t`Today`,
                  yesterday: t`Yesterday`,
                  withTime: true,
                })}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * An object opened in the viewer of its family, with the way back to its conversation; a pile
 * opens on its newest version, and any other can be picked.
 */
function LibraryViewer({
  object: pile,
  onClose,
  onShow,
}: {
  object: LibraryObject;
  onClose: () => void;
  onShow: (object: LibraryObject) => void;
}) {
  const { t } = useLingui();
  const [at, setAt] = useState(0);
  const version = pile.versions[at] ?? pile.versions[0]!;
  const object: LibraryObject = { ...pile, ...version };
  const target = targetOf(object);
  const family = libraryPreviewFamily(object);
  const sheet = useRef<HTMLDivElement>(null);
  // Over a picture the actions take the media backdrop's controls, in both themes.
  const show = (className?: string) => (
    <>
      {pile.versions.length > 1 ? (
        <VersionPicker versions={pile.versions} at={at} onPick={setAt} className={className} />
      ) : null}
      <Button
        variant="capsuleSecondary"
        size="capsule"
        className={className}
        onClick={() => onShow(object)}
      >
        {t`View in conversation`}
      </Button>
    </>
  );
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  if (family === "photo") {
    const sender = object.botName ?? t`Bot`;
    return (
      <ImageViewer
        open
        onOpenChange={onOpenChange}
        target={target}
        images={[
          {
            messageId: EntryId.parse(object.messageId),
            artifactId: object.id,
            mimeType: object.mimeType,
            name: object.name,
            ts: object.createdAt,
          },
        ]}
        index={0}
        onIndexChange={() => undefined}
        author={sender}
        label={() => t`Image, from ${sender}`}
        actions={show(
          "bg-media-backdrop-control text-media-backdrop-foreground hover:bg-media-backdrop-control/80 hover:text-media-backdrop-foreground",
        )}
      />
    );
  }
  if (family === "widget") {
    return (
      <WidgetViewer
        target={target}
        artifactId={object.id}
        title={object.name}
        onClose={onClose}
        actions={show()}
      />
    );
  }
  const file = {
    target,
    artifactId: object.id,
    name: object.name,
    mimeType: object.mimeType,
    size: object.size,
  };
  // The card decided it reads as Markdown or a CSV table; the viewer follows the same rule.
  // Only the desktop app reads a PDF in a dialog; a browser opens it in its own tab.
  if (opensInReader(object, pdfOpening() === "dialog")) {
    return <MarkdownPreviewDialog {...file} open onOpenChange={onOpenChange} actions={show()} />;
  }
  // Any other file has no viewer here: the sheet shows the conversation's own card, which
  // downloads it. Focus rests on the sheet, so no control wears a focus ring until Tab.
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} initialFocus={sheet} ref={sheet} className="gap-4">
        <DialogTitle className="sr-only">{object.name}</DialogTitle>
        <ArtifactFileCard key={object.id} {...file} />
        {/* Escape or a press outside closes it; the way back to the conversation comes last, and
            on a phone it fills the row beside the version picker. */}
        <div className="flex flex-wrap items-center gap-2 max-sm:gap-3.5 max-sm:[&>:last-child]:grow sm:[&>:last-child]:ms-auto">
          {show()}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Everything the bots handed over, shelved by section, across spaces. The column steps aside and
 * the rail stays; each space's call and every read of an object carry that space.
 */
export function LibraryPage({
  spaces,
  userId,
  openSpaceChat,
}: {
  spaces: readonly Space[];
  userId: string | undefined;
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  const { t } = useLingui();
  const [opened, setOpened] = useState<LibraryObject | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const filter = effectiveLibraryFilter(picked ?? readLibraryFilter(userId), spaces);
  const shownIds = spaces
    .filter((space) => filter === ALL_SPACES || space.id === filter)
    .map((space) => space.id);
  const { results, load } = useLibraryResults(shownIds);
  const library = buildLibrary(spaces, filter, results);
  const showNames = filter === ALL_SPACES && spaces.length > 1;
  const filterName =
    filter === ALL_SPACES ? t`All spaces` : spaces.find((s) => s.id === filter)?.name;
  const pick = (next: string) => {
    setPicked(next);
    writeLibraryFilter(userId, next);
  };
  // Spaces answer one by one: the page shows what has come, and speaks only once all have.
  const states = library.map((entry) => entry.state);
  const loading = states.every((state) => state === "loading");
  const allFailed = states.length > 0 && states.every((state) => state === "error");
  const empty =
    states.length > 0 &&
    states.every((state) => state === "ready") &&
    library.every((entry) => entry.shelves.length === 0);

  // A browser reads a lone PDF in a new tab, so no sheet opens; a pile keeps the sheet for its
  // other versions and the way back, and the file sheet also catches a tab that fails.
  function open(pile: LibraryObject) {
    const object: LibraryObject = { ...pile, ...pile.versions[0] };
    if (pile.versions.length > 1 || !isPreviewablePdf(object) || pdfOpening() !== "tab") {
      return setOpened(pile);
    }
    const target = targetOf(object);
    void openPdfInTab(object.name, () => fetchArtifactBytes(target, object.id))
      .then((opened) => opened || setOpened(pile))
      .catch(() => setOpened(pile));
  }

  function viewInConversation(object: LibraryObject) {
    const { pathname, search } = threadJumpLocation({
      botId: object.botId,
      groupId: object.groupId,
      messageId: object.messageId,
    });
    setOpened(null);
    openSpaceChat(object.spaceId, `${pathname}${search ?? ""}`);
  }

  return (
    <section
      id="library"
      data-testid="library"
      aria-labelledby="library-title"
      className="rk-voice-room rk-scroll relative min-h-0 min-w-0 flex-1 overflow-y-auto"
    >
      <div aria-hidden="true" className="app-drag absolute inset-x-0 top-0 h-header" />
      <div className="w-full px-4 pt-16 pb-28 md:px-8 md:pt-12 md:pb-16">
        <div aria-hidden="true" className="rk-voice-row" />
        <h1 className="flex flex-wrap items-baseline gap-x-3 text-large-title text-foreground">
          <span id="library-title">
            <Trans>Library</Trans>
          </span>
          {spaces.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="tertiary" size="capsule" data-testid="library-filter" />}
              >
                <span dir="auto">{filterName}</span>
                <ChevronDown aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-auto">
                {[{ id: ALL_SPACES, name: t`All spaces` }, ...spaces].map((choice) => (
                  <DropdownMenuItem key={choice.id} onClick={() => pick(choice.id)}>
                    <span dir="auto">{choice.name}</span>
                    {choice.id === filter ? <Check className="ms-auto" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </h1>
        {loading ? <Spinner className="mx-auto mt-16 text-muted-foreground" /> : null}
        {allFailed ? (
          <div
            role="alert"
            className="flex items-center gap-3 pt-6 text-body text-muted-foreground"
          >
            <Trans>Could not load the Library.</Trans>
            <Button variant="capsuleSecondary" size="capsule" onClick={() => load(shownIds)}>
              {t`Retry`}
            </Button>
          </div>
        ) : null}
        {empty ? (
          <div className="flex animate-arrive flex-col items-center gap-3.5 pt-18 text-center">
            <span className="grid size-16 place-items-center rounded-full bg-muted text-muted-foreground">
              <Library className="size-7" aria-hidden />
            </span>
            <p className="max-w-65 text-body text-balance text-muted-foreground">
              <Trans>What your bots make shows up here.</Trans>
            </p>
          </div>
        ) : null}
        {allFailed
          ? null
          : library.map(({ space, state, shelves }) => (
              <div key={space.id} data-testid="library-space" className="pt-8">
                {showNames && shelves.length > 0 ? (
                  <p dir="auto" className="pb-2 text-meta text-muted-foreground">
                    {space.name}
                  </p>
                ) : null}
                {state === "error" ? (
                  <div
                    role="alert"
                    className="flex items-center gap-3 text-body text-muted-foreground"
                  >
                    {t`Could not load ${space.name}.`}
                    <Button
                      variant="capsuleSecondary"
                      size="capsule"
                      onClick={() => load([space.id])}
                    >
                      {t`Retry`}
                    </Button>
                  </div>
                ) : null}
                {shelves.map((shelf) => {
                  const icon = space.botSections.find(
                    (section) => `section:${section.id}` === shelf.key,
                  )?.icon;
                  return (
                    <div key={shelf.key} className="pb-6">
                      {shelf.titled ? (
                        <h2 className="flex items-center gap-2 pb-3 text-shelf-title text-foreground">
                          {icon ? (
                            <SectionIcon id={icon} className="size-library-shelf-icon" />
                          ) : null}
                          <span dir="auto" className="min-w-0 truncate">
                            {shelf.key === "unassigned"
                              ? t`Other`
                              : shelf.key === "bots"
                                ? t`Bots`
                                : shelf.title}
                          </span>
                          <span className="text-body font-normal text-muted-foreground tabular-nums">
                            {shelf.bots.length}
                          </span>
                        </h2>
                      ) : null}
                      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3.5 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] md:-mx-8 md:scroll-px-8 md:px-8 [&::-webkit-scrollbar]:hidden">
                        {shelf.bots.map((object) => (
                          <LibraryCard
                            key={object.id}
                            object={object}
                            onOpen={() => open(object)}
                          />
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ))}
      </div>
      {opened ? (
        <LibraryViewer
          object={opened}
          onClose={() => setOpened(null)}
          onShow={viewInConversation}
        />
      ) : null}
    </section>
  );
}
