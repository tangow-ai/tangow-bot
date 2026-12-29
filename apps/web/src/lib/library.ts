import type { LibraryArtifact, Space } from "@tangow/contracts";
import type { BotListSection } from "@tangow/core";
import { groupLibraryShelves } from "@tangow/core";

export const ALL_SPACES = "all";

const FILTER_PREFIX = "tangow:library-space:";

/** The remembered space filter, whether or not that space still exists. */
export function readLibraryFilter(userId: string | null | undefined): string {
  try {
    return (userId && window.localStorage.getItem(`${FILTER_PREFIX}${userId}`)) || ALL_SPACES;
  } catch {
    return ALL_SPACES;
  }
}

/** What to show for a remembered filter: a space that is gone, or not loaded yet, shows every space. */
export function effectiveLibraryFilter(saved: string, spaces: readonly { id: string }[]): string {
  return spaces.some((space) => space.id === saved) ? saved : ALL_SPACES;
}

export function writeLibraryFilter(userId: string | null | undefined, filter: string): void {
  try {
    if (userId) window.localStorage.setItem(`${FILTER_PREFIX}${userId}`, filter);
  } catch {
    // The choice still holds for this session.
  }
}

/** A listed object and the space it was listed in, which every read of it carries. */
export type LibraryObject = LibraryArtifact & { spaceId: string };

export type LibraryResult =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; artifacts: LibraryArtifact[] };

export type LibrarySpace = {
  space: Space;
  state: LibraryResult["status"];
  shelves: BotListSection<LibraryObject>[];
};

/**
 * What the page shows: the shown spaces in the roster's order, each with its shelves. An object
 * a space listed twice, which a stale space header can cause, shows once, under the first.
 */
export function buildLibrary(
  spaces: readonly Space[],
  filter: string,
  results: Readonly<Record<string, LibraryResult>>,
): LibrarySpace[] {
  const seen = new Set<string>();
  return spaces
    .filter((space) => filter === ALL_SPACES || space.id === filter)
    .map((space) => {
      const result = results[space.id] ?? { status: "loading" as const };
      if (result.status !== "ready") return { space, state: result.status, shelves: [] };
      const fresh = result.artifacts
        .filter((artifact) => !seen.has(artifact.id))
        .map((artifact) => ({ ...artifact, spaceId: space.id }));
      for (const { id } of fresh) seen.add(id);
      return { space, state: "ready", shelves: groupLibraryShelves(fresh, space) };
    });
}
