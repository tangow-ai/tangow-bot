import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Space } from "@tangow/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Spinner,
} from "@tangow/ui-web";
import { Check, ChevronDown, FileText, Library } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SectionIcon } from "../../components/section-icon";
import type { LibraryObject, LibraryResult } from "../../lib/library";
import {
  ALL_SPACES,
  buildLibrary,
  effectiveLibraryFilter,
  readLibraryFilter,
  writeLibraryFilter,
} from "../../lib/library";
import { relativeTime } from "../../lib/relative-time";
import { rpc } from "../../lib/rpc";
import { threadJumpLocation } from "./layout";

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
    object.versions > 1
      ? plural(object.versions, { one: "# version", other: "# versions" })
      : (object.botName ?? relativeTime(object.createdAt, i18n.locale || "en"));
  return (
    <li className="w-library-card shrink-0 snap-start">
      <button
        type="button"
        data-testid="library-card"
        onClick={onOpen}
        className="flex w-full flex-col rounded-card text-start transition-transform outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.97] motion-reduce:transition-none"
      >
        <span className="grid h-library-preview w-library-card place-items-center rounded-card bg-well text-muted-foreground">
          <FileText className="size-6" aria-hidden />
        </span>
        <span
          dir="auto"
          className="mt-2.5 line-clamp-2 min-h-10 text-title text-pretty text-foreground"
        >
          {object.name}
        </span>
        <span dir="auto" className="truncate text-meta text-muted-foreground">
          {meta}
        </span>
      </button>
    </li>
  );
}

/**
 * Everything the bots handed over, shelved by section, across spaces. The column steps aside and
 * the rail stays; a card leads to the message that carried it.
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

  function viewInConversation(object: LibraryObject) {
    const { pathname, search } = threadJumpLocation({
      botId: object.botId,
      groupId: object.groupId,
      messageId: object.messageId,
    });
    openSpaceChat(object.spaceId, `${pathname}${search ?? ""}`);
  }

  return (
    <section
      id="library"
      data-testid="library"
      aria-labelledby="library-title"
      className="rk-scroll relative min-h-0 min-w-0 flex-1 overflow-y-auto"
    >
      <div aria-hidden="true" className="app-drag absolute inset-x-0 top-0 h-header" />
      <div className="w-full px-4 pt-16 pb-28 md:px-8 md:pt-12 md:pb-16">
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
                      <h2 className="flex items-center gap-2 pb-3 text-shelf-title text-foreground">
                        {icon ? (
                          <SectionIcon id={icon} className="size-library-shelf-icon" />
                        ) : null}
                        <span dir="auto" className="min-w-0 flex-1 truncate">
                          {shelf.key === "unassigned" ? t`Other` : shelf.title}
                        </span>
                        <span className="text-body font-normal text-muted-foreground tabular-nums">
                          {shelf.bots.length}
                        </span>
                      </h2>
                      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3.5 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] md:-mx-8 md:scroll-px-8 md:px-8 [&::-webkit-scrollbar]:hidden">
                        {shelf.bots.map((object) => (
                          <LibraryCard
                            key={object.id}
                            object={object}
                            onOpen={() => viewInConversation(object)}
                          />
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ))}
      </div>
    </section>
  );
}
