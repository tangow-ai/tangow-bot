/** The rail's tabs: Home shows the list column, Your turn takes the main area. */
export type RailTab = "home" | "your-turn";

/**
 * Where the rail stands. `primaryMarked`: the primary bot's thread is open and the rail marks its
 * avatar rather than a tab, so the thumb under the tabs hides.
 */
export type RailView = { tab: RailTab; collapsed: boolean; primaryMarked: boolean };

export type RailCommand = "home" | "your-turn" | "toggle-column" | "primary";

/** What a command changes: Your turn's history entry, and the column's saved preference. */
export type RailEffect = { yourTurn?: "show" | "hide"; collapsed?: boolean };

/**
 * The rail's gestures at desktop width. A click on Home toggles the column, where ⌘1 only ever
 * shows it. The primary bot's command opens its thread whatever the view, so it is not here.
 */
export function railEffect(
  view: RailView,
  command: Exclude<RailCommand, "primary">,
  via: "click" | "key",
): RailEffect {
  const onYourTurn = view.tab === "your-turn";
  switch (command) {
    case "home":
      if (onYourTurn && via === "key") return { yourTurn: "hide", collapsed: false };
      if (onYourTurn) return { yourTurn: "hide" };
      if (view.collapsed) return { collapsed: false };
      return via === "click" && !view.primaryMarked ? { collapsed: true } : {};
    case "your-turn":
      return onYourTurn ? {} : { yourTurn: "show" };
    case "toggle-column":
      return onYourTurn ? {} : { collapsed: !view.collapsed };
  }
}

/** The thumb sits under the active tab, unless the rail marks the primary bot instead. */
export function railThumb(view: RailView): RailTab | null {
  return view.tab === "home" && view.primaryMarked ? null : view.tab;
}
