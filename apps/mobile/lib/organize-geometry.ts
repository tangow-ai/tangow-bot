/**
 * Where rows sit while one is dragged on the Organize list. Rows are stacked by their heights;
 * `starts` is where each row's content begins (a heading's sits below the air it carries), and
 * `slots` are the places the held row may land, counted among the other rows.
 */
export type OrganizeGeometry = {
  keys: string[];
  tops: number[];
  heights: number[];
  starts: number[];
  slots: number[];
};

/**
 * The slot under the held row `active`, moved by `moved` points: a row makes way as soon as the
 * card's leading edge passes its middle, and the card then snaps to the nearest allowed slot.
 */
export function slotAt(g: OrganizeGeometry, active: number, moved: number): number {
  "worklet";
  const top = g.tops[active]! + moved;
  const edge = moved > 0 ? top + g.heights[active]! : top + g.starts[active]!;
  let raw = 0;
  let y = 0;
  for (let i = 0; i < g.keys.length; i += 1) {
    if (i === active) continue;
    const h = g.heights[i]!;
    if (moved === 0 ? i < active : y + (g.starts[i]! + h) / 2 < edge) raw += 1;
    y += h;
  }
  let best = active;
  let distance = Number.POSITIVE_INFINITY;
  for (const candidate of g.slots.length > 0 ? g.slots : [active]) {
    if (Math.abs(candidate - raw) < distance) {
      best = candidate;
      distance = Math.abs(candidate - raw);
    }
  }
  return best;
}

/** Where row `index` sits while `active` is held over `slot`: the rows after the slot make way. */
export function restingTop(
  g: OrganizeGeometry,
  index: number,
  active: number,
  slot: number,
): number {
  "worklet";
  let y = g.tops[index]!;
  if (active < 0 || index === active) return y;
  const lifted = g.heights[active]!;
  if (index > active) y -= lifted;
  if ((index < active ? index : index - 1) >= slot) y += lifted;
  return y;
}

/** The top of the space the other rows open for `active` at `slot`, where the card lands. */
export function landingTop(g: OrganizeGeometry, active: number, slot: number): number {
  "worklet";
  let target = 0;
  let seen = 0;
  for (let i = 0; i < g.keys.length && seen < slot; i += 1) {
    if (i === active) continue;
    target += g.heights[i]!;
    seen += 1;
  }
  return target;
}

/** The allowed slot one step up (-1) or down (1) from `from`, or null at either end. */
export function stepSlot(slots: readonly number[], from: number, step: 1 | -1): number | null {
  const at = slots.indexOf(from);
  if (at < 0) return null;
  return slots[at + step] ?? null;
}
