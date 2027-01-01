import type { RunFailureKind } from "@tangow/contracts";
import { expect, it } from "vitest";
import { failureRepair } from "./failure-repair.js";

it.each<[RunFailureKind, ReturnType<typeof failureRepair>]>([
  ["missing_model", "connections"],
  ["model_sign_in", "connections"],
  ["model_limit", "model"],
  ["model_unavailable", "model"],
  ["computer", undefined],
  ["provider", undefined],
  ["other", undefined],
])("offers the repair of %s to the bot's owner only", (failure, repair) => {
  expect(failureRepair("mine", failure, ["mine"])).toBe(repair);
  expect(failureRepair("shared-with-me", failure, ["mine"])).toBeUndefined();
});
