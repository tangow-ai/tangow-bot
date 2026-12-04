import { beforeEach, expect, it, vi } from "vitest";
import type { MobileMe } from "./api";
import { rpc, selectSpace } from "./api";
import { finishOnboarding, followOnboarding } from "./primary-onboarding";

vi.mock("./api", () => ({
  rpc: vi.fn(async () => undefined),
  selectSpace: vi.fn(async () => true),
}));

beforeEach(() => vi.mocked(rpc).mockClear());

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

it("asks the focus when the model step ends, and home does not ask again", async () => {
  await followOnboarding(me(true), vi.fn());
  await finishOnboarding(me(false));
  await followOnboarding(me(false), vi.fn());
  expect(rpc).toHaveBeenCalledExactlyOnceWith("onboarding/promptFocus", { botId: "chief" });
});

it("lets the step end when the focus card cannot be asked", async () => {
  vi.mocked(rpc).mockRejectedValueOnce(new Error("offline"));
  await expect(finishOnboarding(me(false))).resolves.toBeUndefined();
});
