import * as z from "zod";

type AvatarCharacterShape = "ball" | "capsule" | "block";

/** A crop of the character image, in the 1024 pixel square the images are exported in. */
export type AvatarCrop = { x: number; y: number; side: number };

type AvatarCharacterData = {
  id: string;
  name: string;
  shape: AvatarCharacterShape;
  crops: { full: AvatarCrop; portrait: AvatarCrop; close: AvatarCrop };
};

/** In display order. The first entry is the neutral character. */
export const AVATAR_CHARACTERS = [
  {
    id: "scout",
    name: "Helmut",
    shape: "ball",
    crops: {
      full: { x: 37.0, y: -6.5, side: 944.0 },
      portrait: { x: 87.1, y: 107.0, side: 842.7 },
      close: { x: 131.7, y: 202.5, side: 752.3 },
    },
  },
  {
    id: "atlas",
    name: "Dan",
    shape: "capsule",
    crops: {
      full: { x: 87.7, y: 63.1, side: 868.6 },
      portrait: { x: 166.7, y: 134.2, side: 710.7 },
      close: { x: 231.3, y: 192.4, side: 581.4 },
    },
  },
  {
    id: "ivy",
    name: "Windsor",
    shape: "block",
    crops: {
      full: { x: 95.8, y: 56.7, side: 847.3 },
      portrait: { x: 221.2, y: 187.7, side: 556.1 },
      close: { x: 251.5, y: 233.3, side: 455.0 },
    },
  },
  {
    id: "saint-demon",
    name: "Lucifair",
    shape: "ball",
    crops: {
      full: { x: 44.1, y: 6.7, side: 929.9 },
      portrait: { x: 93.1, y: 118.5, side: 830.1 },
      close: { x: 136.7, y: 212.6, side: 741.0 },
    },
  },
  {
    id: "sorciere",
    name: "Witchway",
    shape: "ball",
    crops: {
      full: { x: 97.8, y: 115.0, side: 822.5 },
      portrait: { x: 141.0, y: 213.9, side: 734.2 },
      close: { x: 179.5, y: 297.1, side: 655.4 },
    },
  },
  {
    id: "roi",
    name: "Dunecan",
    shape: "ball",
    crops: {
      full: { x: 44.1, y: 6.7, side: 929.9 },
      portrait: { x: 93.1, y: 118.5, side: 830.1 },
      close: { x: 136.7, y: 212.6, side: 741.0 },
    },
  },
  {
    id: "mariachi",
    name: "Ufolito",
    shape: "capsule",
    crops: {
      full: { x: 100.4, y: 93.1, side: 835.3 },
      portrait: { x: 173.3, y: 161.5, side: 683.4 },
      close: { x: 232.4, y: 217.4, side: 559.1 },
    },
  },
  {
    id: "viking",
    name: "Ragnarrot",
    shape: "capsule",
    crops: {
      full: { x: 133.7, y: 158.4, side: 772.5 },
      portrait: { x: 201.3, y: 221.6, side: 632.1 },
      close: { x: 256.0, y: 273.3, side: 517.1 },
    },
  },
  {
    id: "monstre",
    name: "Frankenbot",
    shape: "block",
    crops: {
      full: { x: 102.1, y: 57.3, side: 843.8 },
      portrait: { x: 228.6, y: 188.5, side: 552.3 },
      close: { x: 259.7, y: 233.7, side: 451.9 },
    },
  },
  {
    id: "toutankit",
    name: "Toutânkit",
    shape: "block",
    crops: {
      full: { x: 93.4, y: 66.2, side: 835.1 },
      portrait: { x: 166.7, y: 134.5, side: 683.2 },
      close: { x: 226.1, y: 190.5, side: 559.0 },
    },
  },
  {
    id: "docteur-disquette",
    name: "Floppy",
    shape: "block",
    crops: {
      full: { x: 151.1, y: 167.5, side: 738.8 },
      portrait: { x: 260.0, y: 282.4, side: 483.6 },
      close: { x: 285.2, y: 322.0, side: 395.6 },
    },
  },
  {
    id: "parrain",
    name: "Gelato",
    shape: "ball",
    crops: {
      full: { x: 54.0, y: 30.1, side: 910.1 },
      portrait: { x: 104.3, y: 139.6, side: 812.4 },
      close: { x: 149.4, y: 231.6, side: 725.2 },
    },
  },
  {
    id: "agent",
    name: "Smith",
    shape: "block",
    crops: {
      full: { x: 82.3, y: 43.5, side: 854.3 },
      portrait: { x: 158.4, y: 113.5, side: 699.0 },
      close: { x: 220.3, y: 170.7, side: 571.9 },
    },
  },
  {
    id: "lotus",
    name: "Lily",
    shape: "capsule",
    crops: {
      full: { x: 126.8, y: 141.0, side: 773.8 },
      portrait: { x: 196.3, y: 181.1, side: 633.1 },
      close: { x: 253.1, y: 232.9, side: 518.0 },
    },
  },
  {
    id: "genie",
    name: "Grant",
    shape: "block",
    crops: {
      full: { x: 86.1, y: 60.3, side: 843.8 },
      portrait: { x: 158.6, y: 129.3, side: 690.4 },
      close: { x: 217.2, y: 185.8, side: 564.8 },
    },
  },
  {
    id: "savant",
    name: "Doc",
    shape: "ball",
    crops: {
      full: { x: 105.4, y: 102.3, side: 825.3 },
      portrait: { x: 148.1, y: 201.6, side: 736.7 },
      close: { x: 186.2, y: 285.1, side: 657.7 },
    },
  },
  {
    id: "princesse",
    name: "Pearl",
    shape: "capsule",
    crops: {
      full: { x: 108.0, y: 93.3, side: 818.4 },
      portrait: { x: 180.9, y: 135.7, side: 669.6 },
      close: { x: 240.2, y: 190.5, side: 547.8 },
    },
  },
  {
    id: "samourai",
    name: "Kenji",
    shape: "block",
    crops: {
      full: { x: 125.1, y: 128.8, side: 773.8 },
      portrait: { x: 195.5, y: 192.1, side: 633.1 },
      close: { x: 253.0, y: 243.9, side: 518.0 },
    },
  },
  {
    id: "punk",
    name: "Stickie",
    shape: "capsule",
    crops: {
      full: { x: 148.4, y: 198.6, side: 743.1 },
      portrait: { x: 196.8, y: 259.4, side: 608.0 },
      close: { x: 232.9, y: 309.2, side: 497.4 },
    },
  },
  {
    id: "moine",
    name: "Vinny",
    shape: "capsule",
    crops: {
      full: { x: 21.0, y: 31.9, side: 898.0 },
      portrait: { x: 111.0, y: 105.4, side: 734.7 },
      close: { x: 186.2, y: 165.5, side: 601.1 },
    },
  },
  {
    id: "mamie",
    name: "Joy",
    shape: "ball",
    crops: {
      full: { x: 45.5, y: 14.3, side: 927.0 },
      portrait: { x: 96.7, y: 125.8, side: 827.6 },
      close: { x: 142.6, y: 219.6, side: 738.7 },
    },
  },
] as const satisfies readonly AvatarCharacterData[];

export type AvatarCharacter = (typeof AVATAR_CHARACTERS)[number];
export type AvatarCharacterId = AvatarCharacter["id"];

export const AVATAR_CHARACTER_IDS = AVATAR_CHARACTERS.map((character) => character.id) as [
  AvatarCharacterId,
  ...AvatarCharacterId[],
];

/** Strict, for writes. Reads stay `z.string()` so an app older than the server still parses. */
export const AvatarCharacterIdSchema = z.enum(AVATAR_CHARACTER_IDS);

/** A character drawn at random among those the owner uses least (`random` is injectable for tests). */
export function pickFreeCharacter(
  usedIds: readonly (string | null)[],
  random: () => number = Math.random,
): AvatarCharacterId {
  const uses = (id: string) => usedIds.filter((used) => used === id).length;
  const fewest = Math.min(...AVATAR_CHARACTER_IDS.map(uses));
  const ties = AVATAR_CHARACTER_IDS.filter((id) => uses(id) === fewest);
  return ties[Math.floor(random() * ties.length)] ?? AVATAR_CHARACTER_IDS[0];
}

export function characterById(id: string | null | undefined): AvatarCharacter {
  return AVATAR_CHARACTERS.find((character) => character.id === id) ?? AVATAR_CHARACTERS[0];
}

/** At this size and below, the simplified mini image replaces the full one. */
export const CLAY_MINI_MAX_SIZE = 20;

/** Whole character when large, face when medium, close on the eyes when small. */
export function cropForSize(size: number): keyof AvatarCharacter["crops"] {
  if (size >= 64) return "full";
  if (size >= 32) return "portrait";
  return "close";
}

const SHAPE_COLORS: Record<AvatarCharacterShape, string> = {
  ball: "#A34B50",
  capsule: "#8287AD",
  block: "#96BCA3",
};

/** The clay colour of the character's body. */
function characterColor(character: AvatarCharacter): string {
  return SHAPE_COLORS[character.shape];
}

/** The colour a bot is shown in: its character's clay colour once it has one, else its own. */
export function botDisplayColor(bot: { color: string; avatarCharacter: string | null }): string {
  return bot.avatarCharacter ? characterColor(characterById(bot.avatarCharacter)) : bot.color;
}
