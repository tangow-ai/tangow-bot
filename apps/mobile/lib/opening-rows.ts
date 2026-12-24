import type { ThreadRow } from "@tangow/core";

const MAX_ROWS = 10;
const ROW_HEIGHT = 24;
const LINE_HEIGHT = 22;
const LINE_CHARS = 38;

/**
 * How many of the newest rows (first in `rows`) fill a screen `height` points tall: what a thread
 * draws while its page slides in, since a longer one freezes the slide. A rough guess from the text
 * alone, so a card counts as less than it takes and more rows are drawn, never a gap.
 */
export function openingRowCount(rows: readonly Pick<ThreadRow, "item">[], height: number): number {
  let filled = 0;
  let count = 0;
  for (const { item } of rows) {
    if (count === MAX_ROWS || filled >= height) break;
    let lines = 0;
    for (const block of item.kind === "message" ? item.blocks : [])
      if (block.kind === "text")
        for (const line of block.text.split("\n")) lines += Math.ceil(line.length / LINE_CHARS);
    filled += ROW_HEIGHT + lines * LINE_HEIGHT;
    count += 1;
  }
  return count;
}
