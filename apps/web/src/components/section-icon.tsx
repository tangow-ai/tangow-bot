import { useLingui } from "@lingui/react/macro";
import beanies from "@tangow/avatars/sections/beanies.webp";
import book from "@tangow/avatars/sections/book.webp";
import briefcase from "@tangow/avatars/sections/briefcase.webp";
import bulb from "@tangow/avatars/sections/bulb.webp";
import clay from "@tangow/avatars/sections/clay.webp";
import house from "@tangow/avatars/sections/house.webp";
import safe from "@tangow/avatars/sections/safe.webp";
import suitcase from "@tangow/avatars/sections/suitcase.webp";
import talkie from "@tangow/avatars/sections/talkie.webp";
import type { SectionIconId } from "@tangow/contracts";
import { BOTS_SECTION_ICON, sectionIconOrDefault } from "@tangow/contracts";
import { cn } from "@tangow/ui-web";

const SOURCES: Record<SectionIconId, string> = {
  briefcase,
  house,
  beanies,
  safe,
  suitcase,
  book,
  bulb,
  clay,
};

/** A section's clay object. Decorative: the section's name is the accessible name. */
export function SectionIcon({ id, className }: { id: string | undefined; className?: string }) {
  return (
    <img
      src={id === BOTS_SECTION_ICON ? talkie : SOURCES[sectionIconOrDefault(id)]}
      alt=""
      draggable={false}
      className={cn("size-section-icon shrink-0", className)}
    />
  );
}

/** The localised name of each object, for the grid where one is chosen. */
export function useSectionIconName(): (id: SectionIconId) => string {
  const { t } = useLingui();
  return (id) => {
    switch (id) {
      case "briefcase":
        return t`Briefcase`;
      case "house":
        return t`House`;
      case "beanies":
        return t`Beanies`;
      case "safe":
        return t`Safe`;
      case "suitcase":
        return t`Suitcase`;
      case "book":
        return t`Book`;
      case "bulb":
        return t`Light bulb`;
      case "clay":
        return t`Clay`;
    }
  };
}
