import type { AvatarCharacterId } from "./avatar-characters.js";

/**
 * The first-bot picker's strip: the order of the bots,
 * the first one chosen by default, and the line that follows "Meet {name}." The
 * names come from the catalogue.
 */
export const ONBOARDING_BOTS = [
  { id: "atlas", line: "Black belt in to-do lists." },
  { id: "ivy", line: "Ties up loose ends." },
  { id: "scout", line: "Never cuts corners." },
  { id: "viking", line: "Valhalla can wait." },
  { id: "sorciere", line: "Finds a way around anything." },
  { id: "toutankit", line: "Patient since 1300 BC." },
  { id: "docteur-disquette", line: "Never forgets a thing." },
  { id: "monstre", line: "A bit wired. Always on." },
  { id: "mariachi", line: "Comes in peace. And in tune." },
  { id: "roi", line: "Builds big. Rules gently." },
  { id: "saint-demon", line: "Plays nice. Mostly." },
] as const satisfies readonly { id: AvatarCharacterId; line: string }[];

/** The primary bot Tangow creates at sign-up (and the one an earlier onboarding left): the picker dresses only this one. */
export const PRIMARY_BOT_SPAWN_KEY = "onboarding:first";
