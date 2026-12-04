import type { AvatarCharacterId } from "@tangow/contracts";
import type { ImageSourcePropType } from "react-native";

/** The empty clay plate: the family's cut-outs lie on it exactly as the bot sat on the plate's last frame. */
export const emptyPlate: ImageSourcePropType = require("@tangow/avatars/onboarding/plateau-vide-1600.webp");

/** A bot's 128 px strip avatar, and its cut-out layer with its contact shadow, framed like the plate. */
export const family: Record<
  AvatarCharacterId,
  { mini: ImageSourcePropType; layer: ImageSourcePropType }
> = {
  atlas: {
    mini: require("@tangow/avatars/onboarding/famille/atlas-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/atlas-1600.webp"),
  },
  ivy: {
    mini: require("@tangow/avatars/onboarding/famille/ivy-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/ivy-1600.webp"),
  },
  scout: {
    mini: require("@tangow/avatars/onboarding/famille/scout-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/scout-1600.webp"),
  },
  viking: {
    mini: require("@tangow/avatars/onboarding/famille/viking-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/viking-1600.webp"),
  },
  sorciere: {
    mini: require("@tangow/avatars/onboarding/famille/sorciere-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/sorciere-1600.webp"),
  },
  toutankit: {
    mini: require("@tangow/avatars/onboarding/famille/toutankit-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/toutankit-1600.webp"),
  },
  "docteur-disquette": {
    mini: require("@tangow/avatars/onboarding/famille/docteur-disquette-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/docteur-disquette-1600.webp"),
  },
  monstre: {
    mini: require("@tangow/avatars/onboarding/famille/monstre-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/monstre-1600.webp"),
  },
  mariachi: {
    mini: require("@tangow/avatars/onboarding/famille/mariachi-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/mariachi-1600.webp"),
  },
  roi: {
    mini: require("@tangow/avatars/onboarding/famille/roi-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/roi-1600.webp"),
  },
  "saint-demon": {
    mini: require("@tangow/avatars/onboarding/famille/saint-demon-mini.webp"),
    layer: require("@tangow/avatars/onboarding/famille/saint-demon-1600.webp"),
  },
};
