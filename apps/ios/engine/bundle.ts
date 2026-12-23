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
function rgb(hex: string) {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
}
function color(hex: string) {
  const [r, g, b] = rgb(hex);
  return `UIColor(red: ${r}, green: ${g}, blue: ${b}, alpha: 1)`;
}
await writeFile(
  "Tangow/Tokens.swift",
  `import SwiftUI
enum Tokens {
    static let error = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark ? ${color(darkTokens.destructive)} : ${color(lightTokens.destructive)}
    })
}
`,
);

await cp("../../packages/avatars/notifications", "Tangow/Portraits", { recursive: true });
