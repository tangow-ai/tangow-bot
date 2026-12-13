/** SwiftUI `onMove` semantics: `destination` indexes the list before the moved rows leave it. */
export function moveItems<T>(
  items: readonly T[],
  sourceIndices: number[],
  destination: number,
): T[] {
  const moved = [...sourceIndices]
    .sort((a, b) => a - b)
    .flatMap((index) => (index in items ? [items[index] as T] : []));
  const kept = items.filter((_, index) => !sourceIndices.includes(index));
  const before = sourceIndices.filter((index) => index < destination).length;
  kept.splice(destination - before, 0, ...moved);
  return kept;
}
