import * as z from "zod";

/** In display order: the grid order and the order defaults are taken in. */
export const SECTION_ICONS = [
  { id: "briefcase" },
  { id: "house" },
  { id: "beanies" },
  { id: "safe" },
  { id: "suitcase" },
  { id: "book" },
  { id: "bulb" },
  { id: "clay" },
] as const;

export type SectionIconId = (typeof SECTION_ICONS)[number]["id"];

export const SECTION_ICON_IDS = SECTION_ICONS.map((icon) => icon.id) as [
  SectionIconId,
  ...SectionIconId[],
];

/** The Bots section's own object. Not in the catalog: no section can choose it. */
export const BOTS_SECTION_ICON = "talkie";

/** Strict, for writes. Reads stay `z.string()` so an app older than the server still parses. */
export const SectionIconIdSchema = z.enum(SECTION_ICON_IDS);

/** The first icon, in catalog order, among those the person's sections in this space use least. */
export function pickSectionIcon(usedIds: readonly string[]): SectionIconId {
  const uses = (id: string) => usedIds.filter((used) => used === id).length;
  const fewest = Math.min(...SECTION_ICON_IDS.map(uses));
  return SECTION_ICON_IDS.find((id) => uses(id) === fewest) ?? SECTION_ICON_IDS[0];
}

/** A known id, or the first icon for an id this app does not know (a newer server) or a missing one (an older server). */
export function sectionIconOrDefault(id: string | undefined): SectionIconId {
  return SECTION_ICON_IDS.find((known) => known === id) ?? SECTION_ICON_IDS[0];
}
