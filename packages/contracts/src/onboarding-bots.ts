import type { AvatarCharacterId } from "./avatar-characters.js";

/**
 * The first-bot picker's strip: the order of the bots,
 * the first one chosen by default, and the line that follows "Meet {name}." The
 * names come from the catalogue.
 */
export const ONBOARDING_BOTS = [
  { id: "atlas", line: /*i18n*/ "Black belt in to-do lists." },
  { id: "ivy", line: /*i18n*/ "Ties up loose ends." },
  { id: "scout", line: /*i18n*/ "Never cuts corners." },
  { id: "viking", line: /*i18n*/ "Valhalla can wait." },
  { id: "sorciere", line: /*i18n*/ "Finds a way around anything." },
  { id: "toutankit", line: /*i18n*/ "Patient since 1300 BC." },
  { id: "docteur-disquette", line: /*i18n*/ "Never forgets a thing." },
  { id: "monstre", line: /*i18n*/ "A bit wired. Always on." },
  { id: "mariachi", line: /*i18n*/ "Comes in peace. And in tune." },
  { id: "roi", line: /*i18n*/ "Builds big. Rules gently." },
  { id: "saint-demon", line: /*i18n*/ "Plays nice. Mostly." },
] as const satisfies readonly { id: AvatarCharacterId; line: string }[];

export type OnboardingBotId = (typeof ONBOARDING_BOTS)[number]["id"];

/** The primary bot Tangow creates at sign-up (and the one an earlier onboarding left): the picker dresses only this one. */
export const PRIMARY_BOT_SPAWN_KEY = "onboarding:first";
