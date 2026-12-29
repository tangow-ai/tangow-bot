import { readdir, readFile } from "node:fs/promises";

const technical = new Set([
  "Invalid URL",
  "XMP ",
  "VP8X",
  "XMP DataXMP",
  "Resource not found",
  "New Bot", // Fixed profile name in the quick-create request, as in Expo.
  "Messages",
  "Portraits/",
  "M",
  "L",
  "Q",
  "G",
  "EEE",
  "MMMd",
  "Accept",
  "SiriSpeechErrorDomain",
  "POST",
  "GET",
  "User",
  "PASSWORD_TOO_SHORT",
  "BANNED_USER",
  "INVALID_EMAIL",
  "EMAIL_NOT_VERIFIED",
  "PASSWORD_TOO_LONG",
  "ChatGPT",
  "GET",
  "INVALID_PASSWORD",
  "UNAUTHORIZED",
  "Unauthorized",
  "INVALID_EMAIL_OR_PASSWORD",
  "FAILED_TO_CREATE_SESSION",
  "FAILED_TO_GET_SESSION",
  "Failed to get session",
  "Origin",
  "CF_Authorization",
  "CFBundleShortVersionString",
  "CFBundleVersion",
  "Set-Cookie",
  "CF-Access-Client-Id",
  "CF-Access-Client-Secret",
  "Location",
  "RTCPeerConnection",
  "Content-Type",
  "Authorization",
  "Bearer ",
  "Authorization: Bearer ",
  "X-Hub-Signature-256: sha256=…",
]);

export async function checkText(french: Record<string, string>) {
  const errors = new Set<string>();
  for (const dir of ["Tangow", "engine", "Share"]) {
    for (const file of await readdir(dir)) {
      if (
        !/\.(swift|ts)$/.test(file) ||
        ["Tokens.swift", "fixtures.ts", "native.ts", "check-text.ts", "bundle.ts"].includes(file)
      )
        continue;
      const source = (await readFile(`${dir}/${file}`, "utf8")).replace(
        /^\s*(?:\/\/|\/\*|\*|import ).*$/gm,
        "",
      );
      for (const match of source.matchAll(/\bt\(\s*/g)) {
        const rest = source.slice(match.index + match[0].length);
        const literal = /^"([^"\\]+)"\s*[,)]/.exec(rest)?.[1];
        if (literal && (!Object.hasOwn(french, literal) || !french[literal])) errors.add(literal);
        if (!literal && !/(?:func|function) $/.test(source.slice(0, match.index)))
          errors.add(`${file}: use a literal key in t()`);
      }
      for (const match of source.matchAll(/(["'`])((?:\\.|(?!\1)[^\n])*)\1/g)) {
        const key = match[2]!;
        const before = source.slice(0, match.index).trimEnd();
        if (/\bt\($/.test(before)) continue;
        const words = key.replace(/\$\{[^}]*\}|\\\(.*?\)|\\u\{.*?\}/g, " ");
        if (!/^[A-Z]|\b[a-zA-Z]+ [a-zA-Z]+/.test(words.trim()) || technical.has(key)) continue;
        if (/(?:throw Error\(|===|!==)$/.test(before)) continue;
        errors.add(`${file}: ${key}`);
      }
    }
  }
  if (errors.size) throw Error([...errors].join("\n"));
}
