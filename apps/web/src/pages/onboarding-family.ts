import atlas800 from "@tangow/avatars/onboarding/famille/atlas-800.webp";
import atlas1600 from "@tangow/avatars/onboarding/famille/atlas-1600.webp";
import atlasMini from "@tangow/avatars/onboarding/famille/atlas-mini.webp";
import docteurDisquette800 from "@tangow/avatars/onboarding/famille/docteur-disquette-800.webp";
import docteurDisquette1600 from "@tangow/avatars/onboarding/famille/docteur-disquette-1600.webp";
import docteurDisquetteMini from "@tangow/avatars/onboarding/famille/docteur-disquette-mini.webp";
import ivy800 from "@tangow/avatars/onboarding/famille/ivy-800.webp";
import ivy1600 from "@tangow/avatars/onboarding/famille/ivy-1600.webp";
import ivyMini from "@tangow/avatars/onboarding/famille/ivy-mini.webp";
import mariachi800 from "@tangow/avatars/onboarding/famille/mariachi-800.webp";
import mariachi1600 from "@tangow/avatars/onboarding/famille/mariachi-1600.webp";
import mariachiMini from "@tangow/avatars/onboarding/famille/mariachi-mini.webp";
import monstre800 from "@tangow/avatars/onboarding/famille/monstre-800.webp";
import monstre1600 from "@tangow/avatars/onboarding/famille/monstre-1600.webp";
import monstreMini from "@tangow/avatars/onboarding/famille/monstre-mini.webp";
import roi800 from "@tangow/avatars/onboarding/famille/roi-800.webp";
import roi1600 from "@tangow/avatars/onboarding/famille/roi-1600.webp";
import roiMini from "@tangow/avatars/onboarding/famille/roi-mini.webp";
import saintDemon800 from "@tangow/avatars/onboarding/famille/saint-demon-800.webp";
import saintDemon1600 from "@tangow/avatars/onboarding/famille/saint-demon-1600.webp";
import saintDemonMini from "@tangow/avatars/onboarding/famille/saint-demon-mini.webp";
import scout800 from "@tangow/avatars/onboarding/famille/scout-800.webp";
import scout1600 from "@tangow/avatars/onboarding/famille/scout-1600.webp";
import scoutMini from "@tangow/avatars/onboarding/famille/scout-mini.webp";
import sorciere800 from "@tangow/avatars/onboarding/famille/sorciere-800.webp";
import sorciere1600 from "@tangow/avatars/onboarding/famille/sorciere-1600.webp";
import sorciereMini from "@tangow/avatars/onboarding/famille/sorciere-mini.webp";
import toutankit800 from "@tangow/avatars/onboarding/famille/toutankit-800.webp";
import toutankit1600 from "@tangow/avatars/onboarding/famille/toutankit-1600.webp";
import toutankitMini from "@tangow/avatars/onboarding/famille/toutankit-mini.webp";
import viking800 from "@tangow/avatars/onboarding/famille/viking-800.webp";
import viking1600 from "@tangow/avatars/onboarding/famille/viking-1600.webp";
import vikingMini from "@tangow/avatars/onboarding/famille/viking-mini.webp";
import emptyPlate800 from "@tangow/avatars/onboarding/plateau-vide-800.webp";
import emptyPlate1600 from "@tangow/avatars/onboarding/plateau-vide-1600.webp";

import type { AvatarCharacterId } from "@tangow/contracts";
import type { Picture } from "./onboarding-screen";

/** The empty clay plate: the family's cut-outs lie on it exactly as the bot sat on the plate's last frame. */
export const emptyPlate: Picture = [emptyPlate800, emptyPlate1600];

const family = {
  atlas: { mini: atlasMini, layer: [atlas800, atlas1600] },
  ivy: { mini: ivyMini, layer: [ivy800, ivy1600] },
  scout: { mini: scoutMini, layer: [scout800, scout1600] },
  viking: { mini: vikingMini, layer: [viking800, viking1600] },
  sorciere: { mini: sorciereMini, layer: [sorciere800, sorciere1600] },
  toutankit: { mini: toutankitMini, layer: [toutankit800, toutankit1600] },
  "docteur-disquette": {
    mini: docteurDisquetteMini,
    layer: [docteurDisquette800, docteurDisquette1600],
  },
  monstre: { mini: monstreMini, layer: [monstre800, monstre1600] },
  mariachi: { mini: mariachiMini, layer: [mariachi800, mariachi1600] },
  roi: { mini: roiMini, layer: [roi800, roi1600] },
  "saint-demon": { mini: saintDemonMini, layer: [saintDemon800, saintDemon1600] },
} as const satisfies Record<AvatarCharacterId, { mini: string; layer: Picture }>;

/** A bot's 128 px strip avatar. */
export const familyMini = (id: AvatarCharacterId): string => family[id].mini;

/** A bot's cut-out layer, with its contact shadow, framed like the plate. */
export const familyLayer = (id: AvatarCharacterId): Picture => family[id].layer;
