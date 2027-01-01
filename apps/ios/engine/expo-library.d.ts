declare module "expo-library" {
  type Entry = import("@tangow/contracts").LibraryArtifact & { spaceId: string };
  export function libraryView(
    filter: string,
    spaces: { id: string }[],
    loads: Record<string, { status: "ok"; entries: Entry[] } | { status: "error" }>,
    titles: { other: string; bots: string },
  ): {
    status: string;
    items?: { entries?: Entry[] }[];
  };
}
