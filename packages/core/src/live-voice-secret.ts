import type { Space, SpaceBot, ThreadSnapshot } from "@tangow/contracts";
import { isSecretAskBlock } from "./action-approval.js";
import type { ThreadView } from "./session-log/project-thread-view.js";
import { activeThreadRuns } from "./thread-runs.js";

/** Once one of these is loaded for a run, its cards say what it waits on: its status may be stale. */
const CARD_OR_END: ReadonlySet<string> = new Set([
  "assistant.ask",
  "assistant.choice",
  "effect.requested",
  "run.finished",
  "routine.finished",
]);

export function botOf(spaces: Space[], botId: string | undefined): SpaceBot | undefined {
  return spaces.flatMap((space) => space.bots).find((bot) => bot.id === botId);
}

export function ownThreadCards(spaces: Space[], botId: string) {
  return spaces
    .flatMap((space) => space.pending)
    .filter((item) => item.botId === botId && !item.groupId);
}

export function rosterWaitsOnSecret(spaces: Space[], botId: string) {
  const cards = ownThreadCards(spaces, botId);
  const status = botOf(spaces, botId)?.status;
  return (
    cards.some((item) => isSecretAskBlock(item.card)) ||
    (status === "waiting_input" && cards.length === 0)
  );
}

/** A secret is asked, or a card that cannot be read here waits: what is said must not be heard. */
export function waitsOnSecret(
  snapshot:
    | (Pick<ThreadSnapshot, "entries"> & {
        activeRuns?: { id: string; status: string }[];
        run: { id: string; status: string } | null;
      })
    | null,
  view: Pick<ThreadView, "open" | "rows">,
) {
  const asksSecret = view.open.some(({ itemId }) => {
    const item = view.rows.find((row) => row.item.id === itemId)?.item;
    if (item?.kind === "effect" && item.card) return isSecretAskBlock(item.card);
    if (item?.kind !== "message") return true;
    return item.blocks.some(
      (block) => block.kind === "ask" && block.status !== "answered" && isSecretAskBlock(block),
    );
  });
  return (
    asksSecret ||
    activeThreadRuns(snapshot).some(
      (run) =>
        run.status === "waiting_input" &&
        !snapshot?.entries.some((entry) => entry.runId === run.id && CARD_OR_END.has(entry.type)),
    )
  );
}
