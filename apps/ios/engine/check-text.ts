import { readdir, readFile } from "node:fs/promises";

export async function checkText(french: Record<string, string>) {
  const errors = new Set<string>();
  for (const dir of ["Tangow", "engine"]) {
    for (const file of await readdir(dir)) {
      if (!/\.(swift|ts)$/.test(file) || ["fixtures.ts", "check-text.ts"].includes(file)) continue;
      const source = await readFile(`${dir}/${file}`, "utf8");
      for (const [, key] of source.matchAll(/\bt\(\s*"([^"]+)"/g))
        if (!Object.hasOwn(french, key!) || !french[key!]) errors.add(key!);
      if (file.endsWith(".swift"))
        for (const [literal] of source.matchAll(
          /\b(?:Text|ContentUnavailableView|Button|Label|TextField|SecureField|Section|Picker|Toggle|ProgressView|navigationTitle|accessibilityLabel|accessibilityHint|alert|Announcement|LabeledContent)\(\s*"[A-Za-z][^"]*"/g,
        ))
          errors.add(`${file} ${literal}`);
    }
  }
  if (errors.size) throw Error([...errors].join("\n"));
}
