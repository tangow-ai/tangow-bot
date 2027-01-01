import { cp, writeFile } from "node:fs/promises";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_COUNT,
  BOT_NAME_MAX_LENGTH,
  characterById,
  MESSAGE_REACTIONS,
  ONBOARDING_BOTS,
  plateForward,
  plateModelConnected,
  plateStill,
} from "@tangow/contracts";
import { AUTH_ERROR_TEXT, IMAGE_STACK } from "@tangow/core";
import { buildWidgetDocument, WIDGET_LAYOUT_WIDTH } from "@tangow/core/widget";
import {
  ambient,
  darkShadows,
  darkTokens,
  lightShadows,
  lightTokens,
  materials,
  motion,
  radii,
  sceneBrightness,
  sizes,
  typography,
} from "@tangow/ui-tokens";
import { build } from "esbuild";
import { wordmark } from "../../../packages/avatars/brand/wordmark.js";
import { FR_MESSAGES } from "../../mobile/lib/locales/fr.js";
import { RU_MESSAGES } from "../../mobile/lib/locales/ru.js";
import { ZH_MESSAGES } from "../../mobile/lib/locales/zh.js";
import { ACCOUNT_UI_LOCALES, UI_LOCALE_LABELS } from "../../mobile/lib/ui-locale.js";
import { checkText } from "./check-text.js";
import { native } from "./native.js";

// Keep unused barrel exports (including browser stream adapters) out of JavaScriptCore.
await build({
  plugins: [
    {
      name: "pure-exports",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, async (args) => {
          if (args.pluginData) return;
          if (args.path === "./i18n" && args.importer.includes("/mobile/lib/"))
            return builder.resolve("./text.ts", {
              resolveDir: `${process.cwd()}/engine`,
              kind: args.kind,
            });
          const result = await builder.resolve(args.path, {
            resolveDir: args.resolveDir,
            kind: args.kind,
            pluginData: true,
          });
          return { ...result, sideEffects: false };
        });
      },
    },
  ],
  entryPoints: ["engine/engine.ts"],
  define: { "process.env.EXPO_PUBLIC_API_URL": "undefined" },
  inject: ["engine/platform.ts"],
  bundle: true,
  format: "iife",
  globalName: "engine",
  outfile: "Tangow/engine.js",
  target: "safari18",
  // Expo's locale rules share a file with its recognizer, which stays out.
  alias: {
    "expo-thread-menu": "../mobile/lib/shared-bot.ts",
    "expo-computer": "../mobile/lib/computer.ts",
    "expo-peer-card": "../mobile/lib/bot-message-card.ts",
    "expo-endpoint": "../mobile/lib/endpoint.ts",
    "expo-access": "../mobile/lib/access.ts",
    "expo-smart-reply": "../mobile/lib/smart-reply.ts",
    "expo-sections": "../mobile/lib/sections.ts",
    "expo-all-spaces": "../mobile/lib/all-spaces.ts",
    "expo-library": "../mobile/lib/library.ts",
    "expo-bot-activity": "../mobile/lib/bot-activity.ts",
    "expo-routine-copy": "../mobile/lib/routine-copy.ts",
    "expo-app-connect": "../mobile/lib/app-connect.ts",
    "expo-decision": "../mobile/lib/decision-model.ts",
    "expo-thinking": "../mobile/lib/thinking-level.ts",
    "expo-dictation": "../mobile/lib/dictation.ts",
  },
  external: ["react-native", "expo-speech-recognition"],
});
// Only the trusted shell is built here. Downloaded HTML stays out of JavaScriptCore.
await writeFile(
  "Tangow/widget-shells.json",
  JSON.stringify(
    [false, true].flatMap((preview) =>
      (["light", "dark"] as const).map((theme) =>
        buildWidgetDocument({ html: "<!--artifact-->", theme, preview }).split("<!--artifact-->"),
      ),
    ),
  ),
);
const slots = [
  "input",
  "plate",
  "background",
  "border",
  "card",
  "chatBot",
  "chatUser",
  "chatUserForeground",
  "destructive",
  "foreground",
  "foregroundSubtle",
  "inboxCard",
  "mediaBackdrop",
  "mediaBackdropControl",
  "mediaBackdropForeground",
  "mediaBackdropMuted",
  "muted",
  "mutedForeground",
  "overlay",
  "paper",
  "paperInk",
  "paperText",
  "paperRule",
  "pressed",
  "primary",
  "primaryForeground",
  "warning",
  "secondary",
  "secondaryForeground",
  "surface",
  "outline",
  "success",
  "well",
  "optionRing",
  "optionRingHover",
] as const;
const lengths = {
  logo: sizes.logo,
  logoShort: sizes.logoShort,
  field: sizes.field,
  fieldShort: sizes.fieldShort,
  primaryButton: sizes.primaryButton,
  scene: radii.scene,
  sceneDim: sceneBrightness.dark,
  poster: typography.poster.size,
  compactTitle: typography.largeTitleCompact.size,
  onboardingBot: sizes.onboardingBot,
  onboardingGap: sizes.onboardingBotGap,

  decisionRadius: radii.mobileBlock,
  attachmentThumb: sizes.composerAttachmentThumb,
  attachmentTile: sizes.composerAttachmentTile,
  attachmentRemove: sizes.composerRemove,
  libraryCard: sizes.libraryCard,
  libraryPreview: sizes.libraryPreview,
  widgetWidth: WIDGET_LAYOUT_WIDTH,
  mobileStack: sizes.mobileStack,
  mobileAction: sizes.mobileAction,
  capsule: sizes.capsule,
  tabBar: sizes.tabBar,
  tabBarAvatar: sizes.tabBarAvatar,
  tabBarPadding: sizes.tabBarPadding,
  tabBarInset: sizes.tabBarInset,
  hairline: sizes.hairline,
  message: sizes.message,
  cardRadius: radii.mobileGroup,
  bubble: radii.bubble,
  composer: radii.composer,
  composerAction: sizes.composerAction,
  composerTarget: sizes.composerTarget,
  linkRadius: radii.card,
  banner: radii.card,
  chip: radii.chip,
  thumbRadius: radii.row,
  linkCard: sizes.linkCard,
  linkThumb: sizes.linkThumb,
  linkIconInset: sizes.linkIconInset,
  linkPhotoMax: sizes.linkPhotoMax,
  viewerThumb: sizes.viewerThumb,
  selectedRing: sizes.selectedRing,
  stackPeek: IMAGE_STACK.peek,
  stackShrink: IMAGE_STACK.shrink,
  stackRatio: IMAGE_STACK.frameRatio,
  stackCountFrom: IMAGE_STACK.countFrom,
};

/** Reads one CSS value the way its token writes it today; a new shape stops the bundle. */
function parse(css: string, shape: RegExp) {
  const parts = css.match(shape);
  if (!parts) throw Error(`Unexpected token: ${css}`);
  return parts.slice(1);
}
function color(css: string) {
  const rgba = css.startsWith("#")
    ? [1, 3, 5].map((i) => Number.parseInt(css.slice(i, i + 2), 16) / 255)
    : parse(css, /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/).map((v, i) =>
        i < 3 ? Number(v) / 255 : Number(v),
      );
  const [r, g, b, a = 1] = rgba;
  return `UIColor(red: ${r}, green: ${g}, blue: ${b}, alpha: ${a})`;
}
function adaptive(name: string, light: string, dark: string) {
  return `    static let ${name} = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark ? ${color(dark)} : ${color(light)}
    })`;
}
/** A shadow's hairline ring and, in the light, its lift. */
function edge(name: "composerRest" | "inboxCard" | "card" | "settled") {
  const shape = /^0 0 0 ([\d.]+)px (rgba\([^)]*\))(?:, 0 ([\d.]+)px ([\d.]+)px (rgba\([^)]*\)))?$/;
  const surface = (css: string) =>
    name === "settled"
      ? css.slice(css.indexOf("0 0 0 1px"))
      : name === "card"
        ? css.split(/, (?=inset|0 )/)[0]!
        : css;
  const [width, light, y = "0", blur = "0", lift = "rgba(0, 0, 0, 0)"] = parse(
    surface(lightShadows[name]),
    shape,
  );
  const [, dark, , , darkLift = "rgba(0, 0, 0, 0)"] = parse(surface(darkShadows[name]), shape);
  return `${adaptive(`${name}Ring`, light!, dark!)}
${adaptive(`${name}Lift`, lift, darkLift)}
    static let ${name}Edge = Edge(ring: ${name}Ring, width: ${width}, lift: ${name}Lift, y: ${y}, blur: ${blur})`;
}
const [light, dark] = [ambient.narrow.light, ambient.narrow.dark].map((css) =>
  parse(
    css,
    /^radial-gradient\((\d+)% (\d+)% at 0% 0%, (#\w{6}) 0%, rgba\([^)]*, 0\) 100%\), linear-gradient\((\d+)deg, (#\w{6}) 0%, (#\w{6}) 100%\)$/,
  ),
) as [string[], string[]];
const [x, y, width, height] = wordmark.viewBox.split(" ");
const logo = wordmark.path
  .replace(
    /([ML])([-\d.]+),([-\d.]+)/g,
    (_, command, x, y) => `${x} ${y} ${command.toLowerCase()} `,
  )
  .replaceAll("Z", "h ");
const beats = Object.entries(plateForward).flatMap(([from, steps]) =>
  Object.entries(steps).map(([to, beats]) => `"${from}-${to}": ${JSON.stringify(beats)}`),
);
const [glowWidth, glowHeight, , angle] = light;
await writeFile(
  "Tangow/Tokens.swift",
  `import SwiftUI
enum AttachmentLimits {
    static let count = ${ATTACHMENT_MAX_COUNT}
    static let bytes = ${ATTACHMENT_MAX_BYTES}
}
enum Tokens {
    static let wordmark = Path("${logo}")
    static let logoBox = CGRect(x: ${x}, y: ${y}, width: ${width}, height: ${height})
    static let firstBots = ${JSON.stringify(ONBOARDING_BOTS.map(({ id, line }) => [id, characterById(id).name, line]))}
    static let blink = ${motion.blink}
    static let blinkEvery = ${motion.blinkEvery}
    static let slideTime = ${motion.slide}
    static let dressing = ${motion.dots}
    static let nameLimit = ${BOT_NAME_MAX_LENGTH}
    static let beats: [String: [[Int]]] = [
      ${beats.join(",\n      ")},
      "awake": ${JSON.stringify(plateModelConnected.motion)},
      "reduced": ${JSON.stringify(plateModelConnected.reduced)}
    ]
    static let still = [${Object.entries(plateStill)
      .map(([key, value]) => `"${key}": ${value}`)
      .join(", ")}]

    struct Edge {
        let ring: Color
        let width: CGFloat
        let lift: Color
        let y, blur: CGFloat
    }
${[
  ...slots.map((slot) => adaptive(slot, lightTokens[slot], darkTokens[slot])),
  adaptive("control", materials.control.fill.light, materials.control.fill.dark),
  adaptive("ambientGlow", light[2]!, dark[2]!),
  adaptive("ambientTop", light[4]!, dark[4]!),
  adaptive("ambientFloor", light[5]!, dark[5]!),
  edge("composerRest"),
  edge("inboxCard"),
  edge("card"),
  edge("settled"),
  adaptive(
    "decisionLift",
    lightShadows.card.slice(lightShadows.card.lastIndexOf("rgba")),
    darkShadows.card.slice(darkShadows.card.lastIndexOf("rgba")),
  ),
  ...Object.entries(lengths).map(([name, value]) => `    static let ${name}: CGFloat = ${value}`),
].join("\n")}
    /// How far the glow reaches, in screens, and the slant of the light under it, in degrees.
    static let ambientReach = CGSize(width: ${Number(glowWidth) / 100}, height: ${Number(glowHeight) / 100})
    static let ambientAngle = ${angle}.0
    /// What a message can be answered with in one tap, in order.
    static let reactions = ${JSON.stringify(MESSAGE_REACTIONS)}
    static let press = Animation.timingCurve(${parse(motion.ease, /^cubic-bezier\((.*)\)$/)[0]}, duration: ${motion.press / 1000})
    static let fill = Animation.timingCurve(${parse(motion.ease, /^cubic-bezier\((.*)\)$/)[0]}, duration: ${motion.fill / 1000})
    static let morph = Animation.easeInOut(duration: ${motion.morph / 1000})
    static let arrivalMilliseconds = ${motion.arrive}
    static let slide = Animation.timingCurve(${parse(motion.ease, /^cubic-bezier\((.*)\)$/)[0]}, duration: ${motion.arrive / 1000})
}
`,
);

await cp("../../packages/avatars/notifications", "Tangow/Portraits", { recursive: true });
await cp("../../packages/avatars/bodies", "Tangow/Bodies", { recursive: true });
await cp("../../packages/avatars/sections", "Tangow/Sections", { recursive: true });

const catalogs = { fr: { ...FR_MESSAGES }, ru: { ...RU_MESSAGES }, "zh-CN": { ...ZH_MESSAGES } };
for (const [key, fr, ru, zh] of native) {
  catalogs.fr[key] ??= fr;
  catalogs.ru[key] ??= ru;
  catalogs["zh-CN"][key] ??= zh;
}
for (const key of Object.values(AUTH_ERROR_TEXT)) {
  if (!catalogs.fr[key]) throw Error(key);
}
await checkText(catalogs.fr);
await writeFile(
  "Tangow/Messages.json",
  JSON.stringify({
    catalogs,
    auth: AUTH_ERROR_TEXT,
    choices: ACCOUNT_UI_LOCALES,
    labels: UI_LOCALE_LABELS,
    fallback: process.env.EXPO_PUBLIC_DEFAULT_UI_LOCALE,
  }),
);

const photos = [
  "pave-1600",
  "plateau-vide-1600",
  ...Array.from({ length: 18 }, (_, i) => `plateau/p${String(i + 1).padStart(2, "0")}-1600`),
  ...ONBOARDING_BOTS.flatMap(({ id }) => [`famille/${id}-mini`, `famille/${id}-1600`]),
];
for (const photo of photos) {
  await cp(
    `../../packages/avatars/onboarding/${photo}.webp`,
    `Tangow/Clay/${photo.split("/").at(-1)}.webp`,
  );
}
