/** The rail's tabs: Home shows the list column, Your turn and the Library take the main area. */
export type RailTab = "home" | "your-turn" | "library";

/**
 * Where the rail stands. `primaryMarked`: the primary bot's thread is open and the rail marks its
 * avatar rather than a tab, so the thumb under the tabs hides. `homeChat`: the list holds a chat
 * besides the primary bot's, for Home to return to.
 */
export type RailView = {
  tab: RailTab;
  collapsed: boolean;
  primaryMarked: boolean;
  homeChat: boolean;
};

export type RailCommand = RailTab | "primary" | "toggle-column";

/** How a command arrives: a click or tap on the rail, or a keyboard shortcut. */
export type RailVia = "click" | "key";

/**
 * What a click changes: Your turn's or the Library's history entry, a return to Home's last
 * conversation, and the column's saved preference.
 */
export type RailEffect = {
  yourTurn?: "show";
  library?: "show";
  home?: true;
  collapsed?: boolean;
};

/**
 * A rail command at desktop width. Each tab keeps its own place, like the iPhone's: away from
 * Home (Your turn, the Library, or the primary bot's thread) Home returns to the last conversation
 * opened there; on Home, or on the primary bot's thread with no other chat to return to, it hides
 * or shows the column. The primary bot's command opens its thread
 * whatever the view, so it is not here.
 */
export function railEffect(
  view: RailView,
  command: Exclude<RailCommand, "primary">,
  via: RailVia = "click",
): RailEffect {
  // ⌃⌘S: Your turn and the Library have no column to show.
  if (command === "toggle-column") return view.tab === "home" ? { collapsed: !view.collapsed } : {};
  if (command === "your-turn") return view.tab === "your-turn" ? {} : { yourTurn: "show" };
  if (command === "library") return view.tab === "library" ? {} : { library: "show" };
  if (view.tab !== "home" || (view.primaryMarked && view.homeChat)) return { home: true };
  // ⌘1 only brings a hidden column back: hiding it is ⌃⌘S's job.
  if (via === "key") return view.collapsed ? { collapsed: false } : {};
  return { collapsed: !view.collapsed };
}

/** The thumb sits under the active tab, unless the rail marks the primary bot instead. */
export function railThumb(view: RailView): RailTab | null {
  return view.tab === "home" && view.primaryMarked ? null : view.tab;
}
