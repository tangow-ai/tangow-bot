import type { ColorTokens, ResolvedAppearance } from "./index.js";

type PerAppearance = Record<ResolvedAppearance, string>;

/**
 * Glass for navigation and controls, never content: a translucent fill that
 * blurs the ambient light and the thread under it, with a hairline and an
 * inner highlight. Under Reduce Transparency it becomes the opaque `fallback`.
 */
export type Material = {
  fill: PerAppearance;
  edge: PerAppearance;
  /** Backdrop blur, in px. */
  blur: number;
  /** Backdrop saturation, in %. */
  saturate: number;
  fallback: keyof ColorTokens;
};

const overlayEdge = {
  light:
    "inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 12px 32px -8px rgba(0, 0, 0, 0.22)",
  dark: "inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 1px rgba(255, 255, 255, 0.09), 0 16px 40px -10px rgba(0, 0, 0, 0.7)",
} as const satisfies PerAppearance;

export const materials = {
  /** The sidebar. */
  chrome: {
    fill: { light: "rgba(255, 255, 255, 0.58)", dark: "rgba(36, 36, 40, 0.45)" },
    edge: {
      light:
        "inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.07), 0 2px 8px -2px rgba(0, 0, 0, 0.08)",
      dark: "inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 1px rgba(255, 255, 255, 0.07), 0 2px 8px -2px rgba(0, 0, 0, 0.4)",
    },
    blur: 30,
    saturate: 160,
    fallback: "sidebar",
  },
  /** The header's action capsule, the composer, the hover pill, round buttons. */
  control: {
    fill: { light: "rgba(255, 255, 255, 0.5)", dark: "rgba(44, 44, 48, 0.5)" },
    edge: {
      light:
        "inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 2px 8px -2px rgba(0, 0, 0, 0.1)",
      dark: "inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 0 0 1px rgba(255, 255, 255, 0.08), 0 2px 8px -2px rgba(0, 0, 0, 0.5)",
    },
    blur: 12,
    saturate: 170,
    fallback: "card",
  },
  /** Small menus and tooltips: a step more opaque, to stay legible over thread text. */
  menu: {
    fill: { light: "rgba(255, 255, 255, 0.8)", dark: "rgba(44, 44, 48, 0.8)" },
    edge: overlayEdge,
    blur: 30,
    saturate: 180,
    fallback: "card",
  },
  /** Dense lists: the ⌘K palette. */
  list: {
    fill: { light: "rgba(250, 250, 251, 0.94)", dark: "rgba(40, 40, 44, 0.94)" },
    edge: overlayEdge,
    blur: 40,
    saturate: 180,
    fallback: "card",
  },
} as const satisfies Record<string, Material>;

export type MaterialKey = keyof typeof materials;

/** The veil under a dialog or an overlay window: `overlay`, the thread blurred this many px. */
export const overlayBlur = 20;

const NARROW_FLOOR_LIGHT = "#e2e2e7";
const NARROW_FLOOR_DARK = "#0c0c0d";

/**
 * The neutral light falling from the top start corner over the whole window,
 * under the floating sidebar too, so the glass has something to blur. Phone
 * width has its own values, higher and from the corner.
 */
export const ambient = {
  desktop: {
    light:
      "radial-gradient(120% 90% at 0% 0%, #ffffff 0%, rgba(255, 255, 255, 0) 62%), linear-gradient(160deg, #f6f6f8 0%, #e8e8ec 100%)",
    dark: "radial-gradient(110% 85% at 34% 0%, #303035 0%, rgba(48, 48, 53, 0) 62%), linear-gradient(165deg, #1e1e21 0%, #0d0d0e 100%)",
  },
  narrow: {
    light: `radial-gradient(130% 62% at 0% 0%, #ffffff 0%, rgba(255, 255, 255, 0) 100%), linear-gradient(165deg, #f3f3f5 0%, ${NARROW_FLOOR_LIGHT} 100%)`,
    dark: `radial-gradient(130% 62% at 0% 0%, #36363c 0%, rgba(54, 54, 60, 0) 100%), linear-gradient(165deg, #19191c 0%, ${NARROW_FLOOR_DARK} 100%)`,
  },
} as const satisfies Record<string, PerAppearance>;

/** The narrow ambient's last stop: what a fade at the bottom of the iPhone thread fades into. */
export const ambientFloor = {
  light: NARROW_FLOOR_LIGHT,
  dark: NARROW_FLOOR_DARK,
} as const satisfies PerAppearance;

/**
 * On the web at phone width the ambient fades into `background` over its
 * bottom N%: Safari paints its toolbar in that colour.
 */
export const narrowBackgroundFade = 22;

/** Widths below this take the `narrow` ambient (Tailwind's `md`). */
export const narrowMaxWidth = 767;

/**
 * The light on the window's edges while a voice opens: one pale tint per clay, from its own hue
 * (red leans to peach, so it never reads as an alarm). It is blended over the whole app, so that it
 * tints what is pale and leaves ink as it is in light, and only adds light in dark.
 * The three stand out equally from the page (CIEDE2000: about 13 in light, 16 in dark).
 */
export const voiceLight = {
  tint: {
    ball: { light: "rgba(245, 187, 166, 0.88)", dark: "rgba(187, 93, 91, 0.53)" },
    capsule: { light: "rgba(186, 195, 255, 0.88)", dark: "rgba(121, 127, 214, 0.53)" },
    block: { light: "rgba(184, 233, 202, 0.88)", dark: "rgba(39, 118, 76, 0.53)" },
  },
  blend: { light: "multiply", dark: "screen" },
  /** How far it reaches inwards, in px, and at phone width. */
  reach: 50,
  reachNarrow: 32,
  /** Opacity of the frame that stays lit, of the light that sweeps down, and of the still frame under reduced motion. */
  frame: 0.32,
  sweep: 0.69,
  still: 0.58,
} as const satisfies {
  tint: Record<string, PerAppearance>;
  blend: PerAppearance;
  [key: string]: unknown;
};

/** A bot's clay for thin marks on glass, its voice in the pill's bars: its hue, at 3:1 or more. */
export const voiceClay = {
  ball: { light: "#a34b50", dark: "#c9757a" },
  capsule: { light: "#8287ad", dark: "#9297be" },
  block: { light: "#67937a", dark: "#96bca3" },
} as const satisfies Record<string, PerAppearance>;

/**
 * The low wave of the voice's bars while the bot thinks, in shares of the tallest bar: all rise to
 * `base`, and a `crest` goes from the microphone, past the last bar, to the bot's head, over and over.
 */
export const voiceWave = {
  base: 0.3,
  crest: 0.3,
  spread: 1.1,
  msPerBar: 200,
  /** In bars: the five it crosses, and enough on each side for it to come and go unseen. */
  length: 8,
  riseMs: 50,
  fallMs: 170,
  /** Long enough to learn whether an answer is coming: the bars wait for it at the wave's height. */
  holdMs: 700,
  holdFadeMs: 500,
} as const;

/** Each bar's height in the arch that stands in for the wave and the bot's voice under reduced motion. */
export const voiceArch = [0.3, 0.45, 0.6, 0.45, 0.3] as const;

/** The scroll edge's backdrop blur under the header, in px. */
export const scrollEdgeBlur = 20;

/**
 * Where the thread fades, in px: in under the header from `topStart` to
 * `topEnd`. At the bottom it runs `underComposer` px under the composer, its
 * 12 top inset, 48 bar and 20 bottom gap (the composer's `pt-3`, `min-h-12` and
 * `pb-5`; the jump-to-latest button sits 16 above it), so its box
 * ends 68 px below the bar's top. It fades out from `bottomStart` to
 * `bottomEnd` px above that end: from the bar's top to 48 px below it, so the
 * glass has the thread to blur and nothing shows in the gap under a one-line bar.
 * Over a notice above the bar it stops at the composer and fades over its last
 * `bottomRest` px.
 */
export const threadFade = {
  topStart: 60,
  topEnd: 84,
  bottomStart: 68,
  bottomEnd: 20,
  bottomRest: 24,
  underComposer: 80,
} as const;
