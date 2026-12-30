import type { HomeWidgetLibrary, LibraryArtifact } from "@tangow/contracts";
import { groupLibraryShelves, libraryPreviewFamily, opensInReader } from "@tangow/core";
import type { MobileSpace } from "./api";
import type { MobileArtifactTarget } from "./artifact-open";
import type { HomeCard } from "./home-widgets";
import { t } from "./i18n";
import { opensPdfInApp } from "./pdf-preview";

/** The filter's value for every space at once; any other value is a space id. */
export const ALL_SPACES = "all";

/** An object of the Library and the space it was read from: the server's entry names none. */
export type LibraryEntry = LibraryArtifact & { spaceId: string };

/** What one space's `artifacts.list` came back with. A space with no load yet is still loading. */
export type SpaceLoad = { status: "ok"; entries: LibraryEntry[] } | { status: "error" };
export type LibraryLoads = Readonly<Record<string, SpaceLoad>>;

type LibrarySpace = Pick<MobileSpace, "id" | "name" | "bots" | "groups" | "botSections">;

/** The saved filter if it still names a space, else every space. */
export function resolveLibraryFilter(saved: string | null, spaceIds: readonly string[]): string {
  return saved && spaceIds.includes(saved) ? saved : ALL_SPACES;
}

/** One row of the Library list. */
export type LibraryItem =
  | { type: "space"; key: string; name: string }
  | {
      type: "title";
      key: string;
      title: string;
      count: number;
      icon: string | null;
      primary?: HomeWidgetLibrary["primaryBot"];
    }
  | { type: "ideas"; key: string; primary: NonNullable<HomeWidgetLibrary["primaryBot"]> }
  | { type: "shelf"; key: string; entries: (LibraryEntry | HomeCard)[] }
  | { type: "retry"; key: string; spaceId: string; name: string };

/** What the screen shows: loads in flight, all failed, nothing yet, or the list. */
export type LibraryView =
  | { status: "loading" }
  | { status: "error" }
  | { status: "empty" }
  | { status: "ready"; items: LibraryItem[] };

/**
 * The list for a filter, from the loads that have come back. Only the spaces the filter names are
 * read, so a response for another one, arriving late, is never shown. A space that failed leaves
 * the others on screen with a row to retry it. `titles` name the shelf of channels outside a
 * section and the shelf of what bots handed over in their own conversations.
 */
export function libraryView(
  filter: string,
  spaces: readonly LibrarySpace[],
  loads: LibraryLoads,
  titles: { other: string; bots: string },
  library?: HomeWidgetLibrary | null,
): LibraryView {
  const shown = spaces.filter((space) => filter === ALL_SPACES || space.id === filter);
  const named = shown.length > 1;
  // A space not in `spaces.list` answers with the default space's objects: the first read wins.
  const seen = new Set<string>();
  const items: LibraryItem[] = [];
  // The server already orders shown widgets first and assigns the default to the primary space.
  const available =
    library?.widgets.filter((card) => !card.isDefault || card.html !== null || card.shown) ?? [];
  const cards = available.filter((card) => filter === ALL_SPACES || card.spaceId === filter);
  // Ideas belong to a first-time user, never to a space filter that hid real cards.
  if (
    library?.primaryBot &&
    library.widgets.some((widget) => widget.isDefault) &&
    (cards.length > 0 || available.length === 0)
  ) {
    items.push(
      {
        type: "title",
        key: "widgets:title",
        title: t("iOS widgets"),
        icon: null,
        count: cards.length,
        primary: library.primaryBot,
      },
      cards.length
        ? { type: "shelf", key: "widgets", entries: cards }
        : { type: "ideas", key: "widgets:ideas", primary: library.primaryBot },
    );
  }
  let loading = false;
  let failed = 0;
  for (const space of shown) {
    const load = loads[space.id];
    if (!load) {
      loading = true;
      continue;
    }
    if (load.status === "error") {
      failed += 1;
      items.push({ type: "retry", key: `retry:${space.id}`, spaceId: space.id, name: space.name });
      continue;
    }
    const entries = load.entries.filter((entry) => !seen.has(entry.id));
    for (const entry of entries) seen.add(entry.id);
    const shelves = groupLibraryShelves(entries, space);
    if (named && shelves.length > 0) {
      items.push({ type: "space", key: `space:${space.id}`, name: space.name });
    }
    for (const shelf of shelves) {
      const title =
        shelf.key === "unassigned"
          ? titles.other
          : shelf.key === "bots"
            ? titles.bots
            : shelf.title;
      if (shelf.titled && title) {
        const icon = space.botSections.find((s) => `section:${s.id}` === shelf.key)?.icon ?? null;
        items.push({
          type: "title",
          key: `title:${space.id}:${shelf.key}`,
          title,
          count: shelf.bots.length,
          icon,
        });
      }
      items.push({ type: "shelf", key: `shelf:${space.id}:${shelf.key}`, entries: shelf.bots });
    }
  }
  if (items.some((item) => item.type === "shelf" || item.type === "ideas"))
    return { status: "ready", items };
  if (loading) return { status: "loading" };
  if (failed > 0 && failed === shown.length) return { status: "error" };
  return failed > 0 ? { status: "ready", items } : { status: "empty" };
}

/** How an object opens: a widget runs, an image pages, Markdown and CSV read (a CSV as a table), a PDF previews, anything else is a file. */
export type LibraryViewer = "widget" | "image" | "markdown" | "pdf" | "file";

export function libraryViewer(
  entry: Pick<LibraryEntry, "isWidget" | "mimeType" | "name">,
): LibraryViewer {
  const family = libraryPreviewFamily(entry);
  if (family === "widget") return "widget";
  if (family === "photo") return "image";
  if (opensPdfInApp(entry)) return "pdf";
  return opensInReader(entry, false) ? "markdown" : "file";
}

/** The card's one line under its name: its versions, else its bot, else its date. */
export function libraryCardMeta(
  entry: Pick<LibraryEntry, "versions" | "botName" | "createdAt">,
  text: { versions: (count: number) => string; date: (iso: string) => string },
): string {
  if (entry.versions.length > 1) return text.versions(entry.versions.length);
  return entry.botName || text.date(entry.createdAt);
}

/** Where the object is read from: its channel, else its bot's thread, in its own space. */
export function libraryTarget(
  entry: Pick<LibraryEntry, "botId" | "groupId" | "spaceId">,
): MobileArtifactTarget | null {
  if (entry.groupId) return { groupId: entry.groupId, spaceId: entry.spaceId };
  return entry.botId ? { botId: entry.botId, spaceId: entry.spaceId } : null;
}

/** The pile with one of its versions in place of the newest: what a viewer opens. */
export function libraryVersion(entry: LibraryEntry, versionId: string): LibraryEntry {
  const version = entry.versions.find((candidate) => candidate.id === versionId);
  return version ? { ...entry, ...version } : entry;
}
