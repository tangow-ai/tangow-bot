import type { RunFailureKind } from "@tangow/contracts";

/**
 * Where a bot's failure is repaired, for its owner only: a shared bot runs on its owner's models,
 * so nothing there is anyone else's to repair.
 */
export function failureRepair(
  botId: string,
  failure: RunFailureKind,
  ownBotIds: readonly string[],
): "connections" | "model" | undefined {
  if (!ownBotIds.includes(botId)) return undefined;
  if (failure === "missing_model" || failure === "model_sign_in") return "connections";
  if (failure === "model_limit" || failure === "model_unavailable") return "model";
  return undefined;
}
