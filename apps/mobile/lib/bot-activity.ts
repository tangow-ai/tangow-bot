import type { RunActivityRow, RunFailureKind } from "@tangow/contracts";
import { ACTIVE_RUN_STATUSES } from "@tangow/core";
import { t } from "./i18n";

export type StateWord = "done" | "failed" | "cancelled" | "running" | "waiting";

export function stateWord(word: StateWord): string {
  switch (word) {
    case "done":
      return t("Done");
    case "failed":
      return t("Failed");
    case "cancelled":
      return t("Cancelled");
    case "running":
      return t("Running");
    case "waiting":
      return t("Waiting");
  }
}

/** Why a run failed, in a few words, when the server knows. */
export function failureReason(kind: RunFailureKind | null): string | null {
  if (kind === "missing_model") return t("No model connected");
  if (kind === "model_sign_in") return t("Sign-in expired");
  if (kind === "model_limit") return t("No usage left");
  if (kind === "model_unavailable") return t("Model unavailable");
  if (kind === "computer") return t("Computer unavailable");
  if (kind === "provider") return t("Model error");
  return null;
}

type RunRow = Pick<
  RunActivityRow,
  "botId" | "botName" | "groupId" | "groupName" | "sourceMessageId"
>;

/** Where a run opens: its bot's thread or its group, at `sourceMessageId` when there is one. */
function runDestination(
  row: RunRow,
):
  | { pathname: "/thread"; params: { botId: string; name: string; messageId?: string } }
  | { pathname: "/group-thread"; params: { groupId: string; name: string; messageId?: string } } {
  const at = row.sourceMessageId ? { messageId: row.sourceMessageId } : {};
  return row.groupId
    ? {
        pathname: "/group-thread",
        params: { groupId: row.groupId, name: row.groupName ?? "", ...at },
      }
    : { pathname: "/thread", params: { botId: row.botId, name: row.botName, ...at } };
}

/**
 * How a screen above the chats opens a run: back down to its chat when that is the nearest chat
 * of its kind in `routes`, otherwise on top. Going back to another bot's or group's chat would
 * turn that screen into this one.
 */
export function runOpening(
  routes: readonly { name: string; params?: object }[],
  row: RunRow,
): { via: "dismissTo" | "push"; to: ReturnType<typeof runDestination> } {
  const to = runDestination(row);
  const below: { botId?: unknown; groupId?: unknown } | undefined = routes.findLast(
    (route) => `/${route.name}` === to.pathname,
  )?.params;
  const same =
    to.pathname === "/thread"
      ? below?.botId === to.params.botId
      : below?.groupId === to.params.groupId;
  return { via: same ? "dismissTo" : "push", to };
}

/** A background task a bot started itself: its report opens in a sheet, with no chat to open. */
export function isBackgroundTask(row: Pick<RunActivityRow, "trigger">): boolean {
  return row.trigger === "helper";
}

/** Only a background task still running can be stopped; routine runs are never stopped here. */
export function canStopTask(row: Pick<RunActivityRow, "trigger" | "status">): boolean {
  return isBackgroundTask(row) && (ACTIVE_RUN_STATUSES as readonly string[]).includes(row.status);
}
