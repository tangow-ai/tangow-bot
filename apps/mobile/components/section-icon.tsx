import type { SectionIconId } from "@tangow/contracts";
import { BOTS_SECTION_ICON, sectionIconOrDefault } from "@tangow/contracts";
import type { ImageSourcePropType } from "react-native";
import { Image } from "react-native";

const IMAGES: Record<SectionIconId, ImageSourcePropType> = {
  briefcase: require("@tangow/avatars/sections/briefcase.webp"),
  house: require("@tangow/avatars/sections/house.webp"),
  beanies: require("@tangow/avatars/sections/beanies.webp"),
  safe: require("@tangow/avatars/sections/safe.webp"),
  suitcase: require("@tangow/avatars/sections/suitcase.webp"),
  book: require("@tangow/avatars/sections/book.webp"),
  bulb: require("@tangow/avatars/sections/bulb.webp"),
  clay: require("@tangow/avatars/sections/clay.webp"),
};
const BOTS_IMAGE: ImageSourcePropType = require("@tangow/avatars/sections/talkie.webp");

/** A section's clay object. Decorative: the section's name is always beside it. */
export function SectionIcon({ id, size }: { id: string | undefined; size: number }) {
  return (
    <Image
      accessible={false}
      source={id === BOTS_SECTION_ICON ? BOTS_IMAGE : IMAGES[sectionIconOrDefault(id)]}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  );
}
