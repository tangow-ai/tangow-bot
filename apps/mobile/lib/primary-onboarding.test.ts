import { expect, it, vi } from "vitest";
import type { MobileMe } from "./api";
import { rpc, selectSpace } from "./api";
import { followOnboarding } from "./primary-onboarding";

vi.mock("./api", () => ({
  rpc: vi.fn(async () => undefined),
  selectSpace: vi.fn(async () => true),
}));

const me = (needsOnboarding: boolean) =>
  ({
    spaceId: "team",
    primaryBotId: "chief",
    primarySpaceId: "personal",
    needsOnboarding,
  }) as MobileMe;

it("opens the model settings once in the personal space, then asks the primary bot's focus", async () => {
  const open = vi.fn();

  await followOnboarding(me(true), open);
  await followOnboarding(me(true), open);
  expect(selectSpace).toHaveBeenCalledWith("personal");
  expect(open).toHaveBeenCalledOnce();
  expect(rpc).not.toHaveBeenCalled();

  await followOnboarding(me(false), open);
  await followOnboarding(me(false), open);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("onboarding/promptFocus", { botId: "chief" });
});
