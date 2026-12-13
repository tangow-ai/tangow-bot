/** The rail's tabs: Home shows the list column, Your turn takes the main area. */
export type RailTab = "home" | "your-turn";

/**
 * Where the rail stands. `primaryMarked`: the primary bot's thread is open and the rail marks its
 * avatar rather than a tab, so the thumb under the tabs hides.
 */
export type RailView = { tab: RailTab; collapsed: boolean; primaryMarked: boolean };

export type RailCommand = "home" | "your-turn" | "primary";

/** What a click changes: Your turn's history entry, and the column's saved preference. */
export type RailEffect = { yourTurn?: "show" | "hide"; collapsed?: boolean };

/**
 * A click on a tab at desktop width. Home leaves Your turn, or toggles the column; while the rail
 * marks the primary bot it only brings the thumb back. The primary bot's command opens its thread
 * whatever the view, so it is not here.
 */
export function railEffect(view: RailView, command: Exclude<RailCommand, "primary">): RailEffect {
  if (command === "your-turn") return view.tab === "your-turn" ? {} : { yourTurn: "show" };
  if (view.tab === "your-turn") return { yourTurn: "hide" };
  if (view.collapsed) return { collapsed: false };
  return view.primaryMarked ? {} : { collapsed: true };
}

/** The thumb sits under the active tab, unless the rail marks the primary bot instead. */
export function railThumb(view: RailView): RailTab | null {
  return view.tab === "home" && view.primaryMarked ? null : view.tab;
}
