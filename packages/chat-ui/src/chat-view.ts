import type { ThreadItem } from "@tangow/contracts";
import { projectThreadView } from "@tangow/core";

export const AGENT_FOLD_LINES = 5;

function agentName(item: ThreadItem) {
  return item.kind === "message" && item.role === "user" ? item.agent?.name : undefined;
}

/** The log groups user messages by person. Split those groups where the connected agent changes. */
export function projectChatView(...args: Parameters<typeof projectThreadView>) {
  const view = projectThreadView(...args);
  for (const [index, row] of view.rows.entries()) {
    if (row.firstOfGroup) continue;
    const previous = view.rows[index - 1];
    if (previous && agentName(previous.item) !== agentName(row.item)) {
      previous.lastOfGroup = true;
      row.firstOfGroup = true;
    }
  }
  return view;
}
