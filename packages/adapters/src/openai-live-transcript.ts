const TRAILING = /[\s\p{Terminal_Punctuation}…]+$/u;

function comparable(text: string) {
  return text.replace(TRAILING, "").replace(/\s+/gu, "").toLowerCase();
}

export function newWords(delivered: string, next: string) {
  const known = comparable(delivered);
  if (comparable(next) === known) return "";
  const cut = [...next.matchAll(/\s+|(?<=[。，、；！？])/gu)].findLast(
    ({ index }) => comparable(next.slice(0, index)) === known,
  );
  return next.slice(cut?.index ?? 0).trim();
}
