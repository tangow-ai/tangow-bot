import { cp, writeFile } from "node:fs/promises";
import { darkTokens, lightTokens } from "@tangow/ui-tokens";
import { build } from "esbuild";

// Keep unused barrel exports (including browser stream adapters) out of JavaScriptCore.
await build({
  plugins: [
    {
      name: "pure-exports",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, async (args) => {
          if (args.pluginData) return;
          const result = await builder.resolve(args.path, {
            resolveDir: args.resolveDir,
            kind: args.kind,
            pluginData: true,
          });
          return { path: result.path, errors: result.errors, sideEffects: false };
        });
      },
    },
  ],
  entryPoints: ["engine/engine.ts"],
  bundle: true,
  format: "iife",
  globalName: "engine",
  outfile: "Tangow/engine.js",
  target: "safari18",
});
const slots = [
  "background",
  "border",
  "chatBot",
  "chatUser",
  "chatUserForeground",
  "destructive",
  "foreground",
  "mutedForeground",
  "primary",
  "primaryForeground",
] as const;
function color(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return `UIColor(red: ${r}, green: ${g}, blue: ${b}, alpha: 1)`;
}
await writeFile(
  "Tangow/Tokens.swift",
  `import SwiftUI
enum Tokens {
${slots
  .map(
    (slot) => `    static let ${slot} = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark ? ${color(darkTokens[slot])} : ${color(lightTokens[slot])}
    })`,
  )
  .join("\n")}
}
`,
);

await cp("../../packages/avatars/notifications", "Tangow/Portraits", { recursive: true });
await cp("../../packages/avatars/bodies", "Tangow/Bodies", { recursive: true });
